import type { Metadata } from "next";
import { PreviewViewer } from "@/components/preview-viewer";
import { getPreview } from "@/lib/lifecycle";
import { removedBecause } from "@/lib/timeline";
import { withOpenPath } from "@/lib/app-source";
import { repoOpenPath } from "@/lib/preview-settings";

export const metadata: Metadata = {
  title: "Preview · Mayfly",
  description: "A pull request preview, shown inside Mayfly.",
  robots: { index: false, follow: false },
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ owner: string; name: string; pr: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
};

/**
 * A preview inside Mayfly: Mayfly's bar on top, the app in a frame below. Open to anyone, like /p/...: the frame
 * goes through the same proxy, so the team password and everything else still apply to the app itself. This page
 * only shows what the board already shows (repository, number, title, branch, status).
 */
export default async function ViewPreview({ params, searchParams }: RouteContext) {
  const { owner, name, pr } = await params;
  const { from } = await searchParams;
  const repository = `${decodeURIComponent(owner)}/${decodeURIComponent(name)}`.toLowerCase();
  const prNumber = /^\d{1,9}$/.test(pr) ? Number(pr) : null;
  const { environment } = prNumber === null ? { environment: null } : await getPreview(repository, prNumber);
  // An API's home page is often a 404: the repository's settings can open its docs page instead.
  const openPath = await repoOpenPath(repository).catch(() => undefined);
  const live = Boolean(environment) && environment?.status !== "destroyed" && environment?.status !== "failed";
  const gone = !environment
    ? "There's no preview for this pull request right now. One appears when the pull request is opened or gets a new commit."
    : environment.status === "failed"
      ? "This preview couldn't be built. The pull request's checks on GitHub have the details."
      : environment.status === "destroyed"
        ? `This preview has been removed${environment.destroyReason ? ` because ${removedBecause(environment.destroyReason)}` : ""}.`
        : null;

  return (
    <PreviewViewer
      repository={repository}
      prNumber={prNumber ?? 0}
      title={environment?.title?.trim() || null}
      branch={environment?.branch ?? null}
      status={live ? (environment?.status ?? null) : null}
      framePath={withOpenPath(
        `/p/${encodeURIComponent(decodeURIComponent(owner))}/${encodeURIComponent(decodeURIComponent(name))}/${prNumber ?? 0}/`,
        openPath,
      )}
      fromAdmin={(Array.isArray(from) ? from[0] : from) === "admin"}
      gone={live ? null : gone}
      envId={environment?.id ?? null}
      failed={environment?.status === "failed"}
    />
  );
}
