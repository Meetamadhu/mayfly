import Link from "next/link";
import { headers } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { getPreview } from "@/lib/lifecycle";
import { maySeePreview } from "@/lib/preview-share";
import { removedBecause } from "@/lib/timeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ owner: string; name: string; pr: string }> };

export default async function PreviewPage({ params }: RouteContext) {
  const { owner, name, pr } = await params;
  const prNumber = Number(pr);
  const repository = `${decodeURIComponent(owner)}/${decodeURIComponent(name)}`.toLowerCase();
  const preview = Number.isInteger(prNumber) ? await getPreview(repository, prNumber) : { environment: null, deployment: null };
  // Its branch, commit and state are only for people who may open the preview. To anyone else, a preview that is gone
  // looks the same as one that never existed.
  const allowed = preview.environment ? await maySeePreview(Object.fromEntries(await headers()), preview.environment) : false;
  const isPrivate = Boolean(preview.environment) && !allowed && preview.environment?.status !== "destroyed" && preview.environment?.status !== "failed";
  const environment = allowed ? preview.environment : null;
  const deployment = preview.deployment;
  const running = Boolean(deployment) && environment?.status !== "destroyed" && environment?.status !== "failed";

  return (
    <AppShell active="dashboard">
    <main className="preview panel">
      <p className="eyebrow">Pull request preview</p>
      <h1>
        {repository}#{Number.isInteger(prNumber) ? prNumber : pr}
      </h1>
      {isPrivate ? (
        <p>
          This preview is private. <a href="/signin">Sign in</a> with an account on this team, or ask the team for the
          preview&apos;s share link.
        </p>
      ) : running && environment ? (
        <>
          <p className="meta">
            <span className="status" data-status={environment.status}>{environment.status}</span>
            <span className="chip">{deployment?.branch}</span>
            <span className="chip mono">{deployment?.sha.slice(0, 12)}</span>
          </p>
          <p>
            This preview is up. It stays while the pull request is open, falls asleep when nobody&apos;s looking, and
            is cleaned up when the pull request is merged or closed.
          </p>
          {deployment?.url ? (
            <p>
              <a className="open-link" href={deployment.url} target="_blank" rel="noreferrer">
                Open preview
              </a>
            </p>
          ) : null}
        </>
      ) : environment ? (
        <p>This preview has been removed{environment.destroyReason ? ` because ${removedBecause(environment.destroyReason)}` : ""}.</p>
      ) : (
        <p>
          There&apos;s no preview for this pull request right now. One appears automatically when the pull request is
          opened or gets a new commit.
        </p>
      )}
      <p>
        <Link href="/board">Back to Previews</Link>
      </p>
    </main>
    </AppShell>
  );
}
