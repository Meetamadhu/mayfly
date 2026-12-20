import { sizeLimits, type PreviewSize } from "./sizes";
import { repoDatabase, repoEnv, type RepoEnv } from "./preview-settings";
import { dropSandbox, provisionSandbox } from "./sandbox-db";
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { backendImageTag, buildImage, imageExists, imageTag, removeImage } from "./builder";
import { appStartError, readGateLog } from "./gate-logs";
import { buildsPullRequests, getConfig, previewRuntime, repositoryAllowed, sleepSecondsForRepo } from "./config";
import { createExclusive, dataDir, readJson, writeJson } from "./store";
import type { DeploymentRecord } from "./types";
import { GATE_FIRST_PORT, GATE_PORT_SPAN } from "./preview-ports";
import { DEFAULT_API_PATH } from "./app-source";
import { shownRepositoryFor } from "./public-view";

/**
 * The only cloud boundary. Replace getDeployer() when a real target is chosen.
 * provision, update, and destroy must be safe to call more than once.
 */
export interface DeployRequest {
  envId: string;
  repository: string;
  prNumber: number;
  sha: string;
  branch: string;
  deploymentId?: string | null;
  /** The preview's size; sets its container's CPU and memory. Absent means Standard. */
  size?: PreviewSize;
  /** Build the image again even though one exists for this commit (an admin's Rebuild). */
  rebuild?: boolean;
}

export interface Deployment {
  deploymentId: string;
  url: string;
}

export interface Deployer {
  provision(input: DeployRequest): Promise<Deployment>;
  update(input: DeployRequest): Promise<Deployment>;
  /** Start the preview again when its process is gone. Leave a running one alone. */
  revive(input: DeployRequest): Promise<Deployment>;
  destroy(input: { deploymentId: string }): Promise<void>;
  list(): Promise<DeploymentRecord[]>;
}

interface DeployFile {
  deployments: DeploymentRecord[];
}

const exclusive = createExclusive("__previewDeployLock");

function deployFile() {
  return path.join(dataDir(), "deployments.json");
}

export function previewUrl(repository: string, prNumber: number) {
  const [owner, name] = repository.split("/");
  const base = getConfig().previewBaseUrl;
  return `${base}/preview/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${prNumber}`;
}

/** The link people open: served by Mayfly at /p/<owner>/<name>/<pr>, which forwards to the local gate. */
export function publicPreviewUrl(repository: string, prNumber: number) {
  const [owner, name] = repository.split("/");
  const base = getConfig().previewBaseUrl;
  return `${base}/p/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${prNumber}`;
}

async function pause() {
  const delay = getConfig().fakeDelayMs;
  if (delay > 0) {
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function loadDeployments(): Promise<DeployFile> {
  const file = await readJson<DeployFile>(deployFile(), { deployments: [] });
  if (!Array.isArray(file.deployments)) return { deployments: [] };
  return file;
}

const fakeDeployer: Deployer = {
  async provision(input) {
    await pause();
    return exclusive(async () => {
      const file = await loadDeployments();
      const now = new Date().toISOString();
      const record: DeploymentRecord = {
        deploymentId: `dep_${input.envId}`,
        repository: input.repository,
        prNumber: input.prNumber,
        sha: input.sha,
        branch: input.branch,
        url: previewUrl(input.repository, input.prNumber),
        createdAt: now,
        updatedAt: now,
      };
      file.deployments = file.deployments.filter((item) => item.deploymentId !== record.deploymentId);
      file.deployments.push(record);
      await writeJson(deployFile(), file);
      return { deploymentId: record.deploymentId, url: record.url };
    });
  },

  async revive(input) {
    return this.update(input);
  },

  async update(input) {
    await pause();
    const deploymentId = input.deploymentId || `dep_${input.envId}`;
    return exclusive(async () => {
      const file = await loadDeployments();
      const now = new Date().toISOString();
      const existing = file.deployments.find((item) => item.deploymentId === deploymentId);
      if (!existing) {
        file.deployments.push({
          deploymentId,
          repository: input.repository,
          prNumber: input.prNumber,
          sha: input.sha,
          branch: input.branch,
          url: previewUrl(input.repository, input.prNumber),
          createdAt: now,
          updatedAt: now,
        });
      } else {
        existing.sha = input.sha;
        existing.branch = input.branch;
        existing.updatedAt = now;
      }
      await writeJson(deployFile(), file);
      return {
        deploymentId,
        url: previewUrl(input.repository, input.prNumber),
      };
    });
  },

  async destroy(input) {
    await pause();
    await exclusive(async () => {
      const file = await loadDeployments();
      file.deployments = file.deployments.filter((item) => item.deploymentId !== input.deploymentId);
      await writeJson(deployFile(), file);
    });
  },

  async list() {
    const file = await loadDeployments();
    return file.deployments.map((item) => ({
      ...item,
      url: previewUrl(item.repository, item.prNumber),
    }));
  },
};

// The gate ports. preview-ports.ts maps each one to the preview's public port when previews have their own address.
const FIRST_PORT = GATE_FIRST_PORT;
const PORT_SPAN = GATE_PORT_SPAN;

function deploymentIdFor(envId: string) {
  return `proc_${envId}`;
}

/** Where the gate listens. Only this machine can reach it; the board shows publicPreviewUrl instead. */
function previewListenUrl(port: number) {
  return `http://127.0.0.1:${port}`;
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Whether a saved pid is still the preview gate. After a restart, a pid in the ledger can belong to some other
 * process, and treating that as the gate would skip restoring the preview, or signal the wrong process.
 */
function gateAlive(pid: number) {
  if (!processAlive(pid)) return false;
  if (process.platform !== "linux") return true;
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("preview-gate.mjs");
  } catch {
    return false;
  }
}

/** Signal the gate's process group (negative pid). Falls back to the bare pid if there is no such group. */
function signalGroup(pid: number, signal: NodeJS.Signals) {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, signal);
      return true;
    } catch {
      // ESRCH or EPERM: try the next target
    }
  }
  return false;
}

async function killProcess(pid: number) {
  if (process.platform !== "win32") {
    // startPreview() spawns the gate detached, so on Linux it leads its own process group.
    // The gate cleans up its app group on SIGTERM; SIGKILL on the group is the backstop.
    if (!signalGroup(pid, "SIGTERM")) return;
    const deadline = Date.now() + 1_500;
    while (Date.now() < deadline && processAlive(pid)) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    signalGroup(pid, "SIGKILL");
    return;
  }
  // Windows has no process groups. taskkill /T walks the tree; wait for it before the caller reuses the ports.
  await new Promise<void>((resolve) => {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
  });
}

function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

/** The gate's port, the app's (+1000) and the backend's (+2000, used only when the preview has a backend). */
async function pairFree(port: number) {
  return (await portFree(port)) && (await portFree(port + 1000)) && (await portFree(port + 2000));
}

async function claimPort(preferred?: number) {
  if (preferred && (await pairFree(preferred))) return preferred;
  for (let port = FIRST_PORT; port < FIRST_PORT + PORT_SPAN; port += 1) {
    if (await pairFree(port)) return port;
  }
  throw new Error("The server has no room for another preview right now. Close a pull request and try again.");
}

/**
 * The only server variables a preview process may see: PATH, NODE_ENV and PREVIEW_*.
 * Everything else (GITHUB_TOKEN, MAYFLY_GITHUB_TOKEN, GITHUB_WEBHOOK_SECRET, MAYFLY_ADMIN_TOKEN, ...) stays out of previews.
 * On Windows a few system variables are also passed, because Node's networking fails in a child without them.
 */
// DOCKER_HOST is how the gate reaches a Docker socket proxy. It is not an app secret, and apps run in containers.
const PASS_THROUGH = ["PATH", "NODE_ENV", "DOCKER_HOST"];
const WINDOWS_PASS_THROUGH = ["SystemRoot", "windir", "TEMP", "TMP", "ComSpec", "PATHEXT"];

function previewBaseEnv(): NodeJS.ProcessEnv {
  // Built up from the allow-list below; NODE_ENV is copied when the server has it.
  const env = {} as NodeJS.ProcessEnv;
  const names = process.platform === "win32" ? [...PASS_THROUGH, ...WINDOWS_PASS_THROUGH] : PASS_THROUGH;
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (name.startsWith("PREVIEW_") && value !== undefined) env[name] = value;
  }
  return env;
}

const PREVIEW_IMAGE = "mayfly-preview:local";

function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    // The classic builder works through a Docker socket proxy; BuildKit does not.
    const env = { ...process.env, DOCKER_BUILDKIT: "0" };
    execFile(command, args, { windowsHide: true, cwd: process.cwd(), env }, (error, _stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message).toString().trim()));
      else resolve();
    });
  });
}

let imageReady: Promise<void> | null = null;

function ensurePreviewImage() {
  if (!imageReady) {
    imageReady = run("docker", ["build", "-f", "docker/preview.Dockerfile", "-t", PREVIEW_IMAGE, "."]).catch((error) => {
      imageReady = null;
      throw error;
    });
  }
  return imageReady;
}

function isDemoRequest(input: DeployRequest) {
  const demo = getConfig().demo;
  return Boolean(demo && demo.repository === input.repository.toLowerCase() && demo.prNumber === input.prNumber);
}

/** What a preview runs: the website's image, and the backend's when the repository has one beside it. */
interface PreviewImages {
  image: string;
  apiImage?: string;
}

/** The repository's backend folder, when its previews run a backend beside the website (Docker previews only). */
function backendFolder(env: RepoEnv) {
  return previewRuntime() === "docker" ? env.source?.apiFolder : undefined;
}

/**
 * The image a preview runs. Process mode needs none. In Docker mode the demo keeps the placeholder app, and
 * every other pull request builds its own Dockerfile from an allow-listed repository. With a backend folder in the
 * preview settings, the backend is built from the same commit too. This runs before the deployer lock is taken, so
 * a long build does not block the board.
 */
async function prepareImage(input: DeployRequest, env: RepoEnv): Promise<PreviewImages> {
  if (previewRuntime() !== "docker") return { image: PREVIEW_IMAGE };
  if (!buildsPullRequests() || isDemoRequest(input)) {
    await ensurePreviewImage();
    return { image: PREVIEW_IMAGE };
  }
  if (!repositoryAllowed(input.repository)) {
    throw new Error("This repository isn't on Mayfly's list of allowed repositories (PREVIEW_REPOS). Ask an admin to add it.");
  }
  // A tag names the commit, so an image that already exists is this commit's code. Waking never rebuilds it;
  // an admin's Rebuild does, so settings used while building (build-time variables) are picked up.
  const fresh = new Set<string>();
  const one = async (backend: boolean) => {
    const tag = (backend ? backendImageTag : imageTag)(input.repository, input.prNumber, input.sha);
    if (!input.rebuild && (await imageExists(tag))) return tag;
    fresh.add(tag);
    return buildImage({
      envId: input.envId,
      repository: input.repository,
      prNumber: input.prNumber,
      sha: input.sha,
      buildEnv: env.build,
      folder: backend ? backendFolder(env) : env.source?.folder,
      backend,
    });
  };
  const apiFolder = backendFolder(env);
  // Both builds are waited for, so a failed one never leaves the other still running unseen.
  const [site, api] = await Promise.allSettled([one(false), apiFolder ? one(true) : Promise.resolve(undefined)]);
  if (site.status === "rejected" || api.status === "rejected") {
    // The half that did build is of no use on its own: drop it now unless a running preview uses it.
    const built = [site, api].flatMap((result) => (result.status === "fulfilled" && result.value && fresh.has(result.value) ? [result.value] : []));
    await exclusive(() => removeUnusedImages(built, "")).catch(() => {});
  }
  if (site.status === "rejected") throw site.reason;
  if (api.status === "rejected") {
    const reason = api.reason instanceof Error ? api.reason.message : String(api.reason);
    throw new Error(`The backend (${apiFolder}/) didn't build. ${reason}`);
  }
  return { image: site.value, ...(api.value ? { apiImage: api.value } : {}) };
}

/** Built images are removed with their preview. The placeholder image is shared and stays. */
function builtImage(image: string | undefined) {
  return image && image !== PREVIEW_IMAGE ? image : undefined;
}

/** The built images a deployment runs: the website's and the backend's, when there is one. */
function builtImagesOf(item: { image?: string; apiImage?: string } | undefined) {
  return [builtImage(item?.image), builtImage(item?.apiImage)].filter((image): image is string => Boolean(image));
}

/** True when another deployment record still points at this built image tag (same PR+commit). */
function imageUsedElsewhere(
  deployments: DeploymentRecord[],
  image: string,
  exceptDeploymentId: string,
) {
  return deployments.some(
    (item) => item.deploymentId !== exceptDeploymentId && builtImagesOf(item).includes(image),
  );
}

/** Remove these images, except any another deployment still uses. */
async function removeUnusedImages(images: string[], exceptDeploymentId: string) {
  if (!images.length) return;
  const file = await loadDeployments();
  for (const image of images) {
    if (!imageUsedElsewhere(file.deployments, image, exceptDeploymentId)) await removeImage(image);
  }
}

/** The backend's container sits beside the website's, named after the same port. */
export function backendContainerName(appPort: number) {
  return `mayfly-api-${appPort}`;
}

/** Remove the preview's containers: the website's and, if there is one, the backend's. */
function removeContainer(appPort: number) {
  return new Promise<void>((resolve) => {
    execFile("docker", ["rm", "-f", `mayfly-app-${appPort}`, backendContainerName(appPort)], { windowsHide: true }, () => resolve());
  });
}

/** The repository's preview variables, for the gate to hand to the app's container (never on a command line). */
export const APP_ENV_PREFIX = "MAYFLY_APP_ENV_";

function appEnvForGate(runtime: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(runtime)) out[`${APP_ENV_PREFIX}${name}`] = value;
  return out;
}

function startPreview(port: number, input: DeployRequest, images: PreviewImages, env: RepoEnv) {
  const appPort = port + 1000;
  const docker = previewRuntime() === "docker";
  const image = images.image;
  const child = spawn(process.execPath, [path.join(process.cwd(), "scripts", "preview-gate.mjs")], {
    detached: true,
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...previewBaseEnv(),
      PORT: String(port),
      APP_PORT: String(appPort),
      PREVIEW_SLEEP_MS: String(sleepSecondsForRepo(input.repository) * 1000),
      PREVIEW_APP_SCRIPT: path.join(process.cwd(), "scripts", "preview-server.mjs"),
      PREVIEW_REPOSITORY: shownRepositoryFor(input.repository, input.prNumber, getConfig().demo),
      PREVIEW_PR: String(input.prNumber),
      PREVIEW_SHA: input.sha,
      PREVIEW_BRANCH: input.branch,
      PREVIEW_ENV_ID: input.envId,
      PREVIEW_RUNTIME: docker ? "docker" : "process",
      PREVIEW_IMAGE: image,
      PREVIEW_CONTAINER: `mayfly-app-${appPort}`,
      // The backend beside the website: its image, its port on this machine and the path that goes to it.
      ...(docker && images.apiImage
        ? {
            PREVIEW_API_IMAGE: images.apiImage,
            PREVIEW_API_CONTAINER: backendContainerName(appPort),
            API_PORT: String(port + 2000),
            PREVIEW_API_PATH: env.source?.apiPath ?? DEFAULT_API_PATH,
          }
        : {}),
      ...sizeLimits(input.size),
      ...(docker ? appEnvForGate(env.runtime) : {}),
    },
  });
  child.stderr?.on("data", (chunk) => console.error(String(chunk).trim()));
  child.unref();
  if (!child.pid) throw new Error("Preview process did not start.");
  return child.pid;
}

const BEFORE_START_MS = 5 * 60 * 1000;
const BEFORE_START_LINES = 30;

/** Hide the repository's variable values (4 characters or more) in text shown to people. */
function hideRuntimeValues(text: string, runtime: Record<string, string>) {
  let out = text;
  const values = Object.values(runtime)
    .map((value) => value.trim())
    .filter((value) => value.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const value of values) out = out.split(value).join("••••");
  return out;
}

/**
 * The repository's command before start (such as `npx prisma migrate deploy`), run once per deploy in a throwaway
 * container: the preview's own image, variables and sandbox database, with the same limits as the app (no extra
 * rights, read-only files, capped memory). Its home and npm cache are in /tmp, the only place it can write. With a
 * backend beside the website, it runs in the backend's image, where migrations and seed scripts live.
 */
export function runBeforeStart(input: DeployRequest, image: string, env: RepoEnv) {
  const command = env.source?.beforeStart;
  if (!command || previewRuntime() !== "docker") return Promise.resolve();
  const name = `mayfly-before-${input.envId.replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 60)}`;
  const limits = sizeLimits(input.size);
  const memory = limits.PREVIEW_MEMORY ?? process.env.PREVIEW_MEMORY ?? "512m";
  const cpus = limits.PREVIEW_CPUS ?? process.env.PREVIEW_CPUS ?? "0.5";
  const args = [
    "run",
    "--rm",
    "--name",
    name,
    "--label",
    "mayfly.preview=1",
    "--label",
    `mayfly.env=${input.envId}`,
    "--memory",
    memory,
    "--memory-swap",
    memory,
    "--cpus",
    cpus,
    "--pids-limit",
    "100",
    "--user",
    "1000:1000",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,size=64m",
    "-e",
    "HOME=/tmp",
    "-e",
    "npm_config_cache=/tmp/.npm",
    "-e",
    `PREVIEW_REPOSITORY=${input.repository}`,
    "-e",
    `PREVIEW_PR=${input.prNumber}`,
    "-e",
    `PREVIEW_SHA=${input.sha}`,
    // Values are read by Docker from its own environment (-e NAME), so they never appear on a command line.
    ...Object.keys(env.runtime).flatMap((variable) => ["-e", variable]),
    "--entrypoint",
    "sh",
    image,
    "-c",
    command,
  ];
  return new Promise<void>((resolve, reject) => {
    execFile(
      "docker",
      args,
      {
        windowsHide: true,
        timeout: BEFORE_START_MS,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, ...env.runtime },
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve();
          return;
        }
        // A command stopped by the time limit leaves its container running; remove it.
        execFile("docker", ["rm", "-f", name], { windowsHide: true }, () => {});
        const printed = `${stdout ?? ""}\n${stderr ?? ""}`
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .slice(-BEFORE_START_LINES)
          .join("\n");
        const why = error.killed ? "It ran for more than 5 minutes and was stopped." : `It stopped with exit code ${error.code ?? "?"}.`;
        reject(
          new Error(
            hideRuntimeValues(
              [`The command before start (${command}) failed, so the preview wasn't started. ${why}`, printed].filter(Boolean).join("\n"),
              env.runtime,
            ),
          ),
        );
      },
    );
  });
}

async function waitUntilListening(url: string) {
  const deadline = Date.now() + (previewRuntime() === "docker" ? 25_000 : 8_000);
  let last = "Preview process did not accept connections.";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      last = `Preview process returned ${response.status}.`;
    } catch (error) {
      last = error instanceof Error ? error.message : last;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(last);
}

async function remember(record: DeploymentRecord) {
  const file = await loadDeployments();
  file.deployments = file.deployments.filter((item) => item.deploymentId !== record.deploymentId);
  file.deployments.push(record);
  await writeJson(deployFile(), file);
}

async function launch(
  input: DeployRequest,
  previous: DeploymentRecord | undefined,
  images: PreviewImages,
  env: RepoEnv,
  options: { beforeStart?: boolean } = {},
): Promise<Deployment> {
  const deploymentId = previous?.deploymentId || input.deploymentId || deploymentIdFor(input.envId);
  const docker = previewRuntime() === "docker";
  // Once per deploy (a new pull request, a new commit or a rebuild), not on every wake. If it fails, nothing of an
  // earlier version is left running, as with a failed build.
  if (options.beforeStart && docker && env.source?.beforeStart) {
    try {
      await runBeforeStart(input, images.apiImage ?? images.image, env);
    } catch (error) {
      await removeDeployment(deploymentId).catch(() => {});
      throw error;
    }
  }
  if (previous?.pid && gateAlive(previous.pid)) await killProcess(previous.pid);
  if (docker && previous?.port) await removeContainer(previous.port + 1000);
  // A new commit swaps the containers; drop the old images only if no other deployment still uses them.
  const wanted = builtImagesOf(images);
  const old = builtImagesOf(previous);
  if (docker) await removeUnusedImages(old.filter((image) => !wanted.includes(image)), deploymentId);
  const port = await claimPort(previous?.port);
  const pid = startPreview(port, input, images, env);
  const listenUrl = previewListenUrl(port);
  const url = publicPreviewUrl(input.repository, input.prNumber);
  try {
    await waitUntilListening(listenUrl);
  } catch (error) {
    // The gate still has what the app printed until it is stopped, so read it first: it usually says why.
    const printed = docker ? await readGateLog(port) : null;
    await killProcess(pid);
    if (docker) {
      await removeContainer(port + 1000);
      await removeUnusedImages(wanted.filter((image) => !old.includes(image)), deploymentId);
    }
    if (docker) {
      const reason = error instanceof Error ? error.message : "no answer";
      throw new Error(appStartError(reason, printed?.lines ?? []));
    }
    throw error;
  }
  const now = new Date().toISOString();
  await remember({
    deploymentId,
    repository: input.repository,
    prNumber: input.prNumber,
    sha: input.sha,
    branch: input.branch,
    url,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    pid,
    port,
    image: docker ? builtImage(images.image) : undefined,
    ...(docker && builtImage(images.apiImage) ? { apiImage: builtImage(images.apiImage) } : {}),
    ...((env.sandbox ?? previous?.sandbox) ? { sandbox: env.sandbox ?? previous?.sandbox } : {}),
  });
  // The repository moved to another kind of database: this preview's old one is no longer anyone's.
  if (previous?.sandbox && env.sandbox && previous.sandbox !== env.sandbox) {
    await dropSandbox(previous.sandbox, input.repository, input.prNumber).catch((error) => {
      console.error("A sandbox database couldn't be removed", error instanceof Error ? error.message : error);
    });
  }
  return { deploymentId, url };
}

/** Stop the gate, remove its containers and images, and forget the record. The caller holds the lock. */
async function removeDeployment(deploymentId: string) {
  const file = await loadDeployments();
  const existing = file.deployments.find((item) => item.deploymentId === deploymentId);
  if (existing?.pid && gateAlive(existing.pid)) await killProcess(existing.pid);
  if (previewRuntime() === "docker" && existing?.port) await removeContainer(existing.port + 1000);
  // Shared by tag across previews for the same PR+commit — only remove when nothing else still uses it.
  await removeUnusedImages(builtImagesOf(existing), deploymentId);
  file.deployments = file.deployments.filter((item) => item.deploymentId !== deploymentId);
  await writeJson(deployFile(), file);
  if (existing?.sandbox) {
    await dropSandbox(existing.sandbox, existing.repository, existing.prNumber).catch((error) => {
      console.error("A sandbox database couldn't be removed", error instanceof Error ? error.message : error);
    });
  }
}

/** Build or find the image; if that fails, nothing of an earlier version is left running. */
async function prepareOrTearDown(input: DeployRequest, deploymentId: string, env: RepoEnv) {
  try {
    return await prepareImage(input, env);
  } catch (error) {
    await exclusive(() => removeDeployment(deploymentId)).catch(() => {});
    throw error;
  }
}

const NO_ENV: RepoEnv = { runtime: {}, build: {}, unreadable: [] };

/** The repository's preview variables. Only Docker previews run the repository's own app; the demo gets none. */
async function settingsEnv(input: DeployRequest): Promise<RepoEnv> {
  if (previewRuntime() !== "docker" || isDemoRequest(input)) return NO_ENV;
  const env = await repoEnv(input.repository);
  const database = await repoDatabase(input.repository);
  if (!database) return env;
  // Each preview gets its own database and login; the address goes to the app like any other variable.
  try {
    const made = await provisionSandbox(database, input.repository, input.prNumber);
    return { ...env, runtime: { ...env.runtime, [made.envName]: made.url }, sandbox: database.kind };
  } catch (error) {
    throw new Error(`The preview's database couldn't be set up: ${error instanceof Error ? error.message : "unknown problem"}`);
  }
}

const processDeployer: Deployer = {
  async provision(input) {
    const deploymentId = deploymentIdFor(input.envId);
    const env = await settingsEnv(input);
    const images = await prepareOrTearDown(input, deploymentId, env);
    return exclusive(async () => {
      const file = await loadDeployments();
      const existing = file.deployments.find((item) => item.deploymentId === deploymentId);
      if (existing?.pid && existing.sha === input.sha && gateAlive(existing.pid)) {
        return { deploymentId: existing.deploymentId, url: existing.url };
      }
      return launch(input, existing ? { ...existing, deploymentId } : ({ deploymentId } as DeploymentRecord), images, env, {
        beforeStart: true,
      });
    });
  },

  async update(input) {
    const deploymentId = input.deploymentId || deploymentIdFor(input.envId);
    const env = await settingsEnv(input);
    const images = await prepareOrTearDown(input, deploymentId, env);
    return exclusive(async () => {
      const file = await loadDeployments();
      const existing = file.deployments.find((item) => item.deploymentId === deploymentId);
      return launch(input, existing ?? ({ deploymentId } as DeploymentRecord), images, env, { beforeStart: true });
    });
  },

  async revive(input) {
    const deploymentId = input.deploymentId || deploymentIdFor(input.envId);
    const running = async () => {
      const file = await loadDeployments();
      const existing = file.deployments.find((item) => item.deploymentId === deploymentId);
      return existing?.pid && gateAlive(existing.pid) ? existing : undefined;
    };
    const alive = await exclusive(running);
    if (alive) return { deploymentId: alive.deploymentId, url: alive.url };
    // Restarting uses the image that is already built. It is built again only if it was removed.
    const env = await settingsEnv(input);
    const images = await prepareImage(input, env);
    return exclusive(async () => {
      const again = await running();
      if (again) return { deploymentId: again.deploymentId, url: again.url };
      const file = await loadDeployments();
      const existing = file.deployments.find((item) => item.deploymentId === deploymentId);
      return launch(input, existing ?? ({ deploymentId } as DeploymentRecord), images, env);
    });
  },

  async destroy(input) {
    await exclusive(() => removeDeployment(input.deploymentId));
  },

  async list() {
    return exclusive(async () => {
      const file = await loadDeployments();
      const live: DeploymentRecord[] = [];
      for (const item of file.deployments) {
        if (item.pid && !gateAlive(item.pid)) continue;
        live.push(item);
      }
      if (live.length !== file.deployments.length) {
        file.deployments = live;
        await writeJson(deployFile(), file);
      }
      return live;
    });
  },
};

export function getDeployer(): Deployer {
  return getConfig().deployer === "fake" ? fakeDeployer : processDeployer;
}
