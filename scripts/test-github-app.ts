/**
 * Mayfly as a GitHub App, against a fake GitHub that checks the app's signed tokens with the real public key:
 * signing in, one-hour access keys per repository (cached, renewed), the personal token as fallback, installed
 * repositories becoming allowed, Mayfly's own comment found by the app's bot name, and the app's secrets kept out of
 * git and Docker.
 * Run: npx tsx scripts/test-github-app.ts
 */
import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

let passed = 0;
async function check(name: string, run: () => void | Promise<void>) {
  await run();
  passed += 1;
  console.log(`ok - ${name}`);
}

// ---------- fake GitHub ----------
const calls: string[] = [];
let tokenCounter = 0;
let tokenLifetimeMs = 60 * 60 * 1000;
let down = false;
const issued = new Set<string>();

function jwtValid(req: IncomingMessage) {
  const auth = String(req.headers.authorization ?? "");
  const jwt = auth.replace(/^Bearer /, "");
  const [h, p, s] = jwt.split(".");
  if (!h || !p || !s) return false;
  const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"));
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  const now = Math.floor(Date.now() / 1000);
  return ok && header.alg === "RS256" && payload.iss === "4242" && payload.exp - payload.iat <= 600 && payload.exp > now;
}

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url ?? "/", "http://x");
    const key = `${req.method} ${url.pathname}`;
    calls.push(key);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (down) return send(503, { message: "down" });
    const auth = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
    const asApp = url.pathname.startsWith("/app") || /\/installation$/.test(url.pathname);
    if (asApp && !jwtValid(req)) return send(401, { message: "bad JWT" });
    if (!asApp && !issued.has(auth) && auth !== "ghp_personal") return send(401, { message: "bad token" });

    if (key === "GET /repos/acme/web/installation") return send(200, { id: 7 });
    if (key === "GET /repos/acme/api/installation") return send(200, { id: 7 });
    if (/^GET \/repos\/[^/]+\/[^/]+\/installation$/.test(key)) return send(404, { message: "Not Found" });
    if (key === "POST /app/installations/7/access_tokens") {
      const body = raw ? JSON.parse(raw) : {};
      tokenCounter += 1;
      const token = `ghs_app_${tokenCounter}${body.repositories ? `_${body.repositories.join("+")}` : "_all"}`;
      issued.add(token);
      return send(201, { token, expires_at: new Date(Date.now() + tokenLifetimeMs).toISOString() });
    }
    if (key === "GET /app/installations") return send(200, [{ id: 7 }]);
    if (key === "GET /installation/repositories") {
      return send(200, { repositories: [{ full_name: "Acme/Web" }, { full_name: "acme/api" }, { full_name: "bad name" }] });
    }
    if (key === "GET /app") return send(200, { slug: "mayfly-preview" });
    if (key === "GET /repos/acme/web/issues/9/comments") {
      return send(200, [
        { id: 3, user: { login: "someone" }, body: "<!-- mayfly-preview -->\nfake" },
        { id: 5, user: { login: "mayfly-preview[bot]" }, body: "<!-- mayfly-preview -->\nold" },
      ]);
    }
    if (key === "PATCH /repos/acme/web/issues/comments/5") return send(200, { id: 5 });
    if (key === "GET /user") return send(403, { message: "Resource not accessible by integration" });
    send(404, { message: `fake miss ${key}` });
  });
});
async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  process.env.GITHUB_API_URL = `http://127.0.0.1:${port}`;
  process.env.GITHUB_APP_ID = "4242";
  process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = Buffer.from(pem).toString("base64");
  process.env.GITHUB_TOKEN = "ghp_personal";
  process.env.PREVIEW_REPOS = "acme/listed";

  const app = await import("../src/lib/github-app");
  const { previewRepos, repositoryAllowed, githubConfigured } = await import("../src/lib/config");
  const { childEnv, gitAuthEnv } = await import("../src/lib/builder");
  const { publishPullRequestComment } = await import("../src/lib/http");

  try {
    await check("the app is recognised from its ID and base64 private key", () => {
      assert.equal(app.githubAppConfigured(), true);
      assert.equal(githubConfigured(), true);
    });

    await check("the app's sign-in token is signed RS256 with its key and lasts under 10 minutes", () => {
      const jwt = app.appJwt();
      const [h, p, s] = jwt.split(".");
      assert.ok(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url")));
      const payload = JSON.parse(Buffer.from(p, "base64url").toString());
      assert.equal(payload.iss, "4242");
      assert.ok(payload.exp - payload.iat <= 600 && payload.iat <= Math.floor(Date.now() / 1000) - 59, "backdated a minute");
    });

    await check("an installed repository gets an access key from the app, limited to that repository", async () => {
      const token = await app.githubTokenFor("acme/web");
      assert.match(token, /^ghs_app_\d+_web$/);
    });

    await check("the key is reused while it has more than five minutes left", async () => {
      const before = calls.filter((c) => c === "POST /app/installations/7/access_tokens").length;
      await app.githubTokenFor("acme/web");
      await app.githubTokenFor("ACME/Web");
      assert.equal(calls.filter((c) => c === "POST /app/installations/7/access_tokens").length, before);
    });

    await check("a key close to expiring is renewed", async () => {
      app.resetGithubAppCache();
      tokenLifetimeMs = 4 * 60 * 1000;
      const first = await app.githubTokenFor("acme/web");
      tokenLifetimeMs = 60 * 60 * 1000;
      const second = await app.githubTokenFor("acme/web");
      assert.notEqual(first, second);
    });

    await check("a repository the app isn't installed on uses the personal token", async () => {
      assert.equal(await app.githubTokenFor("acme/elsewhere"), "ghp_personal");
      assert.equal(await app.githubTokenFor("not a repo"), "ghp_personal");
    });

    await check("if GitHub can't be reached as the app, the personal token is used instead of failing", async () => {
      app.resetGithubAppCache();
      down = true;
      assert.equal(await app.githubTokenFor("acme/web"), "ghp_personal");
      down = false;
    });

    await check("every repository the app is installed on becomes allowed, next to PREVIEW_REPOS", async () => {
      app.resetGithubAppCache();
      assert.deepEqual(await app.refreshInstalledRepositories(), ["acme/api", "acme/web"]);
      assert.deepEqual(previewRepos(), ["acme/api", "acme/listed", "acme/web"]);
      assert.equal(repositoryAllowed("Acme/API"), true);
      assert.equal(repositoryAllowed("acme/other"), false);
    });

    await check("if GitHub is down, the last installed list is kept", async () => {
      down = true;
      assert.deepEqual(await app.refreshInstalledRepositories(), ["acme/api", "acme/web"]);
      down = false;
    });

    await check("installation events refresh the list; other events don't", () => {
      assert.equal(app.installationChanged("installation"), true);
      assert.equal(app.installationChanged("installation_repositories"), true);
      assert.equal(app.installationChanged("pull_request"), false);
    });

    await check("Mayfly finds its own comment by the app's bot name and edits it, not someone else's", async () => {
      app.resetGithubAppCache();
      const id = await publishPullRequestComment("acme/web", 9, "new body");
      assert.equal(id, 5);
      assert.ok(calls.includes("PATCH /repos/acme/web/issues/comments/5"));
      assert.ok(!calls.includes("PATCH /repos/acme/web/issues/comments/3"));
    });

    await check("only keys the app issued count as the app's", async () => {
      assert.equal(await app.appLoginFor("ghp_personal"), null);
    });

    await check("the app's ID and key never reach git or Docker", () => {
      const env = childEnv();
      for (const name of ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_PRIVATE_KEY_BASE64", "GITHUB_TOKEN"]) {
        assert.equal(env[name], undefined, name);
      }
    });

    await check("git gets the access key only as a github.com header, in its environment", () => {
      assert.deepEqual(gitAuthEnv(""), {});
      const env = gitAuthEnv("ghs_abc");
      assert.equal(env.GIT_CONFIG_KEY_0, "http.https://github.com/.extraheader");
      assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from("x-access-token:ghs_abc").toString("base64")}`);
    });

    await check("a key that isn't a private key turns the app off instead of crashing", () => {
      process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = Buffer.from("-----BEGIN RSA PRIVATE KEY-----\nnope\n-----END RSA PRIVATE KEY-----").toString("base64");
      assert.equal(app.githubAppConfigured(), false);
      process.env.GITHUB_APP_ID = "";
      process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = "";
      process.env.GITHUB_APP_PRIVATE_KEY = pem.replace(/\n/g, "\\n");
      process.env.GITHUB_APP_ID = "4242";
      assert.equal(app.githubAppConfigured(), true, "a PEM written on one line with \\n also works");
    });

    console.log(`\n${passed} checks passed.`);
  } finally {
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  server.close();
});
