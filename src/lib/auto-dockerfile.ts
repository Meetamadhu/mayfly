import type { Dirent } from "node:fs";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A repository with no Dockerfile still gets a preview when Mayfly can tell what kind of app it is. This looks at
 * a few files at the top of the repository and writes a Dockerfile for the common cases: Next.js, single-page apps
 * (Vite, Create React App, Vue CLI, Angular), Node.js servers (Express, NestJS, compiled TypeScript), plain static
 * sites, Flask, FastAPI and Django apps, Go services, and Spring Boot apps built with Maven or Gradle. A
 * repository's own Dockerfile always wins, and anything unrecognised fails with a message that says what to add.
 *
 * When the top of the repository is none of those, Mayfly looks one folder down, because many repositories keep
 * the app in a folder such as frontend/ or web/ (often beside a backend/). It builds the app it finds there, and
 * when there are several it prefers the website (Next.js, a single-page app or a static site) and then the usual
 * folder names, in the order of FRONTEND_FOLDERS. Workspace monorepos are left alone: their apps need the install
 * at the top, so copying one folder on its own would not build.
 *
 * What the generated image has to satisfy is the same as for any preview: listen on $PORT (3000) on 0.0.0.0, and
 * run as user 1000 on a read-only filesystem where only /tmp is writable. It is built with Docker's classic
 * builder, so there are no BuildKit-only features here.
 *
 * Only fixed text and values checked against short lists go into the Dockerfile. The one thing copied from the
 * repository is a start command, and that is written as a JSON array, so it can never end the line it is on.
 */

export interface AutoDockerfile {
  /** What Mayfly took the app for, such as "Next.js". Shown in the build log. */
  label: string;
  dockerfile: string;
  dockerignore: string;
}

/** The few facts the choice is made from. Read from the repository by readRepoShape, or built by hand in tests. */
export interface RepoShape {
  /** File names at the top of the repository, plus "folder/file" for the files inside each top-level folder. */
  paths: string[];
  /** package.json, parsed. Null when there is none or it isn't valid JSON. */
  packageJson: Record<string, unknown> | null;
  /** requirements.txt as text, or null. */
  requirements: string | null;
  /** Procfile as text, or null. */
  procfile: string | null;
  /** go.mod as text, or null. Left out (undefined) in tests that don't need it. */
  goMod?: string | null;
  /** pom.xml as text, or null. */
  pom?: string | null;
  /** build.gradle or build.gradle.kts as text, or null. */
  gradle?: string | null;
}

/** The port every preview app listens on inside its container. */
const PORT = 3000;
const NODE_VERSIONS = [18, 20, 22, 24];
const DEFAULT_NODE = 22;

const DOCKERIGNORE = [".git", "node_modules", ".next", "npm-debug.log", ".env", ".env.*", ""].join("\n");

const NOTE = [
  "# Written by Mayfly because this repository has no Dockerfile.",
  "# To change how it is built, add your own Dockerfile at the top of the repository: that one is used instead.",
];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The Node version to build with: the lowest one package.json's "engines" asks for, kept to a supported release. */
export function nodeVersion(engines: unknown): number {
  const range = text(record(engines).node);
  const match = range ? /\d+/.exec(range) : null;
  if (!match) return DEFAULT_NODE;
  const asked = Number(match[0]);
  // The newest supported release at or below what was asked for, or the oldest when that is older than all of them.
  const fit = [...NODE_VERSIONS].reverse().find((version) => version <= asked);
  return fit ?? NODE_VERSIONS[0];
}

function cmd(args: string[]) {
  return `CMD ${JSON.stringify(args)}`;
}

type Manager = "npm" | "yarn" | "pnpm";

function manager(has: (name: string) => boolean): Manager {
  if (has("pnpm-lock.yaml")) return "pnpm";
  if (has("yarn.lock")) return "yarn";
  return "npm";
}

/**
 * Installs the packages and drops the package manager's download cache in the same step, so the cache (often
 * 150 MB or more) never ends up in the image: a file deleted in a later step still counts toward its size.
 */
function installCommand(pm: Manager, has: (name: string) => boolean) {
  if (pm === "pnpm") return "corepack enable && pnpm install --frozen-lockfile --store-dir /tmp/pnpm-store && rm -rf /tmp/pnpm-store";
  if (pm === "yarn") return "corepack enable && yarn install && yarn cache clean";
  const install = has("package-lock.json") || has("npm-shrinkwrap.json") ? "npm ci" : "npm install";
  return `${install} --cache /tmp/npm-cache && rm -rf /tmp/npm-cache`;
}

/**
 * Removes development packages after a Next.js build, or null when that isn't safe to do. Kept only when next is a
 * regular dependency (some projects list it under devDependencies, and then it would be removed too) and the package
 * manager can do it from the lock file. If next.config needs a development package to load, it is checked right
 * after and everything is installed again, so such projects still start.
 */
function pruneForNext(pm: Manager, pkg: Record<string, unknown>, has: (name: string) => boolean) {
  if (!("next" in record(pkg.dependencies))) return null;
  const prune = pm === "npm" ? "npm prune --omit=dev" : pm === "pnpm" ? "pnpm prune --prod" : null;
  if (!prune) return null;
  const configLoads =
    `node -e "require('next/dist/server/config').default('phase-production-server', process.cwd())` +
    `.catch((e) => { console.error(e.message); process.exit(1); })"`;
  return `{ { ${prune} && ${configLoads}; } || { ${installCommand(pm, has)}; }; }`;
}

/** Next ships its compiler for both glibc and musl Linux; the slim images use glibc, so the musl copy is never used. */
const UNUSED_NEXT_COMPILERS = "node_modules/@next/swc-*-musl node_modules/.pnpm/@next+swc-*-musl*";

/** npm scripts that run while packages install; they may need files beyond package.json and the lock file. */
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare"];

/**
 * The files the package install depends on, when it can run before the rest of the code is copied, or null.
 *
 * Docker reuses a step whose inputs haven't changed, so installing from only these files means a new commit that
 * changes code but not packages skips the install (usually the slowest part). It's only done where that's safe:
 * npm or pnpm with a lock file, no install-time scripts (they often need the whole repository) and no workspaces.
 */
function installManifests(pm: Manager, pkg: Record<string, unknown>, has: (name: string) => boolean): string[] | null {
  const lock = pm === "pnpm" ? "pnpm-lock.yaml" : has("package-lock.json") ? "package-lock.json" : has("npm-shrinkwrap.json") ? "npm-shrinkwrap.json" : null;
  if (pm === "yarn" || !lock) return null;
  if (pkg.workspaces !== undefined || has("pnpm-workspace.yaml")) return null;
  const scripts = record(pkg.scripts);
  if (INSTALL_SCRIPTS.some((name) => name in scripts)) return null;
  return ["package.json", lock, ...(has(".npmrc") ? [".npmrc"] : [])];
}

/**
 * Copying the code and installing packages: from the manifests first when that's safe (see installManifests), so a
 * code-only change reuses the install; otherwise everything at once. `extra` runs in the install step, before its
 * layer is saved (removing files there keeps them out of the image).
 */
function installSteps(pm: Manager, pkg: Record<string, unknown>, has: (name: string) => boolean, extra: string[] = []) {
  const install = [installCommand(pm, has), ...extra].join(" \\\n && ");
  const manifests = installManifests(pm, pkg, has);
  return manifests
    ? [`COPY ${manifests.join(" ")} ./`, `RUN ${install}`, "COPY . ."]
    : ["COPY . .", `RUN ${install}`];
}

function runScript(pm: Manager, name: string) {
  return pm === "npm" ? `npm run ${name}` : `${pm} run ${name}`;
}

const NODE_ENVIRONMENT = ["ENV HOME=/tmp NPM_CONFIG_UPDATE_NOTIFIER=false NEXT_TELEMETRY_DISABLED=1"];

function nodePlan(repo: RepoShape, has: (name: string) => boolean): AutoDockerfile | null {
  const pkg = repo.packageJson ?? {};
  const deps = { ...record(pkg.devDependencies), ...record(pkg.dependencies) };
  const scripts = record(pkg.scripts);
  const pm = manager(has);
  const head = [`FROM node:${nodeVersion(pkg.engines)}-slim`, "WORKDIR /app", ...installSteps(pm, pkg, has)];
  const build = text(scripts.build);

  if ("next" in deps) {
    const nextBuild = build ? runScript(pm, "build") : "node_modules/.bin/next build";
    // Packages installed in their own step, so a code-only commit reuses them. The unused compiler is removed in
    // that step; development packages stay, since removing them in a later step wouldn't make the image smaller.
    const cacheable = installManifests(pm, pkg, has) !== null;
    const prune = cacheable ? null : pruneForNext(pm, pkg, has);
    const steps = cacheable
      ? [...installSteps(pm, pkg, has, [`rm -rf ${UNUSED_NEXT_COMPILERS}`]), `RUN ${nextBuild} && rm -rf .next/cache`]
      : [
          "COPY . .",
          // One step on purpose: what is only needed to build (the build cache, development packages, the unused
          // compiler) is removed before the step ends, so it never takes up room in the image.
          "RUN " +
            [installCommand(pm, has), nextBuild, ...(prune ? [prune] : []), `rm -rf .next/cache ${UNUSED_NEXT_COMPILERS}`].join(
              " \\\n && ",
            ),
        ];
    return {
      label: "Next.js",
      dockerfile: [
        ...NOTE,
        `FROM node:${nodeVersion(pkg.engines)}-slim`,
        "WORKDIR /app",
        ...steps,
        ...NODE_ENVIRONMENT,
        "ENV NODE_ENV=production",
        // Next keeps its cache under .next, and the filesystem is read-only when the preview runs: point it at /tmp.
        "RUN ln -s /tmp/next-cache .next/cache",
        cmd(["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", String(PORT)]),
        "",
      ].join("\n"),
      dockerignore: DOCKERIGNORE,
    };
  }

  const singlePage = ["vite", "react-scripts", "@vue/cli-service", "@angular/cli"].some((name) => name in deps);
  if (singlePage && build && !("express" in deps)) {
    return {
      label: "single-page app (served as static files)",
      dockerfile: [
        ...NOTE,
        ...head,
        // Only the built files are needed to serve them, so the packages are dropped to keep the image small.
        `RUN ${runScript(pm, "build")} && rm -rf node_modules`,
        "RUN npm install -g serve@14",
        ...NODE_ENVIRONMENT,
        "ENV NO_UPDATE_NOTIFIER=1",
        // The build folder differs between tools (dist, build, dist/<name>/browser), so use the one with an index.html.
        cmd([
          "sh",
          "-c",
          `d=$(find dist build -name index.html 2>/dev/null | head -n 1 | xargs -r dirname); ` +
            `[ -n "$d" ] || { echo "The build made no folder with an index.html in dist or build."; exit 1; }; ` +
            `exec serve -s "$d" -l ${PORT} --no-clipboard`,
        ]),
        "",
      ].join("\n"),
      dockerignore: DOCKERIGNORE,
    };
  }

  // NestJS and many TypeScript servers keep "start" for development (it compiles on every start) and run the
  // built code with "start:prod", so that one is preferred when there is a build to run first.
  const start = (build ? text(scripts["start:prod"]) : null) ?? text(scripts.start);
  const main = text(pkg.main);
  const entry = NODE_ENTRIES.find((file) => has(file));
  const run = start
    ? cmd(["sh", "-c", start])
    : main && has(main.replace(/^\.\//, ""))
      ? cmd(["node", main])
      : entry
        ? cmd(["node", entry])
        : build
          ? cmd(["sh", "-c", builtEntryScript()])
          : null;
  if (!run) return null;
  return {
    label: "Node.js app",
    dockerfile: [
      ...NOTE,
      ...head,
      ...(build ? [`RUN ${runScript(pm, "build")}`] : []),
      ...NODE_ENVIRONMENT,
      "ENV NODE_ENV=production PATH=/app/node_modules/.bin:$PATH",
      run,
      "",
    ].join("\n"),
    dockerignore: DOCKERIGNORE,
  };
}

/** Files a Node server is usually started from, best first. */
const NODE_ENTRIES = ["server.js", "index.js", "app.js", "main.js", "src/server.js", "src/index.js", "src/app.js", "src/main.js"];
/** Where a TypeScript build usually puts the server, for a repository with a build script but nothing to start. */
const BUILT_ENTRIES = ["dist/main.js", "dist/index.js", "dist/server.js", "dist/app.js", "dist/src/main.js", "build/index.js", "build/server.js"];

/** Starts the first built entry file that exists, or says plainly that there was none. Fixed text only. */
function builtEntryScript() {
  return (
    `for f in ${BUILT_ENTRIES.join(" ")}; do [ -f "$f" ] && exec node "$f"; done; ` +
    `echo "The build made none of ${BUILT_ENTRIES.join(", ")}. Add a start script to package.json."; exit 1`
  );
}

/** The command on a Procfile's "web:" line, if there is one. */
export function procfileWeb(procfile: string | null): string | null {
  for (const line of (procfile ?? "").split(/\r?\n/)) {
    const match = /^\s*web\s*:\s*(.+?)\s*$/.exec(line);
    if (match) return match[1];
  }
  return null;
}

function pythonPlan(repo: RepoShape, has: (name: string) => boolean): AutoDockerfile | null {
  if (repo.requirements === null) return null;
  const wanted = repo.requirements.toLowerCase();
  const lists = (name: string) => new RegExp(`^\\s*${name}\\b`, "m").test(wanted);
  const head = [
    "FROM python:3.12-slim",
    "WORKDIR /app",
    "ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp PIP_DISABLE_PIP_VERSION_CHECK=1",
    "COPY . .",
    "RUN pip install --no-cache-dir -r requirements.txt",
  ];
  const finish = (label: string, extra: string[], run: string): AutoDockerfile => ({
    label,
    dockerfile: [...NOTE, ...head, ...extra, run, ""].join("\n"),
    dockerignore: [DOCKERIGNORE.trimEnd(), "__pycache__", ".venv", "venv", ""].join("\n"),
  });

  const web = procfileWeb(repo.procfile);
  if (web) return finish("Python app (from its Procfile)", [], cmd(["sh", "-c", web]));

  if (lists("django") && has("manage.py")) {
    const project = djangoProject(repo.paths);
    if (!project) return null;
    return finish(
      "Django app",
      ["RUN pip install --no-cache-dir gunicorn"],
      cmd(["gunicorn", "-b", `0.0.0.0:${PORT}`, "--worker-tmp-dir", "/tmp", `${project}.wsgi:application`]),
    );
  }

  if (lists("fastapi")) {
    const target = (
      [
        ["main.py", "main:app"],
        ["app.py", "app:app"],
        ["app/main.py", "app.main:app"],
      ] as const
    ).find(([file]) => has(file));
    if (!target) return null;
    return finish("FastAPI app", ["RUN pip install --no-cache-dir uvicorn"], cmd(["uvicorn", target[1], "--host", "0.0.0.0", "--port", String(PORT)]));
  }

  if (lists("flask")) {
    const target = (
      [
        ["app.py", "app:app"],
        ["wsgi.py", "wsgi:app"],
        ["main.py", "main:app"],
        ["application.py", "application:app"],
      ] as const
    ).find(([file]) => has(file));
    if (!target) return null;
    return finish("Flask app", ["RUN pip install --no-cache-dir gunicorn"], cmd(["gunicorn", "-b", `0.0.0.0:${PORT}`, target[1]]));
  }
  return null;
}

/**
 * The Django project package: the folder holding wsgi.py, preferring one that also has settings.py. Null when
 * there is none, or more than one to choose from. Only names that are valid Python packages are used.
 */
export function djangoProject(paths: string[]): string | null {
  const packages = paths
    .map((entry) => /^([A-Za-z_][A-Za-z0-9_]{0,63})\/wsgi\.py$/.exec(entry)?.[1])
    .filter((name): name is string => Boolean(name));
  if (packages.length === 1) return packages[0];
  const withSettings = packages.filter((name) => paths.includes(`${name}/settings.py`));
  return withSettings.length === 1 ? withSettings[0] : null;
}

/** Folder names a Go repository's main package usually sits in under cmd/, best first, when there are several. */
const GO_COMMANDS = ["server", "api", "app", "web", "http", "service"];

/** The Go package to build: "." for a main.go at the top, else the one cmd/<name>/main.go (or the best-named one). */
export function goMainPackage(paths: string[]): string | null {
  if (paths.includes("main.go")) return ".";
  const commands = paths
    .map((entry) => /^cmd\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})\/main\.go$/.exec(entry)?.[1])
    .filter((name): name is string => Boolean(name));
  if (commands.length === 1) return `./cmd/${commands[0]}`;
  const named = GO_COMMANDS.find((name) => commands.includes(name));
  return named ? `./cmd/${named}` : null;
}

/**
 * A Go service: built in the official Go image (the newest Go, which builds any older go.mod), then copied into an
 * empty image with only the binary, the CA certificates (for HTTPS calls) and the time zone data. The app reads
 * $PORT, as Go services on most hosts do.
 */
function goPlan(repo: RepoShape): AutoDockerfile | null {
  if (repo.goMod === null || repo.goMod === undefined) return null;
  const pkg = goMainPackage(repo.paths);
  if (!pkg) return null;
  return {
    label: "Go app",
    dockerfile: [
      ...NOTE,
      "FROM golang:1 AS build",
      "WORKDIR /src",
      "ENV CGO_ENABLED=0",
      // go.sum may be missing in a module with no dependencies; the * keeps the COPY from failing then.
      "COPY go.mod go.sum* ./",
      "RUN go mod download",
      "COPY . .",
      `RUN go build -trimpath -ldflags="-s -w" -o /out/app ${pkg}`,
      "FROM scratch",
      "COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/",
      "COPY --from=build /usr/local/go/lib/time/zoneinfo.zip /zoneinfo.zip",
      "COPY --from=build /out/app /app",
      "ENV HOME=/tmp ZONEINFO=/zoneinfo.zip",
      cmd(["/app"]),
      "",
    ].join("\n"),
    dockerignore: [".git", ".env", ".env.*", "vendor/**/.git", ""].join("\n"),
  };
}

const JAVA_VERSIONS = [17, 21, 25];
const DEFAULT_JAVA = 21;

/** The Java release to build and run with: the one the build file asks for, kept to a supported release (17, 21, 25). */
export function javaVersion(buildFile: string): number {
  const match =
    /<java\.version>\s*(\d+)/.exec(buildFile) ??
    /<maven\.compiler\.(?:release|source)>\s*(?:1\.)?(\d+)/.exec(buildFile) ??
    /JavaLanguageVersion\.of\(\s*(\d+)\s*\)/.exec(buildFile) ??
    /sourceCompatibility\s*=\s*(?:JavaVersion\.VERSION_|['"])?(?:1[._])?(\d+)/.exec(buildFile);
  if (!match) return DEFAULT_JAVA;
  const asked = Number(match[1]);
  // The oldest supported release that can run code built for the one asked for.
  return JAVA_VERSIONS.find((version) => version >= asked) ?? JAVA_VERSIONS[JAVA_VERSIONS.length - 1];
}

/**
 * Picks the runnable jar a Spring Boot build made, leaving out the plain, sources and javadoc jars beside it, and
 * copies it to /out/app.jar. Fixed text only.
 */
function copyJar(folder: string) {
  return (
    `mkdir -p /out && jar=$(find ${folder} -maxdepth 1 -name '*.jar' ! -name '*-plain.jar' ! -name '*-sources.jar' ! -name '*-javadoc.jar' | head -n 1) ` +
    `&& [ -n "$jar" ] && cp "$jar" /out/app.jar`
  );
}

/**
 * A Spring Boot app, built with Maven or Gradle (its own wrapper when it has one) without running the tests, then
 * run on a JRE. The JVM is kept inside the preview's limits: heap as a share of its memory, no perf data file, temp
 * files in /tmp, and a smaller Tomcat thread pool (each thread counts toward the preview's 100-process limit).
 */
function springPlan(repo: RepoShape, has: (name: string) => boolean): AutoDockerfile | null {
  const pom = repo.pom ?? null;
  const gradle = repo.gradle ?? null;
  const maven = pom !== null && pom.includes("spring-boot");
  const gradleBoot = !maven && gradle !== null && gradle.includes("org.springframework.boot");
  if (!maven && !gradleBoot) return null;
  const version = javaVersion((maven ? pom : gradle) ?? "");
  const build = maven
    ? [
        `FROM maven:3-eclipse-temurin-${version} AS build`,
        "WORKDIR /src",
        'ENV MAVEN_OPTS="-XX:MaxRAMPercentage=50"',
        // Dependencies first, so a commit that changes code but not pom.xml reuses them. A plugin that can't be
        // resolved this way is fetched by the real build below instead.
        "COPY pom.xml ./",
        "RUN mvn -B -q dependency:go-offline || true",
        "COPY . .",
        `RUN mvn -B -q -DskipTests package && ${copyJar("target")}`,
      ]
    : [
        `FROM gradle:jdk${version} AS build`,
        "WORKDIR /src",
        'ENV GRADLE_OPTS="-Xmx256m" GRADLE_USER_HOME=/tmp/gradle-home',
        "COPY . .",
        `RUN ${has("gradlew") ? "sh ./gradlew" : "gradle"} bootJar --no-daemon -q -x test -Dorg.gradle.jvmargs=-Xmx512m && ${copyJar("build/libs")} && rm -rf /tmp/gradle-home`,
      ];
  return {
    label: maven ? "Spring Boot app (Maven)" : "Spring Boot app (Gradle)",
    dockerfile: [
      ...NOTE,
      ...build,
      `FROM eclipse-temurin:${version}-jre`,
      "COPY --from=build /out/app.jar /app/app.jar",
      "ENV HOME=/tmp",
      cmd([
        "java",
        "-XX:MaxRAMPercentage=75",
        "-XX:-UsePerfData",
        "-Djava.io.tmpdir=/tmp",
        "-jar",
        "/app/app.jar",
        `--server.port=${PORT}`,
        "--server.address=0.0.0.0",
        "--server.tomcat.threads.max=40",
      ]),
      "",
    ].join("\n"),
    dockerignore: [".git", ".env", ".env.*", "target", "build", ".gradle", ".idea", ""].join("\n"),
  };
}

function staticPlan(): AutoDockerfile {
  return {
    label: "static website",
    dockerfile: [
      ...NOTE,
      "FROM node:22-slim",
      "RUN npm install -g serve@14",
      "WORKDIR /site",
      "COPY . .",
      "ENV HOME=/tmp NO_UPDATE_NOTIFIER=1",
      cmd(["serve", "-l", String(PORT), "--no-clipboard", "."]),
      "",
    ].join("\n"),
    dockerignore: DOCKERIGNORE,
  };
}

/** Decide what to write for a repository, or null when it isn't one of the kinds Mayfly recognises. */
export function planDockerfile(repo: RepoShape): AutoDockerfile | null {
  const names = new Set(repo.paths);
  const has = (name: string) => names.has(name);
  // Java and Go first: such a repository may also have a package.json, only for its front-end tooling.
  const spring = springPlan(repo, has);
  if (spring) return spring;
  const go = goPlan(repo);
  if (go) return go;
  if (repo.packageJson) return nodePlan(repo, has);
  const python = pythonPlan(repo, has);
  if (python) return python;
  if (has("index.html")) return staticPlan();
  return null;
}

/** Folder names that usually hold the website, best first. Used only to choose when several folders hold an app. */
export const FRONTEND_FOLDERS = ["frontend", "web", "client", "app", "site", "www", "ui"];
/** Files at the top that mean the repository is a workspace monorepo, whose apps can't be built from one folder. */
const WORKSPACE_FILES = ["pnpm-workspace.yaml", "lerna.json", "turbo.json", "nx.json", "rush.json"];
/** A folder holding one of these is looked into for an app. */
const APP_FILES = ["package.json", "requirements.txt", "index.html", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts"];
/** At most this many folders are looked into. */
const MAX_APP_FOLDERS = 10;
const WEBSITE_LABELS = new Set(["Next.js", "single-page app (served as static files)", "static website"]);
/** Folder names that are safe to write into a Dockerfile COPY line as they are. */
const SAFE_FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Top-level folders that hold a file Mayfly can start from, in the order they were listed. */
export function appFolderCandidates(root: RepoShape): string[] {
  const names = new Set(root.paths);
  if (WORKSPACE_FILES.some((file) => names.has(file))) return [];
  if (root.packageJson && "workspaces" in root.packageJson) return [];
  const found: string[] = [];
  for (const entry of root.paths) {
    const slash = entry.indexOf("/");
    if (slash < 0) continue;
    const folder = entry.slice(0, slash);
    const file = entry.slice(slash + 1);
    if (!APP_FILES.includes(file)) continue;
    if (!SAFE_FOLDER.test(folder) || found.includes(folder)) continue;
    found.push(folder);
    if (found.length >= MAX_APP_FOLDERS) break;
  }
  return found;
}

/**
 * Choose among the apps found in folders: the only one; else the only website; else the website (or, with no
 * website, the app) in the best-known folder name. Null when the choice would be a guess.
 */
export function chooseAppFolder(apps: { folder: string; plan: AutoDockerfile }[]): { folder: string; plan: AutoDockerfile } | null {
  if (apps.length <= 1) return apps[0] ?? null;
  const websites = apps.filter((app) => WEBSITE_LABELS.has(app.plan.label));
  if (websites.length === 1) return websites[0];
  const pool = websites.length ? websites : apps;
  for (const name of FRONTEND_FOLDERS) {
    const match = pool.find((app) => app.folder.toLowerCase() === name);
    if (match) return match;
  }
  return null;
}

/** The same Dockerfile, built from one folder of the repository instead of the whole of it. */
export function inFolder(plan: AutoDockerfile, folder: string): AutoDockerfile {
  if (!SAFE_FOLDER.test(folder)) throw new Error("Unsafe folder name");
  const lines = plan.dockerfile.split("\n");
  const copy = lines.indexOf("COPY . .");
  if (copy < 0) throw new Error("The Dockerfile has no COPY line to change");
  lines[copy] = `COPY ${folder}/ .`;
  // The package files copied before the rest (see installSteps) come from the folder too.
  for (let i = 0; i < copy; i += 1) {
    const manifests = /^COPY ((?:[\w.@*-]+ )+)\.\/$/.exec(lines[i]);
    if (manifests) {
      const files = manifests[1].trim().split(" ").map((file) => `${folder}/${file}`);
      lines[i] = `COPY ${files.join(" ")} ./`;
    }
  }
  const note = [
    `# Written by Mayfly because this repository has no Dockerfile. It found the app in ${folder}/ and builds only that folder.`,
    "# To change how it is built, add your own Dockerfile at the top of the repository: that one is used instead.",
  ];
  const body = lines.filter((line) => !NOTE.includes(line));
  return {
    label: `${plan.label} in ${folder}/`,
    dockerfile: [...note, ...body].join("\n"),
    // .dockerignore patterns only match at the top, so also leave out the installed and built files inside folders.
    dockerignore: [plan.dockerignore.trimEnd(), "**/node_modules", "**/.next", "**/.env", "**/.env.*", ""].join("\n"),
  };
}

/** Whether Mayfly may write a Dockerfile itself. PREVIEW_AUTO_DOCKERFILE=false turns it off. */
export function autoDockerfileEnabled(env: Record<string, string | undefined> = process.env) {
  return !/^(0|false|no|off)$/i.test((env.PREVIEW_AUTO_DOCKERFILE ?? "").trim());
}

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FOLDERS = 30;
const SKIPPED_FOLDERS = new Set([".git", "node_modules", ".next", "dist", "build", ".venv", "venv"]);

/** A regular file's text. Links and anything over 1 MB are ignored, so a repository can't point this at other files. */
async function readSmall(file: string): Promise<string | null> {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return null;
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

export async function readRepoShape(dir: string): Promise<RepoShape> {
  const paths: string[] = [];
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  let folders = 0;
  for (const entry of entries) {
    if (entry.isFile()) paths.push(entry.name);
    else if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name) && folders < MAX_FOLDERS) {
      folders += 1;
      for (const inner of await readdir(path.join(dir, entry.name), { withFileTypes: true }).catch(() => [])) {
        if (inner.isFile()) paths.push(`${entry.name}/${inner.name}`);
      }
    }
  }
  // A Go repository often keeps its main package in cmd/<name>/, one level deeper than the rest of this looks.
  const cmdDir = path.join(dir, "cmd");
  if ((await lstat(cmdDir).catch(() => null))?.isDirectory()) {
    let commands = 0;
    for (const inner of await readdir(cmdDir, { withFileTypes: true }).catch(() => [])) {
      if (!inner.isDirectory() || commands >= MAX_FOLDERS) continue;
      commands += 1;
      const main = await lstat(path.join(cmdDir, inner.name, "main.go")).catch(() => null);
      if (main?.isFile()) paths.push(`cmd/${inner.name}/main.go`);
    }
  }
  const rawPackage = await readSmall(path.join(dir, "package.json"));
  let packageJson: Record<string, unknown> | null = null;
  if (rawPackage !== null) {
    try {
      const parsed: unknown = JSON.parse(rawPackage);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) packageJson = parsed as Record<string, unknown>;
    } catch {
      packageJson = null;
    }
  }
  return {
    paths,
    packageJson,
    requirements: await readSmall(path.join(dir, "requirements.txt")),
    procfile: await readSmall(path.join(dir, "Procfile")),
    goMod: await readSmall(path.join(dir, "go.mod")),
    pom: await readSmall(path.join(dir, "pom.xml")),
    gradle: (await readSmall(path.join(dir, "build.gradle"))) ?? (await readSmall(path.join(dir, "build.gradle.kts"))),
  };
}

/**
 * Write a Dockerfile (and a .dockerignore, if the repository has none) into a checked-out repository. Returns what
 * was written, or null when there is nothing Mayfly recognises. The caller has already seen that there is no Dockerfile.
 */
/** What to build: the app at the top, or else the one Mayfly picks from the folders one level down. */
export async function planRepository(dir: string): Promise<AutoDockerfile | null> {
  const root = await readRepoShape(dir);
  const top = planDockerfile(root);
  if (top) return top;
  const apps: { folder: string; plan: AutoDockerfile }[] = [];
  for (const folder of appFolderCandidates(root)) {
    // Only real folders: a link could point outside the checkout.
    const info = await lstat(path.join(dir, folder)).catch(() => null);
    if (!info?.isDirectory()) continue;
    const plan = planDockerfile(await readRepoShape(path.join(dir, folder)));
    if (plan) apps.push({ folder, plan });
  }
  const chosen = chooseAppFolder(apps);
  return chosen ? inFolder(chosen.plan, chosen.folder) : null;
}

export async function writeAutoDockerfile(dir: string): Promise<AutoDockerfile | null> {
  const plan = await planRepository(dir);
  if (!plan) return null;
  await writeFile(path.join(dir, "Dockerfile"), plan.dockerfile);
  const hasIgnore = await lstat(path.join(dir, ".dockerignore")).then(
    () => true,
    () => false,
  );
  if (!hasIgnore) await writeFile(path.join(dir, ".dockerignore"), plan.dockerignore);
  return plan;
}

/** The sentence shown when nothing could be written: what Mayfly knows, and the way out. */
export const NO_DOCKERFILE_MESSAGE =
  "There's no Dockerfile at the top of the repository, and Mayfly couldn't tell what kind of app it is. It can write one itself for Next.js, Vite, React, Vue or Angular apps, Node.js servers (Express, NestJS), plain HTML sites, Flask, FastAPI and Django apps, Go services, and Spring Boot apps (Maven or Gradle), at the top or in one folder such as frontend/ or backend/. Otherwise add a Dockerfile that listens on port 3000, and push again.";
