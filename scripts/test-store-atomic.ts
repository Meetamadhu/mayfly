import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readJson, writeJson } from "../src/lib/store";

// Saving must never leave a moment with no file: a request reading state then would see it empty (a signed-in
// user looked signed out, previews vanished). Hammer one file with writes while reading it, and check every read.
async function main() {
  const dir = await mkdtemp(path.join(tmpdir(), "mayfly-store-"));
  const file = path.join(dir, "state.json");
  const MISSING = { missing: true };

  await writeJson(file, { n: 0 });
  let writing = true;
  let reads = 0;
  let missing = 0;

  const writer = (async () => {
    for (let n = 1; n <= 400; n += 1) await writeJson(file, { n, users: ["u-asha"] });
    writing = false;
  })();

  const readers = Array.from({ length: 4 }, async () => {
    while (writing) {
      const value = await readJson<{ n?: number; missing?: boolean }>(file, MISSING);
      reads += 1;
      if (value === MISSING) missing += 1;
    }
  });

  await Promise.all([writer, ...readers]);
  const last = await readJson<{ n: number }>(file, { n: -1 });
  await rm(dir, { recursive: true, force: true });

  assert.equal(missing, 0, `a reader found no file ${missing} times in ${reads} reads`);
  assert.equal(last.n, 400, "the last write is the one kept");
  console.log(`ok - ${reads} reads during 400 saves, never without a file`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
