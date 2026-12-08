/** Signing out when every Mayfly tab was closed: the rule in src/lib/tab-session.ts. */
import { SIGNIN_GRACE_MS, TAB_GAP_MS, wasClosed } from "../src/lib/tab-session";

let passed = 0;
function check(cond: boolean, message: string) {
  if (!cond) throw new Error(`FAIL: ${message}`);
  passed += 1;
  console.log(`ok  ${message}`);
}

const now = 1_800_000_000_000;
check(!wasClosed(now, true, [], 0), "a reload or a new page in the same tab keeps the sign-in");
check(!wasClosed(now, false, [now - 5_000], 0), "a new tab while another Mayfly tab is open keeps it");
check(!wasClosed(now, false, [now - TAB_GAP_MS + 1_000], 0), "a slowed background tab still counts as open");
check(wasClosed(now, false, [], 0), "a new tab with no other Mayfly tab open: every tab was closed");
check(wasClosed(now, false, [now - TAB_GAP_MS - 1_000], 0), "a tab that stopped writing long ago doesn't count");
check(!wasClosed(now, false, [], now - 60_000), "just signed in (sign-in page a minute ago): keep");
check(!wasClosed(now, false, [], now - SIGNIN_GRACE_MS + 1_000), "the GitHub round trip can take a while");
check(wasClosed(now, false, [], now - SIGNIN_GRACE_MS - 1_000), "an old sign-in note doesn't keep a reopened tab");
check(!wasClosed(now, false, [], 0, false), "blocked storage never signs anyone out");
console.log(`\n${passed} passed`);
