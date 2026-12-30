/** Where an admin lands after signing in. Run: npx tsx scripts/test-admin-next.ts */
import assert from "node:assert/strict";
import { afterAdminSignIn } from "../src/lib/admin-next";

// Nothing asked for, the home page or the plain board: the dashboard.
for (const next of [null, "", "/", "/board"]) assert.equal(afterAdminSignIn(next), "/admin", String(next));
// Sent to sign in from a page: back to it.
for (const next of ["/admin?tab=people", "/admin/website", "/messages", "/board?search=1", "/review/a/b/1"]) assert.equal(afterAdminSignIn(next), next);
// Came for the client form, then chose Admin: only an admin page counts.
for (const next of ["/pricing", "/billing", "/administrator"]) assert.equal(afterAdminSignIn(next, false), "/admin", next);
assert.equal(afterAdminSignIn("/admin/website", false), "/admin/website");
// Never another site, the API or the sign-in page again.
for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/api/x", "/signin?tab=admin", "/admin/login", `/${"a".repeat(300)}`])
  assert.equal(afterAdminSignIn(next), "/admin", next);
console.log("ok  admin sign-in opens the dashboard");
