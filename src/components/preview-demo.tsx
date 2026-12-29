"use client";

import { useEffect, useRef, useState } from "react";
import { HOURLY_RATES, formatRupees } from "@/lib/plans";
import { DEMO_PUBLIC_REPOSITORY } from "@/lib/public-view";
import type { Overview } from "@/lib/types";

type DemoState = "asleep" | "waking" | "awake" | "removed" | "building";

/** The demo's clock: each real second stands for this many minutes, so the cost visibly moves. */
const MINUTES_PER_SECOND = 5;
/** Seconds without a click before the demo preview sleeps. */
const IDLE_SECONDS = 12;
const RATE = HOURLY_RATES.standard;

const LOOK: Record<DemoState, { tone: string; pill: string; action: string; said: string }> = {
  asleep: { tone: "asleep", pill: "Asleep", action: "Wake the preview", said: "Asleep. Nothing is running and the cost has stopped." },
  waking: { tone: "building", pill: "Waking", action: "Waking up…", said: "Waking up." },
  awake: { tone: "awake", pill: "Awake", action: "Let it sleep", said: "Awake. The cost counts up while it runs." },
  removed: { tone: "removed", pill: "Removed", action: "Open a new pull request", said: "Merged. The preview is removed." },
  building: { tone: "building", pill: "Building", action: "Building…", said: "Building the preview." },
};

/**
 * Where a visitor can open a preview that really runs: NEXT_PUBLIC_LIVE_DEMO_URL, or else the server's demo preview
 * (DEMO_PREVIEW) under its public name. Null when there is neither, or when it would ask for a password.
 */
export function liveDemoHref(overview: Partial<Overview> | null): string | null {
  if (process.env.NEXT_PUBLIC_LIVE_DEMO_URL) return process.env.NEXT_PUBLIC_LIVE_DEMO_URL;
  const config = overview?.config;
  if (!config?.demo || config.privatePreviews || config.deployer === "fake") return null;
  const env = overview?.environments?.find((item) => `${item.repository}#${item.prNumber}` === config.demo && item.status === "ready");
  return env ? `/p/${DEMO_PUBLIC_REPOSITORY}/${env.prNumber}/` : null;
}

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours} h ${rest} min` : `${rest} min`;
}

/** A simulated preview on the home page: wake it, watch the cost move only while it is awake, and merge it. */
export function PreviewDemo({ liveHref }: { liveHref: string | null }) {
  const [state, setState] = useState<DemoState>("asleep");
  const [minutes, setMinutes] = useState(0);
  const [pr, setPr] = useState(42);
  const [pinned, setPinned] = useState(false);
  const [idle, setIdle] = useState(0);
  const actionRef = useRef<HTMLButtonElement>(null);
  const look = LOOK[state];
  const busy = state === "waking" || state === "building";

  useEffect(() => {
    if (state !== "waking" && state !== "building") return;
    const timer = window.setTimeout(() => {
      setIdle(0);
      setState("awake");
    }, state === "waking" ? 1200 : 1800);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (state !== "awake") return;
    const timer = window.setInterval(() => {
      setMinutes((value) => value + MINUTES_PER_SECOND);
      setIdle((value) => value + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [state]);

  const screenRef = useRef<HTMLDivElement>(null);
  function leave(next: DemoState) {
    // The control that was pressed may be about to go, so focus moves to the one that stays.
    if (screenRef.current?.contains(document.activeElement)) actionRef.current?.focus({ preventScroll: true });
    setState(next);
  }

  useEffect(() => {
    if (state === "awake" && idle >= IDLE_SECONDS) leave("asleep");
  }, [state, idle]);

  function act() {
    if (busy) return;
    if (state === "asleep") setState("waking");
    else if (state === "awake") setState("asleep");
    else {
      setPr((value) => value + 1);
      setMinutes(0);
      setPinned(false);
      setState("building");
    }
  }

  const cost = `₹${((minutes / 60) * RATE).toFixed(2)}`;

  return (
    <div className="lp-try" id="demo" role="group" aria-labelledby="lp-try-title" data-state={state}>
      <div className="lp-try-copy">
        <h3 id="lp-try-title">Try a preview</h3>
        <p>Wake this one up. Its cost counts only while it is awake, and it goes back to sleep when you leave it alone.</p>

        <dl className="lp-try-meter">
          <div>
            <dt>Awake time</dt>
            <dd>{duration(minutes)}</dd>
          </div>
          <div>
            <dt>Cost so far</dt>
            <dd>{cost}</dd>
          </div>
          <div>
            <dt>Costing now</dt>
            <dd>{state === "awake" ? `${formatRupees(RATE)}/hr` : "₹0/hr"}</dd>
          </div>
        </dl>

      </div>

      <div className="lp-try-window" ref={screenRef}>
        <div className="lp-try-bar">
          <span className="lp-try-url">Pull request #{pr}</span>
          <span className="lp-state-pill" data-tone={look.tone}>{look.pill}</span>
        </div>
        <div className="lp-try-screen">
          {state === "awake" ? (
            <div className="lp-try-app">
              <b className="lp-try-app-title">Checkout</b>
              <div className="lp-try-line"><span>Canvas backpack</span><span>₹2,400</span></div>
              <div className="lp-try-line" data-total="1"><span>Total</span><span>₹2,400</span></div>
              <span className="lp-try-pay" aria-hidden="true">
                Pay now
                {pinned ? <i className="lp-try-pin">1</i> : null}
              </span>
              <button
                type="button"
                className="lp-try-pin-btn"
                onClick={() => {
                  setIdle(0);
                  setPinned((value) => !value);
                }}
              >
                {pinned ? "Remove the comment" : "Pin a comment"}
              </button>
              {/* Always laid out, so pinning doesn't move anything. */}
              <p className="lp-try-comment" data-off={pinned ? undefined : "1"}>1. Could this button show the amount? Comments like this go on the pull request.</p>
            </div>
          ) : (
            <div className="lp-try-wait">
              {busy ? <i className="lp-try-spin" aria-hidden="true" /> : null}
              <b>{state === "asleep" ? "This preview is asleep" : state === "waking" ? "Waking up" : state === "building" ? "Building the preview" : "Preview removed"}</b>
              <p>
                {state === "asleep"
                  ? "The app is stopped. The next visit starts it again."
                  : state === "waking"
                    ? "Starting the app. This usually takes a second or two."
                    : state === "building"
                      ? "Turning the pull request's code into a running app."
                      : "The pull request was merged, so its preview was deleted."}
              </p>
            </div>
          )}
        </div>
        <div className="lp-try-actions">
          <button ref={actionRef} type="button" className="lp-btn" aria-disabled={busy || undefined} onClick={act}>
            {look.action}
          </button>
          {state === "removed" ? null : (
            <button
              type="button"
              className="lp-btn-ghost"
              onClick={() => {
                actionRef.current?.focus({ preventScroll: true });
                setState("removed");
              }}
            >
              Merge pull request
            </button>
          )}
        </div>
      </div>

      <div className="lp-try-foot">
        <p className="visually-hidden" role="status">{look.said}</p>
        <p className="lp-try-note">
          A simulation in your browser. The clock is sped up: 1 second here is {MINUTES_PER_SECOND} minutes, at the Standard rate of {formatRupees(RATE)} an awake hour.
        </p>
        {liveHref ? (
          <a className="lp-proof-more" href={liveHref}>
            Open a preview running on Mayfly <span aria-hidden="true">→</span>
          </a>
        ) : null}
      </div>
    </div>
  );
}
