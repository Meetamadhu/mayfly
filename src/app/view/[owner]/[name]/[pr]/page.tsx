import type { Metadata } from "next";
import { headers } from "next/headers";
import { PreviewViewer } from "@/components/preview-viewer";
import { getPreview } from "@/lib/lifecycle";
import { removedBecause } from "@/lib/timeline";
import { withOpenPath } from "@/lib/app-source";
import { repoOpenPath } from "@/lib/preview-settings";
import { getConfig } from "@/lib/config";
import { demoRepositoryFor } from "@/lib/public-view";
import { maySeePreview } from "@/lib/preview-share";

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
 * goes through the same proxy, so the team password and everything else still apply to the app itself. The title,
 * branch, status and why a preview went away are only for people who may open the preview (its team, the admin, a
 * share link); anyone else sees the repository and number from the address, and the frame says it is private.
 */
export default async function ViewPreview({ params, searchParams }: RouteContext) {
  const { owner, name, pr } = await params;
  const { from } = await searchParams;
  const repository = `${decodeURIComponent(owner)}/${decodeURIComponent(name)}`.toLowerCase();
  const prNumber = /^\d{1,9}$/.test(pr) ? Number(pr) : null;
  // /view/owner/mayfly/<pr> is the demo preview under its public name; the page keeps showing that name.
  const lookup = prNumber === null ? repository : demoRepositoryFor(repository, prNumber, getConfig().demo);
  const { environment: found } = prNumber === null ? { environment: null } : await getPreview(lookup, prNumber);
  const allowed = found ? await maySeePreview(Object.fromEntries(await headers()), found) : false;
  const foundLive = Boolean(found) && found?.status !== "destroyed" && found?.status !== "failed";
  // A preview that is gone looks the same to a stranger as one that never existed.
  const environment = allowed || foundLive ? found : null;
  // An API's home page is often a 404: the repository's settings can open its docs page instead.
  const openPath = await repoOpenPath(lookup).catch(() => undefined);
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
      title={allowed ? environment?.title?.trim() || null : null}
      branch={allowed ? (environment?.branch ?? null) : null}
      status={live && allowed ? (environment?.status ?? null) : null}
      framePath={withOpenPath(
        `/p/${encodeURIComponent(decodeURIComponent(owner))}/${encodeURIComponent(decodeURIComponent(name))}/${prNumber ?? 0}/`,
        openPath,
      )}
      fromAdmin={(Array.isArray(from) ? from[0] : from) === "admin"}
      gone={live ? null : gone}
      envId={allowed ? (environment?.id ?? null) : null}
      failed={environment?.status === "failed"}
    />
  );
}
