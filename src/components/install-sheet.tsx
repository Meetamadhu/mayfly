"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "Install Mayfly" bottom sheet. Three versions:
 *  - Chrome / Edge / Android: the browser offered an install prompt (beforeinstallprompt), so one button installs.
 *  - iPhone / iPad Safari: no install button exists, so three steps (Share, Add to Home Screen, Add).
 *  - Anything else: install isn't available here; copy the link to open it in a browser that can.
 * Open it by dispatching OPEN_INSTALL_EVENT. Already installed (standalone) means it is never offered.
 */

export const OPEN_INSTALL_EVENT = "mayfly:install";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPrompt;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((fn) => fn());
  });
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
  } catch {
    // Not standalone.
  }
  return Boolean((navigator as Navigator & { standalone?: boolean }).standalone) || document.documentElement.dataset.app === "1";
}

function isIosSafari() {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Other iOS browsers (CriOS, FxiOS, EdgiOS) can't add to the Home Screen the same way everywhere; Safari can.
  return ios && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}

/** Whether to offer "Install Mayfly" at all (not when it is already the installed app). */
export function useInstallOffer() {
  const [offer, setOffer] = useState(false);
  useEffect(() => setOffer(!isStandalone()), []);
  return offer;
}

const icon = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function InstallSheet() {
  const [open, setOpen] = useState(false);
  const [canPrompt, setCanPrompt] = useState(false);
  const [ios, setIos] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setIos(isIosSafari());
    const update = () => setCanPrompt(Boolean(deferred));
    update();
    listeners.add(update);
    const show = () => {
      setNote(null);
      setCopied(false);
      setOpen(true);
    };
    window.addEventListener(OPEN_INSTALL_EVENT, show);
    return () => {
      listeners.delete(update);
      window.removeEventListener(OPEN_INSTALL_EVENT, show);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  async function install() {
    if (!deferred) return;
    const prompt = deferred;
    await prompt.prompt();
    const choice = await prompt.userChoice.catch(() => ({ outcome: "dismissed" as const }));
    deferred = null;
    setCanPrompt(false);
    if (choice.outcome === "accepted") setOpen(false);
    else setNote("Not installed. You can install Mayfly later from the browser menu.");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.origin + "/board");
      setCopied(true);
    } catch {
      setNote(`Copy this link: ${window.location.origin}/board`);
    }
  }

  const variant = canPrompt ? "prompt" : ios ? "ios" : "none";
  const title = variant === "none" ? "Install isn’t available here" : "Install Mayfly";

  return (
    <div className="is-backdrop" onClick={() => setOpen(false)}>
      <div className="is-sheet" role="dialog" aria-modal="true" aria-labelledby="is-title" onClick={(event) => event.stopPropagation()}>
        <span className="is-handle" aria-hidden="true" />
        <div className="is-head">
          <h2 id="is-title">{title}</h2>
          <button type="button" className="is-close" ref={closeRef} aria-label="Close" onClick={() => setOpen(false)}>
            <svg {...icon}>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {variant === "ios" ? (
          <>
            <p className="is-lede">Add Mayfly to your Home Screen to open it like an app. Safari doesn’t show an install button, so it takes three taps.</p>
            <ol className="is-steps">
              <li>
                <span className="is-num">1</span>
                <span>Tap Share in Safari’s toolbar</span>
                <svg {...icon}>
                  <path d="M12 3v12M8 7l4-4 4 4" />
                  <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
                </svg>
              </li>
              <li>
                <span className="is-num">2</span>
                <span>Choose “Add to Home Screen”</span>
                <svg {...icon}>
                  <rect x="4" y="4" width="16" height="16" rx="3" />
                  <path d="M12 8v8M8 12h8" />
                </svg>
              </li>
              <li>
                <span className="is-num">3</span>
                <span>Tap Add. Mayfly appears on your Home Screen</span>
                <svg {...icon}>
                  <circle cx="12" cy="12" r="9" />
                  <path d="m8.5 12.2 2.3 2.3 4.7-4.9" />
                </svg>
              </li>
            </ol>
            <button type="button" className="is-btn" onClick={() => setOpen(false)}>
              Not now
            </button>
          </>
        ) : variant === "prompt" ? (
          <>
            <p className="is-lede">Install Mayfly to open it from your Home Screen, like an app.</p>
            <button type="button" className="is-btn is-btn-primary" onClick={() => void install()}>
              Install Mayfly
            </button>
            <button type="button" className="is-link" onClick={() => setOpen(false)}>
              Not now
            </button>
            <p className="is-small">Your browser will ask you to confirm. If you decline, nothing changes.</p>
          </>
        ) : (
          <>
            <div className="is-note">
              <svg {...icon}>
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5M12 8h.01" />
              </svg>
              <div>
                <strong>This browser can’t install Mayfly</strong>
                <p>Open Mayfly in Safari on iPhone or iPad, or in Chrome on Android, to add it to your Home Screen.</p>
              </div>
            </div>
            <button type="button" className="is-btn" onClick={() => void copy()}>
              {copied ? "Link copied" : "Copy link"}
            </button>
            <button type="button" className="is-link" onClick={() => setOpen(false)}>
              Close
            </button>
          </>
        )}
        <p className="is-small" role="status">
          {note}
        </p>
      </div>
    </div>
  );
}
