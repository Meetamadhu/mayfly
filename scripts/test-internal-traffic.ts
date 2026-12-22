import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { gaConfigScript, INTERNAL_TRAFFIC_KEY } from "../src/lib/analytics-events";

const ID = "G-TEST123456";

function open(href: string, stored: Record<string, string> = {}, blocked = false) {
  const store = new Map(Object.entries(stored));
  const url = new URL(href);
  const window: Record<string, unknown> = {};
  let address = href;
  const localStorage = {
    getItem: (key: string) => {
      if (blocked) throw new Error("blocked");
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (blocked) throw new Error("blocked");
      store.set(key, value);
    },
    removeItem: (key: string) => void store.delete(key),
  };
  const history = { state: null, replaceState: (_state: unknown, _title: string, next: string) => void (address = url.origin + next) };
  const context = { window, location: url, localStorage, history, URL, dataLayer: [] as unknown[] };
  runInNewContext(gaConfigScript(ID), context);
  return { off: window[`ga-disable-${ID}`] === true, marked: store.get(INTERNAL_TRAFFIC_KEY) === "1", address };
}

const site = "https://mayfly.example/pricing";
const mark = { [INTERNAL_TRAFFIC_KEY]: "1" };
assert.deepEqual(open(site), { off: false, marked: false, address: site }, "visitors are counted");
assert.deepEqual(open(`${site}?a=1&internal=1#x`), { off: true, marked: true, address: `${site}?a=1#x` }, "?internal=1 marks the browser");
assert.deepEqual(open(site, mark), { off: true, marked: true, address: site }, "the mark lasts");
assert.deepEqual(open(`${site}?internal=0`, mark), { off: false, marked: false, address: site }, "?internal=0 clears it");
assert.equal(open(`${site}?internal=yes`).off, false, "other values do nothing");
assert.equal(open("http://localhost:3000/").off, true, "localhost is never counted");
assert.equal(open(site, {}, true).off, false, "blocked storage still counts visitors");
console.log("internal traffic: ok");
