"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MayflyMark } from "@/components/admin-header";
import { AppShell } from "@/components/app-shell";
import { SiteMessage } from "@/components/site-message";

/**
 * A preview inside Mayfly: Mayfly's navy bar (which pull request, its state, reload, full screen, back) and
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
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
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

  const back = fromAdmin ? { href: "/admin?tab=previews", label: "Back to admin" } : { href: "/board", label: "Back to board" };
  const review = `/review/${encodeURIComponent(repository.split("/")[0])}/${encodeURIComponent(repository.split("/")[1] ?? "")}/${prNumber}`;

  // Nothing to show in the frame: an ordinary page with the site header, sidebar and footer.
  // (A live preview keeps the full-screen frame below, with only the navy bar on top.)
  if (gone) {
    return (
      <AppShell active="dashboard">
        <SiteMessage
          title={failed ? "The build failed" : "No live preview"}
          actions={
            <>
              {failed && canRebuild ? (
                <button type="button" className="np-primary" onClick={() => void rebuild()}>
                  Try the build again
                </button>
              ) : null}
              <Link className="np-secondary" href={back.href}>
                {back.label}
              </Link>
            </>
          }
        >
          <p className="site-message-chips">
            <span className="chip">{repository}</span>
            <span className="chip">PR #{prNumber}</span>
          </p>
          <p>{gone}</p>
          {notice ? (
            <p className="site-message-notice" role="status">
              {notice}
            </p>
          ) : null}
        </SiteMessage>
      </AppShell>
    );
  }

  /**
   * The preview's own pages are sandboxed, so reading the frame's address throws. A page the frame can read is one of
   * Mayfly's own (a link in the app such as "Back to board", or the app sending visitors to "/"). Showing it here
   * would put a second Mayfly header inside this one, so the whole tab goes there instead. On a server with
   * PREVIEW_OWN_PORTS=1 the app has its own origin, so this never reads it.
   */
  function leaveIfOutsidePreview() {
    const frame = frameRef.current;
    if (!frame) return;
    let href: string;
    try {
      const at = frame.contentWindow?.location;
      if (!at || at.origin !== window.location.origin || !/^https?:$/.test(at.protocol)) return;
      const prefix = framePath.split(/[?#]/)[0].replace(/\/$/, "");
      if (at.pathname === prefix || at.pathname.startsWith(`${prefix}/`)) return;
      href = at.href;
      // Inside the frame the sign-in cookie may not be sent, so an admin page lands on sign-in. Go where it was headed.
      if (at.pathname === "/signin" && new URLSearchParams(at.search).get("tab") === "admin") {
        const next = new URLSearchParams(at.search).get("next");
        href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/admin";
      }
    } catch {
      return;
    }
    window.location.assign(href);
  }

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
            <Link className="vw-btn" href={review}>
              Comment
            </Link>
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

      <main className="vw-stage">
        {src ? (
          <div className="vw-device">
            <iframe
              key={`${src}#${reloads}`}
              className="vw-frame"
              src={src}
              title={`Preview of ${repository} #${prNumber}`}
              sandbox={SANDBOX}
              allow="clipboard-write; fullscreen"
              ref={frameRef}
              onLoad={() => {
                setLoaded(true);
                leaveIfOutsidePreview();
              }}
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
