/**
 * "Open preview" links go to Mayfly's viewer page (/view/...), which shows the preview in a frame under Mayfly's bar.
 * Run: npx tsx scripts/test-preview-viewer.ts
 */
import assert from "node:assert/strict";
import { previewHref, viewerPath } from "../src/components/board-parts";

let passed = 0;
function check(name: string, run: () => void) {
  run();
  passed += 1;
  console.log(`ok - ${name}`);
}

check("a /p/ link opens in the viewer", () => {
  assert.equal(previewHref("https://mayfly.example/p/acme/web/42"), "/view/acme/web/42");
  assert.equal(previewHref("/p/acme/web/42/"), "/view/acme/web/42");
});

check("from the Admin page, the viewer's Back goes to Admin", () => {
  assert.equal(previewHref("https://mayfly.example/p/acme/web/42", { from: "admin" }), "/view/acme/web/42?from=admin");
});

check("owner and name keep their encoding", () => {
  assert.equal(viewerPath("https://mayfly.example/p/acme.co/my-app_2/7"), "/view/acme.co/my-app_2/7");
});

check("links that aren't Mayfly previews open directly", () => {
  assert.equal(viewerPath("https://mayfly.example/preview/acme/web/42"), null);
  assert.equal(previewHref("http://localhost:3000/preview/acme/web/42"), "/preview/acme/web/42");
  assert.equal(viewerPath("https://mayfly.example/p/acme/web/42/products"), null, "a page inside the app isn't a preview link");
  assert.equal(viewerPath("https://mayfly.example/p/acme/web/x"), null);
  assert.equal(previewHref(null), undefined);
});

console.log(`\n${passed} checks passed.`);
