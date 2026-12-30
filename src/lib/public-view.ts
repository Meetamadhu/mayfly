import type { DeploymentRecord, Environment, Overview } from "./types";

/**
 * What /api/environments shows to visitors who aren't signed in as admin. The board, Activity and Cost pages
 * only need lifecycle data, so the PR comment text, reviewers' feedback, GitHub ids, PR labels, full build errors and local process
 * details (ports, pids, images) are left out. Signed-in admins get everything, and a client also gets the comments
 * on their own previews (added in /api/environments).
 */
export function publicEnvironment(env: Environment): Environment {
  // Check results and screenshots stay with the admins (they can name a production site).
  const { githubCommentId: _comment, labels: _labels, feedback: _feedback, checks: _checks, visual: _visual, nextPush: _nextPush, ...rest } = env;
  const firstLine = env.error?.split(/\r?\n/, 1)[0]?.trim() ?? "";
  return {
    ...rest,
    comments: [],
    // Reviewers' names stay with the admins.
    ...(env.events ? { events: env.events.map((event) => (event.type === "feedback" || event.type === "checks" ? { at: event.at, type: event.type } : event)) } : {}),
    error: env.error ? (firstLine.length > 200 ? `${firstLine.slice(0, 199)}…` : firstLine || "Failed.") : null,
  };
}

function publicDeployment(record: DeploymentRecord): DeploymentRecord {
  const { pid: _pid, port: _port, image: _image, sandbox: _sandbox, ...rest } = record;
  return rest;
}

export function publicOverview(overview: Overview): Overview {
  return {
    ...overview,
    environments: overview.environments.map(publicEnvironment),
    deployments: overview.deployments.map(publicDeployment),
  };
}

/**
 * The name everyone but admins sees for the built-in demo preview (DEMO_PREVIEW), so the GitHub account it really
 * lives in stays private. /p/owner/mayfly/<pr> opens it (see proxyPreview).
 */
export const DEMO_PUBLIC_REPOSITORY = "owner/mayfly";

/** The real demo repository when `repository` and `pr` are its public name, otherwise `repository` unchanged. */
export function demoRepositoryFor(repository: string, pr: number, demo: Demo) {
  return demo && repository.toLowerCase() === DEMO_PUBLIC_REPOSITORY && pr === demo.prNumber ? demo.repository : repository;
}

/** The name a preview shows on its own pages: the public name for the demo, otherwise `repository` unchanged. */
export function shownRepositoryFor(repository: string, pr: number, demo: Demo) {
  return demo && repository.toLowerCase() === demo.repository && pr === demo.prNumber ? DEMO_PUBLIC_REPOSITORY : repository;
}

function renamed<T>(item: T, from: string): T {
  const pattern = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  return JSON.parse(JSON.stringify(item).replace(pattern, DEMO_PUBLIC_REPOSITORY)) as T;
}

type Demo = { repository: string; prNumber: number } | null;

function isDemoOf(demo: Demo, item: { repository: string; prNumber: number }) {
  return Boolean(demo) && item.repository.toLowerCase() === demo!.repository && item.prNumber === demo!.prNumber;
}

/** The demo preview as owner/mayfly (repository and links), without its PR author. Other previews are unchanged. */
export function withPublicDemoEnvironment(env: Environment, demo: Demo): Environment {
  return demo && isDemoOf(demo, env) ? { ...renamed(env, demo.repository), author: undefined } : env;
}

/** Shows the demo preview as owner/mayfly: its repository, links and the board's demo marker. */
export function withPublicDemoName(overview: Overview, demo: Demo): Overview {
  if (!demo) return overview;
  return {
    ...overview,
    config: { ...overview.config, demo: `${DEMO_PUBLIC_REPOSITORY}#${demo.prNumber}` },
    environments: overview.environments.map((env) => withPublicDemoEnvironment(env, demo)),
    deployments: overview.deployments.map((record) => (isDemoOf(demo, record) ? renamed(record, demo.repository) : record)),
  };
}
