"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MayflyMark } from "@/components/admin-header";

/**
 * A preview inside Mayfly: Mayfly's bar (which pull request, its state, screen size, reload, full screen, back) and
 * the running app in a frame below it. The frame loads the usual /p/... link, so it goes through Mayfly's proxy like
 * any other visit: on a server with PREVIEW_OWN_PORTS=1 that link moves to the preview's own address.
 *
 * The app inside runs pull-request code, so the frame is sandboxed without allow-top-navigation: it can't replace
 * this page. allow-same-origin keeps the app's own origin, which its own fetch() calls and localStorage need; that is
 * safe because the app's origin is never Mayfly's (its own port, or an opaque origin from the proxy's sandbox header
 * under /p/...).
 */

type Props = {
  repository: string;
  prNumber: number;
  title: string | null;
  branch: string | null;
  status: string | null;
  framePath: string;
  fromAdmin: boolean;
  gone: string | null;
  /** The preview's id, for an admin's Rebuild. */
  envId: string | null;
  /** True when the last build failed (the page shows "gone" with a way to try again). */
  failed: boolean;
};

const SIZES = [
  { id: "desktop", label: "Desktop", width: null },
  { id: "tablet", label: "Tablet", width: 820 },
  { id: "phone", label: "Phone", width: 390 },
] as const;
type SizeId = (typeof SIZES)[number]["id"];

const STATUS_LABEL: Record<string, string> = {
  ready: "Live",
  updating: "Updating",
  provisioning: "Building",
  destroying: "Removing",
};

const SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

const REBUILD_POLL_MS = 4000;
const REBUILD_GIVE_UP_MS = 15 * 60 * 1000;

export function PreviewViewer({
  repository,
  prNumber,
  title,
  branch,
  status,
  framePath,
  fromAdmin,
  gone,
  envId,
  failed,
}: Props) {
  const [size, setSize] = useState<SizeId>("desktop");
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState(status);
  const [rebuilding, setRebuilding] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // After Rebuild: check the preview every few seconds, and show the new build once it's ready.
  useEffect(() => {
    if (!rebuilding) return;
    let stopped = false;
    const started = Date.now();
    const timer = window.setInterval(async () => {
      if (stopped) return;
      if (Date.now() - started > REBUILD_GIVE_UP_MS) {
        window.clearInterval(timer);
        setRebuilding(null);
        setNotice("The rebuild is taking longer than usual. Check its build log on the Admin page.");
        return;
      }
      try {
        const response = await fetch(`/api/environments/${encodeURIComponent(rebuilding)}`, { cache: "no-store" });
        const body = (await response.json()) as { environment?: { status?: string } };
        const next = body.environment?.status;
        if (!next || stopped) return;
        setLiveStatus(next);
        if (next === "ready") {
          window.clearInterval(timer);
          setRebuilding(null);
          setNotice(null);
          if (gone) window.location.reload();
          else {
            setLoaded(false);
            setReloads((n) => n + 1);
          }
        } else if (next === "failed" || next === "destroyed") {
          window.clearInterval(timer);
          setRebuilding(null);
          setNotice("The rebuild failed. Its build log is on the Admin page.");
        }
      } catch {
        // A missed check is retried on the next tick.
      }
    }, REBUILD_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [rebuilding, gone]);

  async function rebuild() {
    if (!envId || rebuilding) return;
    setNotice("Starting the rebuild…");
    try {
      const response = await fetch(`/api/environments/${encodeURIComponent(envId)}?action=rebuild`, {
        method: "POST",
        credentials: "include",
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        environment?: { id?: string; status?: string };
      };
      if (response.status === 401) throw new Error("Only admins can rebuild a preview. Sign in on the Admin page first.");
      if (!response.ok || body.ok === false) throw new Error(body.error || "The rebuild didn't start. Please try again.");
      setLiveStatus(body.environment?.status ?? "updating");
      setRebuilding(body.environment?.id ?? envId);
      setNotice("Rebuilding this commit. The preview reloads here when it's ready, usually in a few minutes.");
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : "The rebuild didn't start. Please try again.");
    }
  }

  const canRebuild = fromAdmin && Boolean(envId) && liveStatus !== "provisioning" && liveStatus !== "updating" && !rebuilding;

  // The theme goes along in the link so Mayfly's own pages inside the frame ("Waking up") match this one.
  useEffect(() => {
    const params = new URLSearchParams();
    const theme = document.documentElement.dataset.theme;
    if (theme === "dark" || theme === "light") params.set("mayfly_theme", theme);
    if (fromAdmin) params.set("mayfly_from", "admin");
    const query = params.toString();
    setSrc(`${framePath}${query ? `?${query}` : ""}`);
  }, [framePath, fromAdmin]);

  const back = fromAdmin ? { href: "/admin", label: "Back to admin" } : { href: "/board", label: "Back to board" };
  const width = SIZES.find((item) => item.id === size)?.width ?? null;
  const review = `/review/${encodeURIComponent(repository.split("/")[0])}/${encodeURIComponent(repository.split("/")[1] ?? "")}/${prNumber}`;

  return (
    <div className="vw">
      <header className="vw-top">
        <Link className="vw-home" href="/" title="Mayfly home">
          <MayflyMark className="vw-mark" />
          <span className="vw-home-label">Home</span>
        </Link>
        <div className="vw-heading">
          <strong>
            <span className="vw-owner">{repository.split("/")[0]}/</span>
            {repository.split("/")[1] ?? ""} #{prNumber}
          </strong>
          {title || branch ? <span>{title ?? branch}</span> : null}
        </div>
        {liveStatus && !gone ? (
          <span className="vw-state" data-status={liveStatus}>
            {STATUS_LABEL[liveStatus] ?? liveStatus}
          </span>
        ) : null}

        {!gone ? (
          <div className="vw-tools">
            <div className="vw-sizes" role="group" aria-label="Screen size">
              {SIZES.map((item) => (
                <button key={item.id} type="button" aria-pressed={size === item.id} onClick={() => setSize(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="vw-btn vw-icon"
              title="Reload the preview"
              aria-label="Reload the preview"
              onClick={() => {
                setLoaded(false);
                setReloads((n) => n + 1);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />
              </svg>
            </button>
            {canRebuild ? (
              <button type="button" className="vw-btn" onClick={() => void rebuild()} title="Build this commit again">
                Rebuild
              </button>
            ) : null}
            {fromAdmin ? (
              <Link className="vw-btn" href={review}>
                Comment
              </Link>
            ) : null}
            <a className="vw-btn" href={framePath} target="_blank" rel="noopener noreferrer">
              Full screen <span aria-hidden="true">↗</span>
              <span className="visually-hidden"> (opens in a new tab)</span>
            </a>
          </div>
        ) : null}
        <Link className="vw-btn vw-back" href={back.href}>
          {back.label}
        </Link>
      </header>

      {notice ? (
        <p className="vw-notice" role="status">
          {notice}
        </p>
      ) : null}

      <main className="vw-stage" data-size={size}>
        {gone ? (
          <div className="vw-gone">
            <h1>{failed ? "The build failed" : "No live preview"}</h1>
            <p>{gone}</p>
            <div className="vw-gone-actions">
              {failed && canRebuild ? (
                <button type="button" className="vw-btn vw-primary" onClick={() => void rebuild()}>
                  Try the build again
                </button>
              ) : null}
              <Link className="vw-btn" href={back.href}>
                {back.label}
              </Link>
            </div>
          </div>
        ) : src ? (
          <div className="vw-device" style={width ? { width: `min(${width}px, 100%)` } : undefined}>
            <iframe
              key={`${src}#${reloads}`}
              className="vw-frame"
              src={src}
              title={`Preview of ${repository} #${prNumber}`}
              sandbox={SANDBOX}
              allow="clipboard-write; fullscreen"
              onLoad={() => setLoaded(true)}
            />
            {!loaded ? (
              <p className="vw-loading" role="status">
                Loading the preview…
              </p>
            ) : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}
