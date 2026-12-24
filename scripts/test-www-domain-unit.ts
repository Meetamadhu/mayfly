/** www.<Mayfly's address>: when a certificate may be requested for it. Run: tsx scripts/test-www-domain-unit.ts */
import assert from "node:assert/strict";
import { wwwPointsHere } from "../src/lib/custom-domains";

const HOME = "mayfly.example";
const dns = (records: Record<string, string[]>) => async (name: string) => {
  if (!records[name]) throw new Error("ENOTFOUND");
  return records[name];
};
const ready = dns({ [HOME]: ["192.0.2.10"], [`www.${HOME}`]: ["192.0.2.10"] });

async function main() {
  assert.equal(await wwwPointsHere(`www.${HOME}`, HOME, ready), true, "yes once www points at this server");
  assert.equal(await wwwPointsHere(`WWW.${HOME}.`, HOME, ready), true, "case and a trailing dot don't matter");
  assert.equal(await wwwPointsHere(`www.${HOME}`, HOME, dns({ [HOME]: ["192.0.2.10"] })), false, "no before the www record exists");
  assert.equal(
    await wwwPointsHere(`www.${HOME}`, HOME, dns({ [HOME]: ["192.0.2.10"], [`www.${HOME}`]: ["198.51.100.7"] })),
    false,
    "no while www points somewhere else",
  );
  for (const name of [HOME, `app.${HOME}`, `www.app.${HOME}`, "www.evil.example", "", undefined, [`www.${HOME}`]]) {
    assert.equal(await wwwPointsHere(name, HOME, ready), false, `no for ${JSON.stringify(name)}`);
  }
  assert.equal(await wwwPointsHere("www.", "", ready), false, "no when Mayfly's own address isn't set");
  console.log("ok - www certificate check");
}

void main();
