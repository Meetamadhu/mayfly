/**
 * A check setup.sh runs inside the Mayfly container after Mayfly starts on MongoDB. It reads MongoDB directly (not
 * through Mayfly) and, with --compare, checks that every live preview in the old data/state.json is there too.
 * Prints counts only, never the database address. Exit code 0 when it matches, 1 when it doesn't.
 *
 *   node deploy/aws/check-mongo.cjs            is the data in MongoDB?
 *   node deploy/aws/check-mongo.cjs --compare  ...and does it hold everything data/state.json had?
 *   node deploy/aws/check-mongo.cjs --previews can Mayfly sign in to the previews' MongoDB to make databases?
 */
const { readFileSync, existsSync } = require("node:fs");
const path = require("node:path");
const { MongoClient } = require("mongodb");

const WAIT_MS = 60_000;

function liveIds(state) {
  const list = Array.isArray(state && state.environments) ? state.environments : [];
  return list.filter((env) => env && env.status !== "destroyed").map((env) => String(env.id));
}

/** The previews' MongoDB (PREVIEW_DB_MONGO_URL): Mayfly signs in as its admin to make and remove databases. */
async function checkPreviews() {
  const uri = (process.env.PREVIEW_DB_MONGO_URL || "").trim();
  if (!uri) {
    console.log("PREVIEW_DB_MONGO_URL isn't set: previews can't get their own MongoDB databases.");
    return 1;
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  try {
    const { databases } = await client.db("admin").admin().listDatabases({ nameOnly: true });
    const previews = databases.filter((db) => db.name.startsWith("pv_")).length;
    console.log(`  Mayfly can sign in to the previews' MongoDB (${previews} preview database(s) in it now).`);
    if (databases.some((db) => db.name === "mayfly")) {
      console.log("  It holds a database called mayfly: Mayfly's own data must not be in the previews' MongoDB.");
      return 1;
    }
    return 0;
  } finally {
    await client.close();
  }
}

async function main() {
  if (process.argv.includes("--previews")) return checkPreviews();
  const uri = (process.env.MONGODB_URI || "").trim();
  if (!uri) {
    console.log("MONGODB_URI isn't set: Mayfly is using data/state.json.");
    return 1;
  }
  const compare = process.argv.includes("--compare");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  try {
    const col = client.db("mayfly").collection("state");
    // Mayfly moves the file in on its first read of the data, which can take a few seconds after it starts.
    const deadline = Date.now() + WAIT_MS;
    let doc = await col.findOne({ _id: "state" });
    while (!doc && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      doc = await col.findOne({ _id: "state" });
    }
    const file = path.join(process.cwd(), "data", "state.json");
    const fileState = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    if (!doc) {
      if (fileState && liveIds(fileState).length) {
        console.log("MongoDB has no Mayfly data yet, but data/state.json has previews: the move didn't happen.");
        return 1;
      }
      console.log("MongoDB is ready. Mayfly has no data yet (a new install).");
      return 0;
    }
    const inMongo = new Set(liveIds(doc.data));
    console.log(`MongoDB holds Mayfly's data: ${inMongo.size} live preview(s)${doc.importedFrom ? `, moved in from ${doc.importedFrom}` : ""}.`);
    if (!compare || !fileState) return 0;
    const fromFile = liveIds(fileState);
    const missing = fromFile.filter((id) => !inMongo.has(id));
    console.log(`data/state.json had ${fromFile.length} live preview(s); ${fromFile.length - missing.length} of them are in MongoDB.`);
    if (missing.length) {
      console.log(`Missing from MongoDB: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}`);
      return 1;
    }
    return 0;
  } finally {
    await client.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    // The driver's message can include the host, never the password; keep it short anyway.
    console.error(`Couldn't check MongoDB: ${String(error && error.message ? error.message : error).replace(/\/\/[^@]*@/g, "//…@")}`);
    process.exit(1);
  },
);
