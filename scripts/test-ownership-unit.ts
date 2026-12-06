/**
 * Which account owns which repository, and what a signed-in user sees. No server needed.
 * Run with: npx tsx scripts/test-ownership-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const o = await import("../src/lib/ownership");
  const a = await import("../src/lib/accounts");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };

  const asha = a.upsertGithubUser([], { id: 42, login: "asha" }).user;
  const users = [asha];

  check("saved owners are checked on load", () => {
    assert.deepEqual(o.asRepoOwners({ "Acme/Web": "user-1", "bad repo": "u", "acme/api": "gh:7", "acme/x": "gh:abc", "acme/y": 5 }), {
      "acme/web": "user-1",
      "acme/api": "gh:7",
    });
    assert.equal(o.asRepoOwners([]), undefined);
  });

  check("installing the app gives its repositories to the person who installed it", () => {
    const owners = o.applyInstallation({}, users, "installation", {
      action: "created",
      sender: { id: 42 },
      repositories: [{ full_name: "Acme/Web" }, { full_name: "acme/api" }],
    });
    assert.deepEqual(owners, { "acme/web": asha.id, "acme/api": asha.id });
  });

  check("someone without an account yet gets them when they first sign in with GitHub", () => {
    const owners = o.applyInstallation({}, users, "installation_repositories", { action: "added", sender: { id: 99 }, repositories_added: [{ full_name: "ravi/app" }] });
    assert.deepEqual(owners, { "ravi/app": "gh:99" });
    const ravi = a.upsertGithubUser(users, { id: 99, login: "ravi" }).user;
    const claimed = o.claimPending(owners, ravi);
    assert.equal(claimed.claimed, 1);
    assert.deepEqual(claimed.owners, { "ravi/app": ravi.id });
  });

  check("a repository another account already has is not taken over", () => {
    const owners = o.applyInstallation({ "acme/web": "someone-else" }, users, "installation_repositories", {
      sender: { id: 42 },
      repositories_added: [{ full_name: "acme/web" }],
    });
    assert.equal(owners["acme/web"], "someone-else");
  });

  check("removing repositories or the app frees them", () => {
    const start = { "acme/web": asha.id, "acme/api": asha.id };
    assert.deepEqual(o.applyInstallation(start, users, "installation_repositories", { repositories_removed: [{ full_name: "acme/web" }] }), { "acme/api": asha.id });
    assert.deepEqual(o.applyInstallation(start, users, "installation", { action: "deleted", repositories: [{ full_name: "acme/web" }, { full_name: "acme/api" }] }), {});
  });

  check("a user's repositories", () => {
    assert.deepEqual([...o.reposOf({ "acme/web": "u1", "acme/api": "u2", "x/y": "u1" }, "u1")].sort(), ["acme/web", "x/y"]);
  });

  check("a user's overview has only their previews, totals and usage", () => {
    const env = (id: string, repository: string, status: string, sleep: string) => ({ id, repository, status, sleep }) as never;
    const overview = {
      environments: [env("1", "Acme/Web", "ready", "awake"), env("2", "other/app", "ready", "asleep"), env("3", "acme/web", "destroyed", "unknown")],
      deployments: [{ repository: "acme/web" }, { repository: "other/app" }],
      summary: { live: 2, destroyed: 1, failed: 0, awake: 1, waking: 0, asleep: 1 },
      usage: {
        month: "2026-12",
        awakeSeconds: 7200,
        asleepSeconds: 7200,
        lastSampleAt: "2026-12-06T00:00:00Z",
        days: {
          "2026-12-05": {
            awakeSeconds: 7200,
            asleepSeconds: 7200,
            repos: { "acme/web": { awakeSeconds: 3600, asleepSeconds: 1800 }, "other/app": { awakeSeconds: 3600, asleepSeconds: 5400 } },
          },
        },
      },
      costPerHour: 3,
      savedEstimate: 6,
      currency: "₹",
      config: {},
    } as never;
    const mine = o.overviewFor(overview, new Set(["acme/web"]));
    assert.deepEqual(mine.environments.map((e) => e.id), ["1", "3"]);
    assert.equal(mine.deployments.length, 1);
    assert.deepEqual(mine.summary, { live: 1, destroyed: 1, failed: 0, awake: 1, waking: 0, asleep: 0 });
    assert.equal(mine.usage.awakeSeconds, 3600);
    assert.equal(mine.usage.asleepSeconds, 1800);
    assert.equal(mine.savedEstimate, 1.5);
    const none = o.overviewFor(overview, new Set());
    assert.equal(none.environments.length, 0);
    assert.equal(none.usage.awakeSeconds, 0);
  });

  console.log(`\n${passed} passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
