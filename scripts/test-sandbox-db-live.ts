/**
 * Sandbox databases against real servers: what one preview's login can and can't reach, and that seed scripts can't
 * run commands on Mayfly's server. Not part of `npm test` (it needs database servers). Run with admin addresses for
 * dedicated, throwaway servers, for example:
 *   PREVIEW_DB_POSTGRES_URL=postgres://admin:pw@127.0.0.1:5432/postgres \
 *   PREVIEW_DB_MYSQL_URL=mysql://admin:pw@127.0.0.1:3306/ \
 *   npx tsx scripts/test-sandbox-db-live.ts
 * Either address can be left out to skip that kind.
 */
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { connectMysql, dropSandbox, parseMysqlUrl, parsePgUrl, provisionSandbox, runPsql, type DbSettings } from "../src/lib/sandbox-db";

const env: Record<string, string | undefined> = { ...process.env, MAYFLY_SECRETS_KEY: process.env.MAYFLY_SECRETS_KEY || "live-test-secret-".repeat(3) };
const marker = path.join(tmpdir(), `mayfly-sandbox-pwned-${process.pid}`);
rmSync(marker, { force: true });

async function postgres(adminUrl: string) {
  const admin = parsePgUrl(adminUrl)!;
  const seed: DbSettings = { kind: "postgres", envName: "DATABASE_URL", seed: "script", script: "CREATE TABLE notes (id int, body text);\nINSERT INTO notes VALUES (1, 'hello');" };
  // psql's own commands in a seed are only text: the script fails, and nothing ran on this machine.
  for (const evil of [`SELECT 1;\n\\! touch ${marker}\n`, `\\copy notes FROM '/etc/passwd'`, `SELECT 1; $$ \\! touch ${marker} $$`]) {
    await assert.rejects(provisionSandbox({ ...seed, script: evil }, "client-a/app", 99, { env }), /The database script failed/);
    assert.ok(!existsSync(marker), "a psql command in a seed never runs");
  }
  const a = await provisionSandbox(seed, "client-a/app", 1, { env });
  const b = await provisionSandbox(seed, "client-b/app", 1, { env });
  assert.ok(a.created && b.created);
  const asA = (url: string, sql: string) => {
    const u = new URL(url);
    return runPsql({ target: { host: u.hostname, port: u.port, user: u.username, password: u.password, database: u.pathname.slice(1), sslmode: null }, sql });
  };
  assert.equal(await asA(a.url, "SELECT body FROM notes"), "hello", "the seed is there");
  assert.equal(await asA(a.url, "SELECT count(*) FROM pg_database WHERE datname LIKE '%client%'"), "0", "database names don't give away repositories");
  const bUrl = new URL(b.url);
  const aUrl = new URL(a.url);
  await assert.rejects(asA(`postgres://${aUrl.username}:${aUrl.password}@${aUrl.host}/${bUrl.pathname.slice(1)}`, "SELECT 1"), /permission denied|not permitted/i, "A can't open B's database");
  await assert.rejects(asA(`postgres://${aUrl.username}:${aUrl.password}@${aUrl.host}/${admin.database}`, "SELECT 1"), /permission denied|not permitted/i, "nor the admin's");
  await assert.rejects(asA(a.url, "CREATE DATABASE extra"), /permission denied/i);
  await assert.rejects(asA(a.url, "COPY notes FROM '/etc/passwd'"), /permission denied|must be superuser|pg_read_server_files/i);
  await assert.rejects(asA(a.url, "SELECT pg_read_file('/etc/passwd')"), /permission denied/i);
  // Again: found, not seeded twice.
  const again = await provisionSandbox(seed, "client-a/app", 1, { env });
  assert.equal(again.created, false);
  assert.equal(await asA(a.url, "SELECT count(*) FROM notes"), "1");
  await dropSandbox("postgres", "client-a/app", 1, { env });
  await dropSandbox("postgres", "client-b/app", 1, { env });
  assert.equal(await runPsql({ target: admin, sql: `SELECT count(*) FROM pg_database WHERE datname IN ('${a.name}', '${b.name}')` }), "0", "removed");
  assert.equal(await runPsql({ target: admin, sql: `SELECT count(*) FROM pg_roles WHERE rolname IN ('${a.name}', '${b.name}')` }), "0");
  console.log("postgres live: ok");
}

async function mysql(adminUrl: string) {
  const seed: DbSettings = { kind: "mysql", envName: "DATABASE_URL", seed: "script", script: "CREATE TABLE notes (id int, body text);\nINSERT INTO notes VALUES (1, 'hello');" };
  for (const evil of [`system touch ${marker}`, `\\! touch ${marker}`, "CREATE TABLE t (x text); LOAD DATA LOCAL INFILE '/etc/passwd' INTO TABLE t;", "SELECT 1 INTO OUTFILE '/tmp/mayfly-out'"]) {
    await assert.rejects(provisionSandbox({ ...seed, script: evil }, "client-a/app", 99, { env }), /The database script failed/, evil);
    assert.ok(!existsSync(marker), "a client command in a seed never runs");
  }
  const a = await provisionSandbox(seed, "client-a/app", 1, { env });
  const b = await provisionSandbox(seed, "client-b/app", 1, { env });
  const as = async (url: string, sql: string) => {
    const target = parseMysqlUrl(url)!;
    const conn = await connectMysql(target, "admin");
    try {
      return await conn.query(sql);
    } finally {
      await conn.end();
    }
  };
  assert.deepEqual(await as(a.url, "SELECT body FROM notes"), [{ body: "hello" }]);
  const shown = (await as(a.url, "SHOW DATABASES")) as { Database: string }[];
  assert.ok(!shown.some((row) => row.Database === b.name), "A doesn't see B's database");
  await assert.rejects(as(a.url, `SELECT * FROM \`${b.name}\`.notes`), /denied/i, "nor read it");
  const bTarget = parseMysqlUrl(b.url)!;
  const aTarget = parseMysqlUrl(a.url)!;
  await assert.rejects(connectMysql({ ...aTarget, database: bTarget.database }, "admin"), /denied/i);
  await assert.rejects(as(a.url, "CREATE DATABASE extra"), /denied/i);
  await assert.rejects(as(a.url, "SELECT * FROM mysql.user"), /denied/i);
  assert.equal((await provisionSandbox(seed, "client-a/app", 1, { env })).created, false);
  await dropSandbox("mysql", "client-a/app", 1, { env });
  await dropSandbox("mysql", "client-b/app", 1, { env });
  const admin = await connectMysql(parseMysqlUrl(adminUrl)!, "admin");
  try {
    const left = (await admin.query("SELECT User FROM mysql.user WHERE User IN (?, ?)", [a.name, b.name])) as unknown[];
    assert.equal(left.length, 0, "logins removed");
    const dbs = (await admin.query("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (?, ?)", [a.name, b.name])) as unknown[];
    assert.equal(dbs.length, 0, "databases removed");
  } finally {
    await admin.end();
  }
  console.log("mysql live: ok");
}

const pg = env.PREVIEW_DB_POSTGRES_URL?.trim();
const my = env.PREVIEW_DB_MYSQL_URL?.trim();
if (!pg && !my) console.log("sandbox-db live: skipped (set PREVIEW_DB_POSTGRES_URL and/or PREVIEW_DB_MYSQL_URL)");
(async () => {
  if (pg) await postgres(pg);
  if (my) await mysql(my);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
