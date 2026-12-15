import { execFile, spawn } from "node:child_process";
import { endBuildFeed, pushBuildLines, startBuildFeed } from "./live-logs";
import { lstat, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NO_DOCKERFILE_MESSAGE, autoDockerfileEnabled, writeAutoDockerfile } from "./auto-dockerfile";
import { BUILD_LIMIT_MS, buildLimits } from "./config";
import { githubTokenFor } from "./github-app";

export interface BuildRequest {
  envId: string;
  repository: string;
  prNumber: number;
  sha: string;
  /** Preview variables the app needs while building (passed as --build-arg NAME, the value from the environment). */
  buildEnv?: Record<string, string>;
  /** Build only this folder of the repository (the repository's preview settings), such as backend. */
  folder?: string;
  /** The backend that runs beside the website (preview settings → Backend folder). Gets its own image tag. */
  backend?: boolean;
}

// Kept on the preview record for the card's build log: enough to see the real error, small enough to store.
const LOG_LINES = 80;
const GIT_LIMIT_MS = 2 * 60 * 1000;
const MB = 1024 * 1024;

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
}

/** mayfly-pr-<owner>-<name>-<pr>:<sha8> */
export function imageTag(repository: string, prNumber: number, sha: string) {
  const [owner = "", name = ""] = repository.split("/");
  return `mayfly-pr-${slug(owner)}-${slug(name)}-${prNumber}:${sha.toLowerCase().slice(0, 8)}`;
}

/** The backend's image for the same commit: mayfly-pr-<owner>-<name>-<pr>-backend:<sha8> */
export function backendImageTag(repository: string, prNumber: number, sha: string) {
  return imageTag(repository, prNumber, sha).replace(/:/, "-backend:");
}

/**
 * Mayfly's own secrets stay out of git and docker child processes. The classic builder is used because it
 * works through a Docker socket proxy (BuildKit needs session and gRPC upgrades the proxy cannot pass) and
 * because it applies --memory and --cpu-quota to every build step.
 */
export function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", DOCKER_BUILDKIT: "0" };
  for (const name of [
    "MAYFLY_ADMIN_TOKEN",
    "MAYFLY_SECRETS_KEY",
    "GITHUB_WEBHOOK_SECRET",
    "GITHUB_TOKEN",
    "MAYFLY_GITHUB_TOKEN",
    "GITHUB_APP_ID",
    "GITHUB_APP_PRIVATE_KEY",
    "GITHUB_APP_PRIVATE_KEY_BASE64",
  ]) {
    delete env[name];
  }
  return env;
}

function run(command: string, args: string[], timeout = 10_000) {
  return new Promise<string>((resolve, reject) => {
    execFile(command, args, { timeout, windowsHide: true, env: childEnv(), maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).trim()));
      else resolve(String(stdout));
    });
  });
}

export async function imageExists(tag: string) {
  try {
    await run("docker", ["image", "inspect", "--format", "{{.Id}}", tag]);
    return true;
  } catch {
    return false;
  }
}

export function removeImage(tag: string) {
  return new Promise<void>((resolve) => {
    execFile("docker", ["rmi", "-f", tag], { windowsHide: true, timeout: 30_000, env: childEnv() }, () => resolve());
  });
}

/** Total size in bytes of every file under a directory, symlinks counted as links and never followed. */
async function directorySize(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += await directorySize(full);
      else total += (await lstat(full)).size;
    } catch {
      // removed while walking
    }
  }
  return total;
}

class RepoTooLarge extends Error {}

/**
 * Lets git download a private repository with an access key, for github.com only. The key goes in git's
 * environment (GIT_CONFIG_*), so it isn't in the command line, isn't written to the clone's .git/config, and never
 * reaches the Docker build.
 */
export function gitAuthEnv(token: string): Record<string, string> {
  if (!token) return {};
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

/** Run git. While it runs the directory is measured, and git is stopped if it grows past the cap. */
function git(args: string[], options: { cwd?: string; watch?: string; maxBytes: number; token?: string }) {
  return new Promise<string>((resolve, reject) => {
    const env = { ...childEnv(), ...gitAuthEnv(options.token ?? "") };
    const child = spawn("git", args, { cwd: options.cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let tooLarge = false;
    let timedOut = false;
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, GIT_LIMIT_MS);
    const watcher = options.watch
      ? setInterval(() => {
          void directorySize(options.watch as string).then((size) => {
            if (size > options.maxBytes && !tooLarge) {
              tooLarge = true;
              child.kill("SIGKILL");
            }
          });
        }, 1000)
      : undefined;
    const done = () => {
      clearTimeout(timer);
      if (watcher) clearInterval(watcher);
    };
    child.on("error", (error) => {
      done();
      reject((error as NodeJS.ErrnoException).code === "ENOENT" ? new Error("git is not installed on this machine.") : error);
    });
    child.on("close", (code) => {
      done();
      if (tooLarge) reject(new RepoTooLarge(`Repository is larger than ${Math.round(options.maxBytes / MB)} MB.`));
      else if (timedOut) reject(new Error("Downloading the code took longer than 2 minutes. Push again to retry."));
      else if (code !== 0) reject(new Error(err.trim().split(/\r?\n/).slice(-LOG_LINES).join("\n")));
      else resolve(out);
    });
  });
}

/** Clone the base repository and check out the pull request's exact commit. Returns the full sha. */
async function checkout(repository: string, prNumber: number, sha: string, dir: string, maxBytes: number) {
  // With the GitHub App (or a personal token), private repositories can be downloaded too.
  const token = await githubTokenFor(repository);
  const guarded = { watch: dir, maxBytes, token };
  await git(["clone", "--depth", "1", "--no-checkout", `https://github.com/${repository}.git`, dir], {
    watch: dir,
    maxBytes,
    token,
  });
  await git(["fetch", "--depth", "1", "origin", `pull/${prNumber}/head`], { cwd: dir, ...guarded });
  let head = (await git(["rev-parse", "FETCH_HEAD"], { cwd: dir, maxBytes })).trim();
  if (!head.startsWith(sha)) {
    // The pull request moved on, or the commit is reachable some other way. Only a full sha can be fetched by name.
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      throw new Error(`A newer commit (${head.slice(0, 8)}) was pushed while this one (${sha.slice(0, 8)}) was being built. Mayfly builds the newest one.`);
    }
    await git(["fetch", "--depth", "1", "origin", sha], { cwd: dir, ...guarded });
    head = (await git(["rev-parse", "FETCH_HEAD"], { cwd: dir, maxBytes })).trim();
    if (!head.startsWith(sha)) throw new Error(`Could not fetch commit ${sha.slice(0, 8)}.`);
  }
  await git(["-c", "advice.detachedHead=false", "checkout", "--detach", head], { cwd: dir, ...guarded });
  return head;
}

/**
 * Whether the folder has a Dockerfile to build. An empty one counts as none (Mayfly writes one instead). A
 * Dockerfile that is a link is refused: writing over it would follow the link out of the checkout.
 */
export async function hasDockerfile(dir: string) {
  let info;
  try {
    info = await lstat(path.join(dir, "Dockerfile"));
  } catch {
    return false;
  }
  if (info.isSymbolicLink()) throw new Error("The Dockerfile is a link to another file. Mayfly needs a real Dockerfile there.");
  return info.isFile() && info.size > 0;
}

/**
 * The folder to build, inside the checkout: every part must be a real folder (not a link), so the build can't
 * reach outside the repository.
 */
export async function appFolder(source: string, folder: string | undefined) {
  if (!folder) return source;
  let current = source;
  for (const part of folder.split("/")) {
    if (!part || part === "." || part === "..") throw new Error(`“${folder}” isn't a folder Mayfly can build.`);
    current = path.join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch {
      throw new Error(`There's no ${folder}/ folder in this commit. Check the folder in the repository's preview settings.`);
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`${folder}/ isn't a plain folder in this commit, so Mayfly won't build it.`);
    }
  }
  const [root, resolved] = await Promise.all([realpath(source), realpath(current)]);
  if (!resolved.startsWith(root + path.sep)) throw new Error(`${folder}/ is outside the repository.`);
  return current;
}

/**
 * The build log is kept on the preview and its error can be posted on the pull request, so any build value the
 * Dockerfile printed is hidden first. Very short values (under 4 characters) would hide ordinary words, so they stay.
 */
export function hideValues(text: string, values: Record<string, string> = {}) {
  let out = text;
  const secrets = Object.values(values)
    .flatMap((value) => [value, ...value.split(/\r?\n/)])
    .map((value) => value.trim())
    .filter((value) => value.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const secret of secrets) out = out.split(secret).join("[hidden]");
  return out;
}

/** --build-arg NAME for each value: Docker reads the value from its own environment, so it's never on a command line. */
export function buildArgs(buildEnv: Record<string, string> = {}) {
  return Object.keys(buildEnv).flatMap((name) => ["--build-arg", name]);
}

function dockerBuild(tag: string, envId: string, dir: string, buildEnv: Record<string, string> = {}, note?: string) {
  const limits = buildLimits();
  return new Promise<void>((resolve, reject) => {
    const tail: string[] = [];
    let partial = "";
    const take = (chunk: Buffer) => {
      const lines = (partial + chunk.toString()).split(/\r?\n/);
      partial = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) tail.push(line);
      }
      pushBuildLines(envId, lines);
      if (tail.length > LOG_LINES) tail.splice(0, tail.length - LOG_LINES);
    };
    const finish = (prefix: string) => {
      if (partial.trim()) {
        tail.push(partial);
        pushBuildLines(envId, [partial]);
        partial = "";
      }
      return new Error(hideValues([prefix, ...(note ? [note] : []), ...tail.slice(-LOG_LINES)].join("\n"), buildEnv));
    };

    const child = spawn(
      "docker",
      [
        "build",
        "--force-rm",
        "--memory",
        limits.memory,
        "--memory-swap",
        limits.memory,
        "--cpu-period",
        "100000",
        "--cpu-quota",
        String(Math.round(limits.cpus * 100000)),
        "--label",
        "mayfly.image=1",
        "--label",
        `mayfly.image.env=${envId}`,
        ...buildArgs(buildEnv),
        "-t",
        tag,
        ".",
      ],
      { cwd: dir, windowsHide: true, env: { ...childEnv(), ...buildEnv }, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.on("data", take);
    child.stderr.on("data", take);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32" && child.pid) {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
      } else {
        child.kill("SIGKILL");
      }
    }, BUILD_LIMIT_MS);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject((error as NodeJS.ErrnoException).code === "ENOENT" ? new Error("docker is not installed on this machine.") : error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (partial.trim() && !timedOut && code === 0) pushBuildLines(envId, [partial]);
      if (timedOut) reject(finish("Build timed out after 10 minutes."));
      else if (code !== 0) reject(finish(`Build failed (exit ${code}).`));
      else resolve();
    });
  });
}

/** Builds that wait for or hold a slot, by environment id. The reaper must not call these previews stuck. */
interface BuildRegistry {
  active: number;
  waiting: (() => void)[];
  envs: Map<string, number>;
}

const holder = globalThis as unknown as { __mayflyBuildState?: BuildRegistry };
const registry: BuildRegistry = (holder.__mayflyBuildState ??= { active: 0, waiting: [], envs: new Map() });

export function isBuilding(envId: string) {
  return (registry.envs.get(envId) ?? 0) > 0;
}

async function acquireSlot(tag: string) {
  const limit = buildLimits().maxBuilds;
  if (registry.active >= limit) {
    console.log(`Waiting for a build slot: ${tag} (${registry.waiting.length + 1} queued, ${registry.active} running)`);
    await new Promise<void>((resolve) => registry.waiting.push(resolve));
  } else {
    registry.active += 1;
  }
  // A finished build hands its slot straight to the next in line, so `active` stays counted for it.
  return () => {
    const next = registry.waiting.shift();
    if (next) next();
    else registry.active -= 1;
  };
}

const inflight = ((globalThis as unknown as { __mayflyBuilds?: Map<string, Promise<string>> }).__mayflyBuilds ??= new Map());

/** Build the pull request's own Dockerfile. Callers that ask for the same image at once share one build. */
export function buildImage(request: BuildRequest): Promise<string> {
  const tag = (request.backend ? backendImageTag : imageTag)(request.repository, request.prNumber, request.sha);
  const running = inflight.get(tag);
  if (running) return running;
  const work = (async () => {
    registry.envs.set(request.envId, (registry.envs.get(request.envId) ?? 0) + 1);
    // The Logs tab shows this build as it happens (masked; see live-logs.ts).
    startBuildFeed(request.envId, request.buildEnv);
    const say = (line: string) => pushBuildLines(request.envId, [`» ${line}`]);
    say(`Build of ${request.repository}#${request.prNumber} at ${request.sha.slice(0, 8)}${request.backend ? " (backend)" : ""}`);
    if (registry.active >= buildLimits().maxBuilds) say("Waiting for a free build slot…");
    let ok = false;
    const release = await acquireSlot(tag);
    let dir: string | undefined;
    try {
      const limits = buildLimits();
      const maxBytes = limits.maxRepoMb * MB;
      const started = Date.now();
      dir = await mkdtemp(path.join(os.tmpdir(), "mayfly-build-"));
      const source = path.join(dir, "source");
      console.log(`Building ${tag} from ${request.repository}#${request.prNumber}`);
      say("Downloading the code…");
      await checkout(request.repository, request.prNumber, request.sha, source, maxBytes);
      if ((await directorySize(source)) > maxBytes) {
        throw new Error(`The repository is bigger than Mayfly's ${limits.maxRepoMb} MB limit.`);
      }
      // A folder from the preview settings (such as backend) is built on its own, as if it were the repository.
      const context = await appFolder(source, request.folder);
      const where = request.folder ? `${request.folder}/` : "the repository";
      let note: string | undefined = request.backend
        ? `Building the backend from ${request.folder}/ (the repository's preview settings).`
        : request.folder
          ? `Building only ${request.folder}/ (the repository's preview settings).`
          : undefined;
      if (!(await hasDockerfile(context))) {
        // No Dockerfile: write one if the app is a kind Mayfly recognises, otherwise say what to add.
        const written = autoDockerfileEnabled() ? await writeAutoDockerfile(context) : null;
        if (!written) {
          if (request.folder) {
            throw new Error(`There's no Dockerfile in ${where}, and Mayfly couldn't tell what kind of app is there. Add a Dockerfile to ${where} that listens on port 3000, and push again.`);
          }
          throw new Error(autoDockerfileEnabled() ? NO_DOCKERFILE_MESSAGE : "There's no Dockerfile at the top of the repository. Add one that listens on port 3000, and push again.");
        }
        note = `${note ? `${note} ` : ""}${request.folder ? `${where} has` : "The repository has"} no Dockerfile, so Mayfly wrote one for a ${written.label}.`;
        console.log(`${tag}: ${note}`);
      }
      if (note) say(note);
      say("Building the Docker image…");
      await dockerBuild(tag, request.envId, context, request.buildEnv, note);

      const size = Number((await run("docker", ["image", "inspect", "--format", "{{.Size}}", tag]).catch(() => "0")).trim());
      if (size > limits.maxImageMb * MB) {
        await removeImage(tag);
        throw new Error(`The built app is ${Math.round(size / MB)} MB, more than Mayfly's ${limits.maxImageMb} MB limit. Try making the Docker image smaller.`);
      }
      console.log(`Built ${tag} in ${Math.round((Date.now() - started) / 1000)}s (${Math.round(size / MB)} MB)`);
      say(`Built in ${Math.round((Date.now() - started) / 1000)}s (${Math.round(size / MB)} MB). Starting the app…`);
      ok = true;
      return tag;
    } catch (error) {
      // The headline only: the build's own lines are already in the log above it.
      const message = error instanceof Error ? error.message : String(error);
      say(message.split(/\r?\n/)[0] || "The build failed.");
      throw error;
    } finally {
      endBuildFeed(request.envId, ok);
      release();
      const left = (registry.envs.get(request.envId) ?? 1) - 1;
      if (left > 0) registry.envs.set(request.envId, left);
      else registry.envs.delete(request.envId);
      if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  })();
  inflight.set(tag, work);
  const clear = () => {
    if (inflight.get(tag) === work) inflight.delete(tag);
  };
  work.then(clear, clear);
  return work;
}
