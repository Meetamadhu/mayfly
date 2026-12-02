/**
 * Backend previews: build from a folder, run a command before start, open on a chosen page.
 * Run with: npx tsx scripts/test-app-source.ts
 */
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function main() {
  const { parseAppSource, withOpenPath, cleanFolder, isApiRequest, asStoredAppSource } = await import("../src/lib/app-source");
  const { applySettingsUpdate, envFromSettings, settingsView } = await import("../src/lib/preview-settings");
  const { asStoredSettings } = await import("../src/lib/preview-settings-shape");
  const { appFolder, hasDockerfile } = await import("../src/lib/builder");
  const { runBeforeStart } = await import("../src/lib/deployer");
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const tmp = await mkdtemp(path.join(os.tmpdir(), "mayfly-app-source-"));

  await check("folder: plain and nested folders are kept, written any common way", () => {
    assert.deepEqual(parseAppSource({ folder: "backend" }), { ok: true, value: { folder: "backend" } });
    assert.deepEqual(parseAppSource({ folder: "./apps/api/" }), { ok: true, value: { folder: "apps/api" } });
    assert.equal(cleanFolder(" /backend/ "), "backend");
    assert.deepEqual(parseAppSource({ folder: "" }), { ok: true, value: {} });
  });

  await check("folder: .., hidden folders, spaces and too-deep paths are refused", () => {
    for (const bad of ["..", "../etc", "backend/../..", ".git", "a/.hidden", "my app", "a/b/c/d/e", "a\\b"]) {
      assert.equal(parseAppSource({ folder: bad }).ok, false, bad);
    }
  });

  await check("command before start: one line, 500 characters at most", () => {
    assert.deepEqual(parseAppSource({ beforeStart: " npx prisma migrate deploy " }), {
      ok: true,
      value: { beforeStart: "npx prisma migrate deploy" },
    });
    assert.equal(parseAppSource({ beforeStart: "a\nb" }).ok, false);
    assert.equal(parseAppSource({ beforeStart: "x".repeat(501) }).ok, false);
  });

  await check("open at: a path on the preview only", () => {
    assert.deepEqual(parseAppSource({ openPath: "/api-docs" }), { ok: true, value: { openPath: "/api-docs" } });
    assert.deepEqual(parseAppSource({ openPath: "/" }), { ok: true, value: {} });
    for (const bad of ["api-docs", "//evil.example", "https://evil.example", "/a b", "/x?y=1", "/x#top", "/\\evil"]) {
      assert.equal(parseAppSource({ openPath: bad }).ok, false, bad);
    }
    assert.equal(withOpenPath("https://h/p/o/n/4/", "/api-docs"), "https://h/p/o/n/4/api-docs");
    assert.equal(withOpenPath("https://h:14301", "/api-docs"), "https://h:14301/api-docs");
    assert.equal(withOpenPath("https://h:14301", undefined), "https://h:14301");
  });

  await check("backend folder: a second folder, never the website's", () => {
    assert.deepEqual(parseAppSource({ folder: "frontend", apiFolder: "./backend/" }), {
      ok: true,
      value: { folder: "frontend", apiFolder: "backend" },
    });
    assert.deepEqual(parseAppSource({ apiFolder: "server" }), { ok: true, value: { apiFolder: "server" } });
    assert.equal(parseAppSource({ folder: "app", apiFolder: "App" }).ok, false);
    for (const bad of ["..", ".git", "a/../b", "my api"]) assert.equal(parseAppSource({ apiFolder: bad }).ok, false, bad);
  });

  await check("backend path: /api by default, plain paths only, never /", () => {
    assert.deepEqual(parseAppSource({ apiPath: "/api" }), { ok: true, value: {} });
    assert.deepEqual(parseAppSource({ apiPath: "/api/" }), { ok: true, value: {} });
    assert.deepEqual(parseAppSource({ apiPath: "/backend/v1/" }), { ok: true, value: { apiPath: "/backend/v1" } });
    for (const bad of ["/", "//", "api", "/_next", "/__preview_logs", "/a b", "/x?y", "/a/../b", "/a/b/c/d/e"]) {
      assert.equal(parseAppSource({ apiPath: bad }).ok, false, bad);
    }
  });

  await check("backend path: the path and everything under it, nothing that only starts the same", () => {
    assert.equal(isApiRequest("/api", "/api"), true);
    assert.equal(isApiRequest("/api/items?x=1", "/api"), true);
    assert.equal(isApiRequest("/api?x=1", "/api"), true);
    assert.equal(isApiRequest("/apiary", "/api"), false);
    assert.equal(isApiRequest("/", "/api"), false);
    assert.equal(isApiRequest("/v1/api", "/api"), false);
  });

  await check("backend: a saved entry that names the website's folder is dropped, the rest kept", () => {
    assert.deepEqual(asStoredAppSource({ folder: "web", apiFolder: "web", apiPath: "/srv" }), { folder: "web", apiPath: "/srv" });
    assert.deepEqual(asStoredAppSource({ apiFolder: "backend" }), { apiFolder: "backend" });
  });

  await check("backend: saved, shown and handed to the deployer", () => {
    const first = applySettingsUpdate({ vars: [], folder: "frontend", apiFolder: "backend", apiPath: "/srv" }, undefined, { now: "2026-12-01T00:00:00Z" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.settings.apiFolder, "backend");
    assert.equal(first.settings.apiPath, "/srv");
    const view = settingsView("acme/shop", first.settings);
    assert.equal(view.apiFolder, "backend");
    assert.equal(view.apiPath, "/srv");
    assert.deepEqual(envFromSettings(first.settings).source, { folder: "frontend", apiFolder: "backend", apiPath: "/srv" });
    const kept = applySettingsUpdate({ vars: [] }, first.settings);
    assert.equal(kept.ok && kept.settings.apiFolder, "backend");
    const cleared = applySettingsUpdate({ vars: [], apiFolder: "", apiPath: "" }, first.settings);
    assert.equal(cleared.ok && cleared.settings.apiFolder, undefined);
    assert.equal(cleared.ok && cleared.settings.apiPath, undefined);
    const stored = asStoredSettings({ "acme/shop": { vars: [], apiFolder: "backend", apiPath: "/srv", updatedAt: "x" } });
    assert.equal(stored?.["acme/shop"].apiFolder, "backend");
  });

  await check("settings: saved, shown, kept when not sent, cleared when empty", () => {
    const first = applySettingsUpdate({ vars: [], folder: "backend", beforeStart: "npm run migrate", openPath: "/api-docs" }, undefined, {
      now: "2026-12-01T00:00:00Z",
    });
    assert.ok(first.ok);
    assert.equal(first.settings.folder, "backend");
    const view = settingsView("o/r", first.settings);
    assert.deepEqual([view.folder, view.beforeStart, view.openPath], ["backend", "npm run migrate", "/api-docs"]);
    // An older page that doesn't send them keeps them.
    const kept = applySettingsUpdate({ vars: [] }, first.settings);
    assert.ok(kept.ok);
    assert.equal(kept.settings.beforeStart, "npm run migrate");
    const cleared = applySettingsUpdate({ vars: [], folder: "", beforeStart: "", openPath: "" }, first.settings);
    assert.ok(cleared.ok);
    assert.equal(cleared.settings.folder, undefined);
    assert.equal(cleared.settings.openPath, undefined);
    const bad = applySettingsUpdate({ vars: [], folder: "../x" }, first.settings);
    assert.equal(bad.ok, false);
  });

  await check("settings: the deployer gets them; a damaged saved entry is dropped", () => {
    const env = envFromSettings({ vars: [], folder: "backend", beforeStart: "x", openPath: "/docs", updatedAt: "" });
    assert.deepEqual(env.source, { folder: "backend", beforeStart: "x", openPath: "/docs" });
    assert.equal(envFromSettings({ vars: [], updatedAt: "" }).source, undefined);
    const stored = asStoredSettings({ "o/r": { vars: [], folder: "../../etc", openPath: "/ok" } });
    assert.equal(stored?.["o/r"].folder, undefined);
    assert.equal(stored?.["o/r"].openPath, "/ok");
  });

  await check("build folder: real folders inside the checkout only", async () => {
    const source = path.join(tmp, "source");
    await mkdir(path.join(source, "apps", "api"), { recursive: true });
    await writeFile(path.join(source, "README.md"), "hi");
    await symlink("/etc", path.join(source, "linked"));
    await symlink(path.join(source, "apps"), path.join(source, "alias"));
    assert.equal(await appFolder(source, undefined), source);
    assert.equal(await appFolder(source, "apps/api"), path.join(source, "apps", "api"));
    await assert.rejects(appFolder(source, "backend"), /no backend\/ folder/);
    await assert.rejects(appFolder(source, "README.md"), /isn't a plain folder/);
    await assert.rejects(appFolder(source, "linked"), /isn't a plain folder/);
    await assert.rejects(appFolder(source, "alias/api"), /isn't a plain folder/);
    await assert.rejects(appFolder(source, ".."), /isn't a folder Mayfly can build/);
  });

  await check("Dockerfile: an empty one counts as none; a link is refused", async () => {
    const dir = path.join(tmp, "df");
    await mkdir(dir);
    assert.equal(await hasDockerfile(dir), false);
    await writeFile(path.join(dir, "Dockerfile"), "");
    assert.equal(await hasDockerfile(dir), false);
    await writeFile(path.join(dir, "Dockerfile"), "FROM node:22\n");
    assert.equal(await hasDockerfile(dir), true);
    const linked = path.join(tmp, "df-link");
    await mkdir(linked);
    await symlink("/etc/hostname", path.join(linked, "Dockerfile"));
    await assert.rejects(hasDockerfile(linked), /link/);
  });

  // A stand-in for docker that records what it was given, then exits with FAKE_DOCKER_EXIT.
  const bin = path.join(tmp, "bin");
  await mkdir(bin);
  const record = path.join(tmp, "docker-call.txt");
  await writeFile(
    path.join(bin, "docker"),
    `#!/bin/sh\nif [ "$1" = "rm" ]; then exit 0; fi\nprintf '%s\\n' "$@" > "${record}"\necho "DB=$DATABASE_URL" >> "${record}"\necho "applying migration with $DATABASE_URL"\nexit "\${FAKE_DOCKER_EXIT:-0}"\n`,
  );
  await chmod(path.join(bin, "docker"), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.PREVIEW_RUNTIME = "docker";
  const input = {
    envId: "env_abc",
    deploymentId: "d1",
    repository: "o/r",
    prNumber: 4,
    sha: "abc1234",
    branch: "b",
    size: "standard",
  } as unknown as Parameters<typeof runBeforeStart>[0];
  const secret = "postgres://u:supersecretpw@db:5432/pr4";
  const env = { runtime: { DATABASE_URL: secret }, build: {}, unreadable: [], source: { beforeStart: "npx prisma migrate deploy" } };

  await check("before start: same limits as the app, values only by name, the image's own shell", async () => {
    process.env.FAKE_DOCKER_EXIT = "0";
    await runBeforeStart(input, "mayfly-o-r:4-abc", env);
    const call = await readFile(record, "utf8");
    const args = call.split("\n").filter((line) => !line.startsWith("DB="));
    for (const flag of ["--rm", "--read-only", "--cap-drop", "no-new-privileges", "--pids-limit", "1000:1000", "--memory"]) {
      assert.ok(args.includes(flag), flag);
    }
    assert.ok(args.includes("DATABASE_URL"), "passed by name");
    assert.ok(!args.some((arg) => arg.includes("supersecretpw")), "the value is never an argument");
    assert.ok(call.includes(`DB=${secret}`), "docker reads the value from its own environment");
    const entry = args.indexOf("--entrypoint");
    assert.deepEqual(args.slice(entry, entry + 5), ["--entrypoint", "sh", "mayfly-o-r:4-abc", "-c", "npx prisma migrate deploy"]);
    assert.ok(args.includes("mayfly-before-env_abc"));
  });

  await check("before start: a failure says what ran and what it printed, with values hidden", async () => {
    process.env.FAKE_DOCKER_EXIT = "3";
    await assert.rejects(runBeforeStart(input, "img", env), (error: Error) => {
      assert.match(error.message, /npx prisma migrate deploy\) failed/);
      assert.match(error.message, /exit code 3/);
      assert.match(error.message, /applying migration with ••••/);
      assert.ok(!error.message.includes("supersecretpw"));
      return true;
    });
  });

  await check("before start: nothing runs without a command or outside Docker", async () => {
    await rm(record, { force: true });
    await runBeforeStart(input, "img", { ...env, source: {} });
    process.env.PREVIEW_RUNTIME = "process";
    await runBeforeStart(input, "img", env);
    await assert.rejects(readFile(record, "utf8"));
  });

  await rm(tmp, { recursive: true, force: true });
  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
