/**
 * The welcome checklist for a new client (the account owner): the few things that take a fresh account to
 * "my pull requests get previews, and I know what they cost". Each step ticks itself off from what the server
 * already knows about the account; nothing here is ticked by hand.
 *
 * It is separate from the admin's setup guide (setup-guide.ts), which is about installing Mayfly itself, and from
 * the intro slides (app-onboarding.tsx), which explain what Mayfly does.
 */

export type WelcomeStepId = "repository" | "preview" | "plan" | "alerts" | "team";

export interface WelcomeStep {
  id: WelcomeStepId;
  title: string;
  /** What is true now (when done) or what to do (when not). */
  detail: string;
  /** Where to do it. */
  href: string;
  /** The link's words, e.g. "Add a repository". */
  action: string;
  done: boolean;
  /** Nice to have: it doesn't keep the checklist open. */
  optional?: boolean;
}

export interface WelcomeFacts {
  /** Repositories connected to the account (lower-case owner/name). */
  repositories: string[];
  /** Repositories the client asked for that wait for the admin. */
  requested: string[];
  /** The account has had at least one preview (now or before). */
  hadPreview: boolean;
  /** The client picked a plan themselves (a new account's Sandbox doesn't count). */
  planChosen: boolean;
  /** Rupees of credit ever added. */
  credited: number;
  /** A Discord or Slack alert link is saved. */
  chatAlerts: boolean;
  /** People on the team, not counting the owner. */
  teamMembers: number;
  /** Invites that haven't been used yet. */
  pendingInvites: number;
}

function names(list: string[]) {
  const shown = list.slice(0, 2).join(", ");
  return list.length > 2 ? `${shown} and ${list.length - 2} more` : shown;
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

export function buildWelcomeSteps(facts: WelcomeFacts): WelcomeStep[] {
  const repoDone = facts.repositories.length > 0;
  const paid = facts.credited > 0;
  return [
    {
      id: "repository",
      title: "Connect a repository",
      detail: repoDone
        ? `Connected: ${names(facts.repositories)}.`
        : facts.requested.length > 0
          ? `Asked for ${names(facts.requested)}. It's connected once the Mayfly team approves it.`
          : "Ask for the GitHub repository you want previews for. The Mayfly team connects it to your account.",
      href: "/repositories",
      action: repoDone ? "See repositories" : facts.requested.length > 0 ? "See your request" : "Add a repository",
      done: repoDone,
    },
    {
      id: "preview",
      title: "Open your first preview",
      detail: facts.hadPreview
        ? "Your first preview is up. Every new pull request gets one too."
        : repoDone
          ? "Open a pull request on your repository. Mayfly builds it and posts the preview link on the pull request."
          : "Once a repository is connected, open a pull request on it and Mayfly builds a preview.",
      href: facts.hadPreview ? "/board" : "/docs/quickstart",
      action: facts.hadPreview ? "See previews" : "How it works",
      done: facts.hadPreview,
    },
    {
      id: "plan",
      title: "Choose a plan or add credit",
      detail: paid
        ? "Credit is added. Pay as you go takes awake hours from it."
        : facts.planChosen
          ? "Plan chosen. Add credit when you want more than the free hours."
          : "Stay on the free Sandbox, or add credit to pay only for the hours previews are awake.",
      href: paid || facts.planChosen ? "/billing" : "/pricing",
      action: paid || facts.planChosen ? "See billing" : "See plans",
      done: paid || facts.planChosen,
    },
    {
      id: "alerts",
      title: "Get alerts in Discord or Slack",
      detail: facts.chatAlerts
        ? "Chat alerts are on."
        : "Hear about low credit and failed builds where your team already talks.",
      href: "/billing#chat-alerts",
      action: facts.chatAlerts ? "Change alerts" : "Set up alerts",
      done: facts.chatAlerts,
      optional: true,
    },
    {
      id: "team",
      title: "Invite your team",
      detail:
        facts.teamMembers > 0
          ? `${plural(facts.teamMembers, "person", "people")} on your team.`
          : facts.pendingInvites > 0
            ? `${plural(facts.pendingInvites, "invite")} sent. It's ticked once someone joins.`
            : "Colleagues you invite see your previews without needing their own plan.",
      href: "/team",
      action: facts.teamMembers > 0 ? "See team" : "Invite someone",
      done: facts.teamMembers > 0,
      optional: true,
    },
  ];
}

/** Every step that matters is done, so the checklist goes away by itself. */
export function welcomeComplete(steps: WelcomeStep[]) {
  return steps.every((step) => step.done || step.optional);
}

/** The first step not done yet, required ones first. */
export function nextWelcomeStep(steps: WelcomeStep[]) {
  return steps.find((step) => !step.done && !step.optional) ?? steps.find((step) => !step.done) ?? null;
}
