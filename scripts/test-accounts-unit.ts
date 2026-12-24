/**
 * User accounts without a server: sessions, one-time email links, and finding or adding users.
 * Run with: npx tsx scripts/test-accounts-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const a = await import("../src/lib/accounts");
  const admin = await import("../src/lib/admin");
  const env = { MAYFLY_SESSION_SECRET: "test-secret-test-secret-test-secret" };
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };

  check("emails are tidied and checked", () => {
    assert.equal(a.cleanEmail("  Asha@Example.COM "), "asha@example.com");
    assert.equal(a.cleanEmail("not-an-email"), null);
    assert.equal(a.cleanEmail("a@b"), null);
    assert.equal(a.cleanEmail(5), null);
  });

  check("only pages on this site are allowed after sign-in", () => {
    assert.equal(a.safeNext("/pricing"), "/pricing");
    assert.equal(a.safeNext("https://evil.example"), "/board");
    assert.equal(a.safeNext("//evil.example"), "/board");
    assert.equal(a.safeNext("/\\evil.example"), "/board");
    assert.equal(a.safeNext(undefined), "/board");
    assert.equal(a.safeNext("/signin?next=/x"), "/board", "never back to the sign-in page");
    assert.equal(a.safeNext("/admin/login"), "/board");
    assert.equal(a.safeNext("/signing-up"), "/signing-up");
  });

  check("a session cookie names its user until it expires", () => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    const value = a.issueUserSession("user-1", now, env);
    assert.ok(value);
    assert.equal(a.userIdFromSession(value!, now + 1000, env), "user-1");
    assert.equal(a.userIdFromSession(value!, now + (a.USER_SESSION_SECONDS + 1) * 1000, env), null);
  });

  check("sign-in cookies end when the browser closes; sign-out clears them", () => {
    const signedIn = a.userCookie("abc", a.USER_SESSION_SECONDS);
    assert.ok(!/Max-Age|Expires/i.test(signedIn), signedIn);
    assert.match(a.userCookie("", 0), /Max-Age=0/);
    assert.ok(!/Max-Age|Expires/i.test(admin.sessionCookie("abc", admin.SESSION_MAX_AGE)));
    assert.match(admin.sessionCookie("", 0), /Max-Age=0/);
  });

  check("a session lasts 30 minutes without use and renews with use", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    const value = a.issueUserSession("user-1", now, env)!;
    assert.equal(a.USER_SESSION_SECONDS, 30 * 60);
    assert.equal(a.renewUserSession(value, now + 30 * 1000, env), null, "fresh: no renewal");
    const renewed = a.renewUserSession(value, now + 10 * 60 * 1000, env);
    assert.ok(renewed && renewed !== value, "in use after 10 minutes: renewed");
    assert.equal(a.userIdFromSession(renewed!, now + 35 * 60 * 1000, env), "user-1", "renewed session outlives the first one");
    assert.equal(a.userIdFromSession(value, now + 31 * 60 * 1000, env), null, "unused for 31 minutes: signed out");
    assert.equal(a.renewUserSession(value, now + 31 * 60 * 1000, env), null, "an expired session isn't renewed");
  });

  check("the admin session lasts 30 minutes without use and renews with use", () => {
    const before = process.env.MAYFLY_ADMIN_TOKEN;
    process.env.MAYFLY_ADMIN_TOKEN = "admin-token-admin-token-admin-token";
    try {
      const now = Date.now();
      const value = admin.signIn("admin-token-admin-token-admin-token")!;
      const header = (v: string) => (name: string) => (name === "cookie" ? `${admin.ADMIN_COOKIE}=${v}` : null);
      assert.equal(admin.renewAdminSession(header(value), now + 30 * 1000), null);
      const renewed = admin.renewAdminSession(header(value), now + 10 * 60 * 1000);
      assert.ok(renewed && admin.sessionIsValid(renewed, "admin-token-admin-token-admin-token", now + 35 * 60 * 1000));
      assert.equal(admin.sessionIsValid(value, "admin-token-admin-token-admin-token", now + 31 * 60 * 1000), false);
      assert.equal(admin.renewAdminSession(header(value), now + 31 * 60 * 1000), null);
    } finally {
      if (before === undefined) delete process.env.MAYFLY_ADMIN_TOKEN;
      else process.env.MAYFLY_ADMIN_TOKEN = before;
    }
  });

  check("a changed or forged session is refused", () => {
    const now = Date.now();
    const value = a.issueUserSession("user-1", now, env)!;
    const [, expiry, mac] = value.split(".");
    assert.equal(a.userIdFromSession(`user-2.${expiry}.${mac}`, now, env), null);
    assert.equal(a.userIdFromSession(value, now, { MAYFLY_SESSION_SECRET: "another-secret" }), null);
    assert.equal(a.userIdFromSession("garbage", now, env), null);
  });

  check("without a secret, accounts are off", () => {
    assert.equal(a.accountsReady({}), false);
    assert.equal(a.issueUserSession("user-1", Date.now(), {}), null);
  });

  check("an email link works once and only before it expires", () => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    const { token, link } = a.newLoginLink("asha@example.com", "/pricing", now);
    assert.notEqual(link.hash, token);
    const taken = a.takeLoginLink([link], token, now + 60_000);
    assert.ok(taken);
    assert.equal(taken!.link.email, "asha@example.com");
    assert.equal(taken!.link.next, "/pricing");
    assert.equal(a.takeLoginLink(taken!.links, token, now + 60_000), null);
    assert.equal(a.takeLoginLink([link], token, now + (a.LOGIN_LINK_SECONDS + 1) * 1000), null);
    assert.equal(a.takeLoginLink([link], "wrong", now), null);
  });

  check("saved links keep only hashes and drop expired ones", () => {
    const now = Date.now();
    const fresh = a.newLoginLink("a@b.co", "/board", now).link;
    const old = a.newLoginLink("c@d.co", "/board", now - 20 * 60 * 1000).link;
    assert.deepEqual(a.asLoginLinks([fresh, old, { hash: "x" }], now), [fresh]);
  });

  check("email sign-in finds the same user again", () => {
    const first = a.upsertEmailUser([], "asha@example.com");
    assert.equal(first.created, true);
    assert.equal(first.user.name, "asha");
    const again = a.upsertEmailUser(first.users, "asha@example.com");
    assert.equal(again.created, false);
    assert.equal(again.user.id, first.user.id);
    assert.equal(again.users.length, 1);
  });

  check("Create account: the typed name is kept for a new account, never renames an existing one", () => {
    const link = a.newLoginLink("ravi@example.com", "/board", Date.now(), "  Ravi <b>Kumar</b>  ").link;
    assert.equal(link.name, "Ravi bKumar/b");
    assert.equal(a.asLoginLinks([link])?.[0]?.name, "Ravi bKumar/b", "the name survives a save and load");
    const made = a.upsertEmailUser([], "ravi@example.com", new Date().toISOString(), "Ravi Kumar");
    assert.equal(made.user.name, "Ravi Kumar");
    const later = a.upsertEmailUser(made.users, "ravi@example.com", new Date().toISOString(), "Someone Else");
    assert.equal(later.user.name, "Ravi Kumar");
    assert.equal(a.cleanName("   "), undefined);
  });

  check("GitHub sign-in links to the email account with the same verified email", () => {
    const byEmail = a.upsertEmailUser([], "asha@example.com");
    const gh = a.upsertGithubUser(byEmail.users, { id: 42, login: "asha", name: "Asha Rao", avatarUrl: "https://avatars.example/a.png", email: "asha@example.com" });
    assert.equal(gh.created, false);
    assert.equal(gh.user.id, byEmail.user.id);
    assert.equal(gh.user.githubLogin, "asha");
    const again = a.upsertGithubUser(gh.users, { id: 42, login: "asha-renamed", email: null });
    assert.equal(again.user.id, byEmail.user.id);
    assert.equal(again.user.githubLogin, "asha-renamed");
    assert.equal(again.users.length, 1);
  });

  check("a new GitHub user gets an account named after them", () => {
    const gh = a.upsertGithubUser([], { id: 7, login: "ravi", name: null, avatarUrl: "http://insecure/a.png" });
    assert.equal(gh.created, true);
    assert.equal(gh.user.name, "ravi");
    assert.equal(gh.user.avatarUrl, undefined);
  });

  check("saved users are checked on load", () => {
    const ok = a.upsertEmailUser([], "a@b.co").user;
    const users = a.asUsers([ok, { id: "x" }, { ...ok }, { id: "bad id", name: "N", email: "c@d.co", createdAt: ok.createdAt }]);
    assert.deepEqual(users, [ok]);
  });

  check("the GitHub round trip state is signed and tied to the browser", () => {
    const now = Date.now();
    const s = a.oauthState("/pricing", now, env)!;
    assert.deepEqual(a.readOauthState(s.state, s.nonce, now, env), { next: "/pricing" });
    assert.equal(a.readOauthState(s.state, "other-nonce-value", now, env), null);
    assert.equal(a.readOauthState(s.state, s.nonce, now + 11 * 60 * 1000, env), null);
    assert.equal(a.readOauthState(`${s.state}x`, s.nonce, now, env), null);
  });

  check("the browser only gets name, email, login and picture", () => {
    const user = a.upsertGithubUser([], { id: 9, login: "z", name: "Zed", email: "z@e.co", avatarUrl: "https://x/a.png" }).user;
    assert.deepEqual(Object.keys(a.publicUser(user)).sort(), ["avatarUrl", "email", "githubLogin", "name"]);
  });

  check("Google's ID token is only believed when it is for this Mayfly, this browser and now", () => {
    const now = Date.now();
    const good = { iss: "https://accounts.google.com", aud: "me", nonce: "n", exp: now / 1000 + 60, sub: "1001", email: "Asha@Gmail.com", email_verified: true, name: "Asha" };
    const read = (claims: object) => a.googleProfileFrom(`h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`, { clientId: "me", nonce: "n" }, now);
    assert.deepEqual(read(good), { id: "1001", email: "asha@gmail.com", emailOwned: true, name: "Asha", avatarUrl: null });
    for (const bad of [{ iss: "https://evil.example" }, { aud: "other-app" }, { nonce: "other" }, { exp: now / 1000 - 1 }, { email_verified: false }, { email_verified: "true" }, { email: "" }, { sub: "" }, { sub: "a b" }]) {
      assert.equal(read({ ...good, ...bad }), null, JSON.stringify(bad));
    }
    assert.equal(read({ ...good, email: "a@corp.example" })?.emailOwned, false);
    assert.equal(read({ ...good, email: "a@corp.example", hd: "corp.example" })?.emailOwned, true);
    assert.equal(read({ ...good, email: "a@notgmail.com" })?.emailOwned, false);
    assert.equal(a.googleProfileFrom("rubbish", { clientId: "me", nonce: "n" }), null);
    assert.equal(a.googleProfileFrom(undefined, { clientId: "me", nonce: "n" }), null);
  });

  check("Google sign-in joins an account only by an email Google answers for", () => {
    const google = (over = {}) => ({ id: "1001", email: "asha@gmail.com", emailOwned: true, name: "Asha", avatarUrl: "https://x/a.png", ...over });
    const first = a.upsertGoogleUser([], google())!;
    assert.equal(first.created, true);
    assert.equal(first.user.emailUnverified, undefined);
    assert.deepEqual(a.asUsers(first.users), first.users, "googleId is kept when saved users load");
    // The same Google account, after its email changed at Google: still the same person.
    const moved = a.upsertGoogleUser(first.users, google({ email: "new@gmail.com" }))!;
    assert.equal(moved.user.id, first.user.id);
    assert.equal(moved.users.length, 1);
    // Another Google account with an email that's taken by the first one is not let in to it.
    assert.equal(a.upsertGoogleUser(first.users, google({ id: "2002" })), null);
    // A GitHub account with the same email gets Google added.
    const gh = a.upsertGithubUser([], { id: 5, login: "asha", email: "asha@gmail.com" });
    const both = a.upsertGoogleUser(gh.users, google())!;
    assert.equal(both.user.id, gh.user.id);
    assert.equal(both.user.githubId, 5);
    // A password account on an address Google doesn't answer for stays as it is.
    const made = a.createPasswordUser([], { email: "ravi@corp.example", password: "long enough" });
    if (made.exists) throw new Error("exists");
    assert.equal(a.upsertGoogleUser(made.users, google({ email: "ravi@corp.example", emailOwned: false })), null);
    // With Google answering for it, an unproven Sign up password goes: whoever typed it may not own the email.
    const claimed = a.upsertGoogleUser(made.users, google({ email: "ravi@corp.example" }))!;
    assert.equal(claimed.user.id, made.user.id);
    assert.equal(claimed.user.passwordHash, undefined);
    assert.equal(claimed.user.emailUnverified, undefined);
  });

  check("passwords are stored as salted scrypt hashes and checked safely", () => {
    const stored = a.hashPassword("correct horse");
    assert.match(stored, /^scrypt\$/);
    assert.notEqual(stored, a.hashPassword("correct horse"));
    assert.equal(a.verifyPassword("correct horse", stored), true);
    assert.equal(a.verifyPassword("wrong horse", stored), false);
    assert.equal(a.verifyPassword("correct horse", undefined), false);
    assert.equal(a.passwordProblem("short") !== null, true);
    assert.equal(a.passwordProblem("long enough"), null);
    const made = a.createPasswordUser([], { email: "p@e.co", password: "long enough", name: "Pat" });
    assert.equal(made.exists, false);
    if (!made.exists) {
      assert.equal(a.asUsers(made.users)?.[0].passwordHash, made.user.passwordHash);
      assert.equal(a.createPasswordUser(made.users, { email: "p@e.co", password: "another one" }).exists, true);
      assert.equal("passwordHash" in a.publicUser(made.user), false);
      assert.equal(a.asUsers(made.users)?.[0].emailUnverified, true);
    }
  });

  check("a Sign up account goes to the email's owner once they prove it", () => {
    const env = { MAYFLY_SESSION_SECRET: "s".repeat(40) };
    const made = a.createPasswordUser([], { email: "victim@e.co", password: "attacker pass", name: "Not Victim" });
    assert.ok(!made.exists);
    if (made.exists) return;
    a.notePausedAccounts(made.users);
    const attacker = a.issueUserSession(made.user.id, Date.now(), env)!;
    assert.equal(a.userIdFromSession(attacker, Date.now(), env), made.user.id);
    // The owner signs in with GitHub (same verified email): same account, the typed password gone, old sign-ins ended.
    const gh = a.upsertGithubUser(made.users, { id: 7, login: "victim", email: "victim@e.co" });
    assert.equal(gh.user.id, made.user.id);
    assert.equal(gh.user.passwordHash, undefined);
    assert.equal(gh.user.emailUnverified, undefined);
    assert.equal(a.verifyPassword("attacker pass", gh.user.passwordHash), false);
    a.notePausedAccounts(gh.users);
    assert.equal(a.userIdFromSession(attacker, Date.now(), env), null);
    // An email link proves it too.
    const again = a.createPasswordUser([], { email: "v2@e.co", password: "attacker pass" });
    if (again.exists) return;
    const link = a.upsertEmailUser(again.users, "v2@e.co");
    assert.equal(link.user.id, again.user.id);
    assert.equal(link.user.passwordHash, undefined);
    assert.equal(link.user.emailUnverified, undefined);
    // A proven account keeps its password: GitHub with the same email joins it as before.
    const proven = { ...link.user, passwordHash: a.hashPassword("owner pass") };
    const joined = a.upsertGithubUser([proven], { id: 8, login: "v2", email: "v2@e.co" });
    assert.equal(a.verifyPassword("owner pass", joined.user.passwordHash), true);
  });

  const ts = await import("../src/lib/two-step");
  check("two-step set up on an unproven Sign up account goes when the email's owner proves it", () => {
    const made = a.createPasswordUser([], { email: "w@e.co", password: "squatter pass" });
    if (made.exists) throw new Error("exists");
    const squatted = { ...made.user, twoStep: { secret: ts.newSecret(), enabledAt: "2026-12-15T00:00:00.000Z", recovery: [] } };
    const byLink = a.upsertEmailUser([squatted], "w@e.co");
    assert.equal(byLink.user.twoStep, undefined);
    const byGithub = a.upsertGithubUser([squatted], { id: 9, login: "w", email: "w@e.co" });
    assert.equal(byGithub.user.twoStep, undefined);
    // A proven account keeps its two-step sign-in.
    const proven = { ...byLink.user, twoStep: squatted.twoStep };
    assert.deepEqual(a.upsertEmailUser([proven], "w@e.co").user.twoStep, squatted.twoStep);
  });

  check("recovery codes are random, one-time and kept only as hashes", () => {
    const codes = ts.newRecoveryCodes();
    assert.equal(codes.length, 10);
    assert.equal(new Set(codes).size, 10);
    for (const code of codes) assert.match(code, /^[0-9a-z]{5}-[0-9a-z]{5}$/);
    const hashes = codes.map(ts.hashRecoveryCode);
    assert.ok(hashes.every((hash) => /^[0-9a-f]{64}$/.test(hash) && !codes.some((code) => hash.includes(code.replace("-", "")))));
    assert.equal(ts.matchRecoveryCode(hashes, codes[3]), 3);
    assert.equal(ts.matchRecoveryCode(hashes, ` ${codes[3].toUpperCase().replace("-", " ")} `), 3);
    assert.equal(ts.matchRecoveryCode(hashes, "123456"), -1);
    assert.equal(ts.matchRecoveryCode(hashes, "zzzzz-zzzzz"), -1);
    assert.equal(ts.matchRecoveryCode([], codes[0]), -1);
    assert.equal(ts.matchRecoveryCode(hashes, 42), -1);
  });

  check("saved two-step settings are checked when read", () => {
    const users = a.asUsers([
      { id: "x1", name: "X", email: "x@e.co", createdAt: "2026-12-15T00:00:00.000Z", twoStep: { secret: "JBSWY3DPEHPK3PXP", enabledAt: "2026-12-15T00:00:00.000Z", recovery: ["nothex", "a".repeat(64)] } },
      { id: "x2", name: "Y", email: "y@e.co", createdAt: "2026-12-15T00:00:00.000Z", twoStep: { secret: "not base32!", enabledAt: "2026-12-15T00:00:00.000Z" } },
    ]);
    assert.deepEqual(users?.[0].twoStep?.recovery, ["a".repeat(64)]);
    assert.equal(users?.[1].twoStep, undefined);
  });

  check("a half-way two-step sign-in is never a sign-in, and ends with the account's sessions", () => {
    a.notePausedAccounts([]);
    const token = a.issueTwoStepToken("u-1", Date.now(), env);
    assert.ok(token);
    assert.equal(a.userIdFromTwoStepToken(token as string, Date.now(), env), "u-1");
    assert.equal(a.userIdFromSession(token as string, Date.now(), env), null);
    assert.equal(a.userIdFromTwoStepToken(a.issueUserSession("u-1", Date.now(), env) as string, Date.now(), env), null);
    assert.equal(a.userIdFromTwoStepToken(token as string, Date.now() + 11 * 60 * 1000, env), null);
    a.withNewSessionVersion({ id: "u-1", name: "U", createdAt: "2026-12-15T00:00:00.000Z" });
    assert.equal(a.userIdFromTwoStepToken(token as string, Date.now(), env), null);
    a.notePausedAccounts([]);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
