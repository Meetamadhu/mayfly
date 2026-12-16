/**
 * The welcome checklist's steps for a new client. Run with: npx tsx scripts/test-welcome-unit.ts
 */
import assert from "node:assert/strict";

async function main() {
  const { buildWelcomeSteps, nextWelcomeStep, welcomeComplete } = await import("../src/lib/welcome");
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  };
  const fresh = {
    repositories: [],
    requested: [],
    hadPreview: false,
    planChosen: false,
    credited: 0,
    chatAlerts: false,
    teamMembers: 0,
    pendingInvites: 0,
  };
  const byId = (steps: ReturnType<typeof buildWelcomeSteps>) => Object.fromEntries(steps.map((step) => [step.id, step]));

  check("a new account has five steps, none done, starting with the repository", () => {
    const steps = buildWelcomeSteps(fresh);
    assert.deepEqual(steps.map((step) => step.id), ["repository", "preview", "plan", "alerts", "team"]);
    assert.ok(steps.every((step) => !step.done));
    assert.equal(nextWelcomeStep(steps)?.id, "repository");
    assert.equal(welcomeComplete(steps), false);
    assert.equal(byId(steps).repository.href, "/repositories");
  });

  check("a request waiting for approval is named but not ticked", () => {
    const step = byId(buildWelcomeSteps({ ...fresh, requested: ["acme/web"] })).repository;
    assert.equal(step.done, false);
    assert.match(step.detail, /acme\/web/);
    assert.equal(step.action, "See your request");
  });

  check("steps tick themselves off from the account's facts", () => {
    const steps = byId(buildWelcomeSteps({ ...fresh, repositories: ["acme/web", "acme/api", "acme/docs"], hadPreview: true, credited: 500, chatAlerts: true, teamMembers: 2 }));
    assert.ok(Object.values(steps).every((step) => step.done));
    assert.match(steps.repository.detail, /acme\/web, acme\/api and 1 more/);
    assert.match(steps.team.detail, /2 people/);
  });

  check("choosing a plan counts, even without credit", () => {
    assert.equal(byId(buildWelcomeSteps({ ...fresh, planChosen: true })).plan.done, true);
    assert.equal(byId(buildWelcomeSteps(fresh)).plan.href, "/pricing");
  });

  check("an invite sent isn't a team yet", () => {
    const team = byId(buildWelcomeSteps({ ...fresh, pendingInvites: 1 })).team;
    assert.equal(team.done, false);
    assert.match(team.detail, /1 invite sent/);
  });

  check("alerts and team are optional: the checklist is complete without them", () => {
    const steps = buildWelcomeSteps({ ...fresh, repositories: ["acme/web"], hadPreview: true, planChosen: true });
    assert.equal(welcomeComplete(steps), true);
    assert.equal(nextWelcomeStep(steps)?.id, "alerts");
  });

  check("required steps come before optional ones in Next", () => {
    const steps = buildWelcomeSteps({ ...fresh, repositories: ["acme/web"], chatAlerts: true });
    assert.equal(nextWelcomeStep(steps)?.id, "preview");
  });

  console.log(`\n${passed} welcome checklist checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
