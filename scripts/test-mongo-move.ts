/**
 * Moving Mayfly's data from data/state.json into MongoDB, once, on its first start there.
 * Uses a stand-in collection with MongoDB's behaviour for these calls (findOne, insertOne with a unique _id).
 * Run with: npx tsx scripts/test-mongo-move.ts
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type Doc = { _id: string; data: unknown; updatedAt: Date; importedFrom?: string };

function fakeCollection(start: Doc[] = []) {
  const docs = new Map(start.map((doc) => [doc._id, doc]));
  let inserts = 0;
  return {
    docs,
    get inserts() {
      return inserts;
    },
    async findOne(filter: { _id: string }) {
      return docs.get(filter._id) ?? null;
    },
    async insertOne(doc: Doc) {
      inserts += 1;
      if (docs.has(doc._id)) throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
      docs.set(doc._id, doc);
      return { acknowledged: true };
    },
  };
}

async function main() {
  const { importFileState } = await import("../src/lib/store-mongo");
  type Col = Parameters<typeof importFileState>[0];
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const dir = await mkdtemp(path.join(os.tmpdir(), "mayfly-mongo-move-"));
  const file = path.join(dir, "state.json");
  const state = {
    environments: [
      { id: "env_1", repository: "o/r", prNumber: 1, status: "ready", sha: "a", branch: "b", comments: [], createdAt: "", updatedAt: "" },
      { id: "env_2", repository: "o/r", prNumber: 2, status: "destroyed", sha: "c", branch: "d", comments: [], createdAt: "", updatedAt: "" },
    ],
    previewSettings: { "o/r": { vars: [], size: "large", updatedAt: "" } },
  };
  await writeFile(file, JSON.stringify(state));
  const before = await readFile(file, "utf8");

  await check("an empty MongoDB gets the file's data, marked as moved in", async () => {
    const col = fakeCollection();
    assert.equal(await importFileState(col as unknown as Col, file), "imported");
    const doc = col.docs.get("state");
    assert.ok(doc);
    assert.equal(doc.importedFrom, "data/state.json");
    const data = doc.data as typeof state;
    assert.deepEqual(
      data.environments.map((env) => env.id),
      ["env_1", "env_2"],
    );
    assert.equal((data.previewSettings["o/r"] as { size?: string }).size, "large");
  });

  await check("clients' custom domains are kept", async () => {
    const domain = {
      domain: "preview.client.com",
      repository: "o/r",
      accountId: "user_1",
      token: "a".repeat(32),
      createdAt: "2026-12-01T00:00:00.000Z",
      createdBy: "user_1",
      verifiedAt: "2026-12-01T01:00:00.000Z",
    };
    const withDomain = path.join(dir, "domains.json");
    await writeFile(withDomain, JSON.stringify({ ...state, customDomains: [domain] }));
    const col = fakeCollection();
    assert.equal(await importFileState(col as unknown as Col, withDomain), "imported");
    assert.deepEqual((col.docs.get("state")?.data as { customDomains?: unknown }).customDomains, [domain]);
  });

  await check("every kind of saved data is read by both the file store and the MongoDB store", async () => {
    // Each store has its own asState, and one that skips a field silently deletes it on the next save.
    const lib = path.join(import.meta.dirname, "..", "src", "lib");
    const store = await readFile(path.join(lib, "store.ts"), "utf8");
    const mongo = await readFile(path.join(lib, "store-mongo.ts"), "utf8");
    const shape = /export interface State \{([\s\S]*?)\r?\n\}/.exec(store)?.[1] ?? "";
    const fields = [...shape.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1]);
    assert.ok(fields.includes("environments") && fields.includes("customDomains"), "couldn't read State's fields");
    for (const [name, source] of [["store.ts", store], ["store-mongo.ts", mongo]]) {
      const body = /function asState\([\s\S]*?\r?\n\}/.exec(source)?.[0] ?? "";
      const missing = fields.filter((field) => !body.includes(`(value as State).${field}`));
      assert.deepEqual(missing, [], `${name}'s asState drops: ${missing.join(", ")}`);
    }
  });

  await check("the file itself is left exactly as it was", async () => {
    assert.equal(await readFile(file, "utf8"), before);
  });

  await check("data already in MongoDB is never overwritten", async () => {
    const existing: Doc = { _id: "state", data: { environments: [] }, updatedAt: new Date(0) };
    const col = fakeCollection([existing]);
    assert.equal(await importFileState(col as unknown as Col, file), "exists");
    assert.equal(col.inserts, 0);
    assert.equal(col.docs.get("state"), existing);
  });

  await check("two Mayfly processes at once: one moves it, the other keeps its hands off", async () => {
    const col = fakeCollection();
    const racing = { ...col, findOne: async () => null, insertOne: col.insertOne, docs: col.docs };
    await importFileState(racing as unknown as Col, file);
    assert.equal(await importFileState(racing as unknown as Col, file), "exists");
    assert.equal(col.docs.size, 1);
  });

  await check("no file: nothing to move (a new install)", async () => {
    const col = fakeCollection();
    assert.equal(await importFileState(col as unknown as Col, path.join(dir, "missing.json")), "no-file");
    assert.equal(col.inserts, 0);
  });

  await check("a damaged or foreign file stops the move instead of starting empty", async () => {
    const broken = path.join(dir, "broken.json");
    await writeFile(broken, "{ not json");
    await assert.rejects(importFileState(fakeCollection() as unknown as Col, broken), /couldn't be read/);
    const foreign = path.join(dir, "foreign.json");
    await writeFile(foreign, JSON.stringify({ hello: "world" }));
    await assert.rejects(importFileState(fakeCollection() as unknown as Col, foreign), /doesn't look like Mayfly's/);
  });

  await check("a file over 15 MB is refused with the reason (MongoDB's 16 MB document limit)", async () => {
    const big = path.join(dir, "big.json");
    await writeFile(big, JSON.stringify({ environments: [], pad: "x".repeat(16 * 1024 * 1024) }));
    await assert.rejects(importFileState(fakeCollection() as unknown as Col, big), /too big to move into MongoDB/);
  });

  await rm(dir, { recursive: true, force: true });
  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
