import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import { apiNotFound, contentSecurityPolicy, freshPages, NONCE_HEADER, siteHeaders } from "../server/middleware/site-headers";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

function fakeRes() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    body: "",
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
    set(name: string, value: unknown) {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    end(body?: string) {
      res.body = body ?? "";
      return res;
    },
    type() {
      return res;
    },
    json(body: unknown) {
      res.body = JSON.stringify(body);
      return res;
    },
    send(body: unknown) {
      res.body = typeof body === "string" ? body : JSON.stringify(body);
      return res;
    },
  };
  return { res: res as unknown as Response & { body: string }, headers };
}

function fakeReq(path: string, extra: Partial<Request> = {}) {
  return { path, headers: {}, secure: false, ...extra } as unknown as Request;
}

function run(mw: (req: Request, res: Response, next: NextFunction) => void, req: Request) {
  const { res, headers } = fakeRes();
  let nextCalled = false;
  mw(req, res, () => {
    nextCalled = true;
  });
  return { res, headers, nextCalled };
}

check("Mayfly's own pages get the browser protections", () => {
  const { headers, nextCalled } = run(siteHeaders, fakeReq("/admin"));
  assert.equal(nextCalled, true);
  assert.equal(headers["x-frame-options"], "SAMEORIGIN");
  assert.match(headers["content-security-policy"], /frame-ancestors 'self'/);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.match(headers["permissions-policy"], /camera=\(\)/);
});

check("in production only scripts with this response's nonce run", () => {
  const policy = contentSecurityPolicy("abc123", true);
  assert.match(policy, /script-src 'self' 'nonce-abc123' 'strict-dynamic'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
  assert.match(policy, /frame-ancestors 'self'/);
  assert.equal(contentSecurityPolicy("abc123", false), "frame-ancestors 'self'");
});

check("each page gets a fresh nonce, passed to Next.js on the request, never taken from the visitor", () => {
  const visitor = { "content-security-policy": "script-src 'nonce-evil'", [NONCE_HEADER]: "evil" };
  const first = fakeReq("/board", { headers: { ...visitor } } as Partial<Request>);
  const a = run(siteHeaders, first);
  const nonce = String(first.headers[NONCE_HEADER]);
  assert.notEqual(nonce, "evil");
  assert.ok(nonce.length >= 16);
  assert.equal(first.headers["content-security-policy"], a.headers["content-security-policy"]);
  const second = fakeReq("/board", { headers: {} } as Partial<Request>);
  run(siteHeaders, second);
  assert.notEqual(String(second.headers[NONCE_HEADER]), nonce);
  const preview = fakeReq("/p/acme/web/1/", { headers: { ...visitor } } as Partial<Request>);
  const p = run(siteHeaders, preview);
  assert.equal(p.headers["content-security-policy"], undefined);
  assert.equal(preview.headers[NONCE_HEADER], undefined);
  assert.equal(preview.headers["content-security-policy"], undefined);
});

check("HSTS is sent only over HTTPS, including behind a proxy", () => {
  assert.equal(run(siteHeaders, fakeReq("/")).headers["strict-transport-security"], undefined);
  assert.equal(run(siteHeaders, fakeReq("/", { secure: true } as Partial<Request>)).headers["strict-transport-security"], "max-age=31536000");
  const proxied = fakeReq("/", { headers: { "x-forwarded-proto": "https" } } as Partial<Request>);
  assert.equal(run(siteHeaders, proxied).headers["strict-transport-security"], "max-age=31536000");
});

check("preview apps under /p/ are left alone, so they can still be framed by the viewer", () => {
  for (const path of ["/p", "/p/acme/web/1", "/p/acme/web/1/assets/app.js"]) {
    const { headers, nextCalled } = run(siteHeaders, fakeReq(path));
    assert.equal(nextCalled, true);
    assert.deepEqual(headers, {}, path);
  }
  // A page whose name only starts with "p" is still Mayfly's.
  assert.equal(run(siteHeaders, fakeReq("/pricing")).headers["x-frame-options"], "SAMEORIGIN");
});

check("an unknown API address answers with JSON and 404", () => {
  const { res } = fakeRes();
  apiNotFound(fakeReq("/api/nope"), res);
  assert.equal(res.statusCode, 404);
  assert.match(res.body, /"code":"not_found"/);
});

check("pages are not cached for a year, but Next's hashed files still are", () => {
  const page = run(freshPages, fakeReq("/"));
  page.res.setHeader("Cache-Control", "s-maxage=31536000");
  assert.equal(page.headers["cache-control"], "public, max-age=0, must-revalidate");
  page.res.setHeader("Cache-Control", "private, no-cache, no-store, max-age=0, must-revalidate");
  assert.equal(page.headers["cache-control"], "private, no-cache, no-store, max-age=0, must-revalidate");
  const asset = run(freshPages, fakeReq("/_next/static/chunks/app.js"));
  asset.res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  assert.equal(asset.headers["cache-control"], "public, max-age=31536000, immutable");
});

console.log(`\n${passed} checks passed.`);
