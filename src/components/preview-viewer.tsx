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

export function PreviewViewer({ repository, prNumber, title, branch, status, framePath, fromAdmin, gone }: Props) {
  const [size, setSize] = useState<SizeId>("desktop");
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [src, setSrc] = useState<string | null>(null);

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
        <Link className="vw-home" href={back.href} aria-label={back.label}>
          <MayflyMark className="vw-mark" />
        </Link>
        <div className="vw-heading">
          <strong>
            <span className="vw-owner">{repository.split("/")[0]}/</span>
            {repository.split("/")[1] ?? ""} #{prNumber}
          </strong>
          {title || branch ? <span>{title ?? branch}</span> : null}
        </div>
        {status ? (
          <span className="vw-state" data-status={status}>
            {STATUS_LABEL[status] ?? status}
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
            {fromAdmin ? (
              <a className="vw-btn" href={review} target="_blank" rel="noopener noreferrer">
                Comment
              </a>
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

      <main className="vw-stage" data-size={size}>
        {gone ? (
          <div className="vw-gone">
            <h1>No live preview</h1>
            <p>{gone}</p>
            <Link className="vw-btn" href={back.href}>
              {back.label}
            </Link>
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
