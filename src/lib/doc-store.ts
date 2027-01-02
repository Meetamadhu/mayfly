import path from "node:path";
import { createExclusive, dataDir, readJson, writeJson } from "./store";
import { mayflyDatabase, usesMongo } from "./store-mongo";

/**
 * A document of its own beside Mayfly's state, for things that change too often to rewrite the whole state each time
 * (chats, announcements, devices): data/<name>.json, or with MongoDB a document in the "site" collection, saved as JSON text because
 * its keys can hold dots. Kept in memory between changes, which are saved one after another before they are answered.
 * Like the website's content (site-store.ts), this expects one Mayfly to use a database at a time.
 */
type Saved = { _id: string; json: string; updatedAt: Date };

export function createDoc<T>(name: string, read: (raw: unknown) => T) {
  const holder = globalThis as unknown as { __mayflyDocs?: Record<string, unknown> };
  const memory = (holder.__mayflyDocs ??= {});
  const exclusive = createExclusive(`__mayflyDoc:${name}`);

  async function load(): Promise<T> {
    if (!(name in memory)) {
      const raw = usesMongo()
        ? await (await mayflyDatabase())
            .collection<Saved>("site")
            .findOne({ _id: name })
            .then((doc) => (doc ? (JSON.parse(doc.json) as unknown) : null))
        : await readJson<unknown>(path.join(dataDir(), `${name}.json`), null);
      // Someone else may have loaded it, and changed it, while this waited.
      if (!(name in memory)) memory[name] = read(raw);
    }
    return memory[name] as T;
  }

  /** `change` edits a copy and returns what to tell the caller. Nothing changes if it throws or can't be saved. */
  function change<R>(edit: (doc: T) => R): Promise<R> {
    return exclusive(async () => {
      const draft = structuredClone(await load());
      const result = edit(draft);
      if (usesMongo()) {
        await (await mayflyDatabase())
          .collection<Saved>("site")
          .replaceOne({ _id: name }, { json: JSON.stringify(draft), updatedAt: new Date() }, { upsert: true });
      } else await writeJson(path.join(dataDir(), `${name}.json`), draft);
      memory[name] = draft;
      return result;
    });
  }

  return { load, change };
}
