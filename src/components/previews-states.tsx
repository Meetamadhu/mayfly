"use client";

/**
 * The Previews page's in-between states: loading, couldn't load (and trying again), offline, and no match.
 * The empty state (no previews at all) lives in empty-previews.tsx.
 */

const icon = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function GridIcon() {
  return (
    <svg {...icon} width={26} height={26}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function WarnIcon({ size = 26 }: { size?: number }) {
  return (
    <svg {...icon} width={size} height={size}>
      <path d="M10.3 4.2 2.7 17.5A2 2 0 0 0 4.4 20.5h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  );
}

function OfflineIcon() {
  return (
    <svg {...icon} width={26} height={26}>
      <path d="M3 3l18 18" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2.4-1.6M2 9.5a15 15 0 0 1 4.5-2.7M22 9.5A15 15 0 0 0 11 5.1" />
      <path d="M12 20h.01" />
    </svg>
  );
}

export function PreviewsSkeleton() {
  return (
    <>
      <div className="pv-skeleton" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="pv-skel-row">
            <span>
              <i style={{ width: "220px" }} />
              <i style={{ width: "320px" }} />
            </span>
            <i className="pv-skel-pill" />
          </div>
        ))}
      </div>
      <p className="pv-state-note" role="status">
        Loading previews…
      </p>
    </>
  );
}

export function PreviewsError({ message, retrying, onRetry }: { message: string; retrying: boolean; onRetry: () => void }) {
  return (
    <section className="pv-state pv-state-center" aria-labelledby="pv-error-title">
      <span className="pv-state-icon" data-tone="danger" aria-hidden="true">
        <WarnIcon />
      </span>
      <h2 id="pv-error-title">Couldn&apos;t load previews</h2>
      <p role="status" aria-live="polite">
        {retrying ? "Trying again…" : "This is usually temporary. Try again; if it keeps happening, contact support and quote the details below."}
      </p>
      {!retrying ? <p className="pv-state-ref">Details: {message}</p> : null}
      <div className="pv-state-actions">
        <button type="button" className="pv-state-btn pv-state-primary" disabled={retrying} onClick={onRetry}>
          {retrying ? (
            <>
              <span className="pv-state-spinner" aria-hidden="true" />
              Trying again…
            </>
          ) : (
            "Try again"
          )}
        </button>
        <a className="pv-state-btn" href="/contact" aria-disabled={retrying || undefined}>
          Contact support
        </a>
      </div>
    </section>
  );
}

export function OfflineBanner() {
  return (
    <div className="pv-offline-banner" role="status">
      <WarnIcon size={20} />
      <div>
        <strong>No connection</strong>
        <p>Showing what was last loaded. Nothing new appears until you&apos;re back online.</p>
      </div>
    </div>
  );
}

export function PreviewsOffline({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <section className="pv-state pv-state-bare pv-state-center" aria-labelledby="pv-offline-title">
      <span className="pv-state-icon" aria-hidden="true">
        <OfflineIcon />
      </span>
      <h2 id="pv-offline-title">You&apos;re offline</h2>
      <p>Check your connection. Mayfly will try again when you&apos;re back online.</p>
      <div className="pv-state-actions">
        <button type="button" className="pv-state-btn pv-state-primary" disabled={retrying} onClick={onRetry}>
          {retrying ? "Trying again…" : "Try again"}
        </button>
      </div>
    </section>
  );
}

export function NoMatch({ query, onClear, owned }: { query: string; onClear: () => void; owned?: { repository: string; account: string }[] }) {
  const q = query.trim();
  if (owned && owned.length > 0) {
    const one = owned.length === 1 ? owned[0] : null;
    return (
      <section className="pv-state" aria-labelledby="pv-nomatch-title">
        <span className="pv-state-icon" data-tone="brand" aria-hidden="true">
          <GridIcon />
        </span>
        <h2 id="pv-nomatch-title">{one ? one.repository : "These repositories are connected"}</h2>
        <p>
          {owned.map((item) => `${item.repository} belongs to ${item.account}`).join(". ")}. No preview is running yet. One appears here when a pull request is opened.
        </p>
        <div className="pv-state-actions pv-state-inline">
          <button type="button" className="pv-state-btn" onClick={onClear}>
            Clear filters
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="pv-state" aria-labelledby="pv-nomatch-title">
      <span className="pv-state-icon" data-tone="brand" aria-hidden="true">
        <GridIcon />
      </span>
      <h2 id="pv-nomatch-title">{q ? `No previews match “${q}”` : "No previews match these filters"}</h2>
      <p>Try a different search, or clear the filters to see all previews.</p>
      <div className="pv-state-actions pv-state-inline">
        <button type="button" className="pv-state-btn" onClick={onClear}>
          Clear filters
        </button>
      </div>
    </section>
  );
}
