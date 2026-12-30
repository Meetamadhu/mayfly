"use client";

import { useEffect, useState } from "react";

/**
 * What an action did, in a small box at the bottom of the screen, so it's seen wherever the page is scrolled to.
 * Good news leaves by itself (later for longer texts, and never while it's pointed at or focused); a problem stays
 * until it's closed or the next action starts.
 */
export function ActionToast({ notice, error, onClose }: { notice: string | null; error: string | null; onClose: () => void }) {
  const [held, setHeld] = useState(false);
  const text = error ?? notice;

  useEffect(() => {
    if (!text) setHeld(false);
    if (!text || error || held) return;
    const timer = window.setTimeout(onClose, Math.max(6000, text.length * 90));
    return () => window.clearTimeout(timer);
  }, [text, error, held, onClose]);

  return (
    <div
      className="action-toast"
      data-tone={error ? "bad" : undefined}
      hidden={!text}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div>
        <p role="status">{error ? null : notice}</p>
        <p role="alert">{error}</p>
      </div>
      <button type="button" aria-label="Close message" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
