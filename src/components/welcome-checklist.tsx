"use client";

import { useEffect, useState } from "react";
import type { WelcomeStep, WelcomeStepId } from "@/lib/welcome";

type WelcomeView = {
  ok: boolean;
  show: boolean;
  steps?: WelcomeStep[];
  done?: number;
  total?: number;
  next?: WelcomeStepId | null;
};

/**
 * For a new client (the account owner): the first few things to do, each ticked off by itself from what Mayfly
 * sees on the account (see src/lib/welcome.ts). "Hide" puts it away on every device; "Getting started" in the
 * account menu (/board?welcome=1) brings it back. It goes away by itself once the steps that matter are done.
 *
 * Before the first preview it shows in full. After that, previews are what people come for, so it shrinks to one
 * line that opens the steps on request.
 */
export function WelcomeChecklist() {
  const [view, setView] = useState<WelcomeView | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const reopen = params.get("welcome") === "1";
    if (reopen) {
      params.delete("welcome");
      const query = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    }
    const load = reopen
      ? fetch("/api/welcome/hide", { method: "DELETE", credentials: "include" })
      : fetch("/api/welcome", { credentials: "include", cache: "no-store" });
    void load
      .then((res) => (res.ok ? (res.json() as Promise<WelcomeView>) : null))
      .then((body) => {
        if (cancelled || !body) return;
        setView(body);
        if (reopen) setExpanded(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function hide() {
    setBusy(true);
    try {
      const res = await fetch("/api/welcome/hide", { method: "POST", credentials: "include" });
      if (res.ok) {
        setView((await res.json()) as WelcomeView);
        setExpanded(false);
      }
    } catch {
      // Leave it showing; Hide can be pressed again.
    } finally {
      setBusy(false);
    }
  }

  if (!view?.steps || (!view.show && !expanded)) return null;
  const steps = view.steps;
  const done = view.done ?? steps.filter((step) => step.done).length;
  const total = view.total ?? steps.length;
  const next = steps.find((step) => step.id === view.next) ?? null;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const hadPreview = steps.some((step) => step.id === "preview" && step.done);

  if (hadPreview && !expanded) {
    return (
      <section className="setup-guide setup-guide-compact wc-guide" aria-label="Getting started">
        <span className="setup-bar" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
        <p>
          <strong>
            Getting started: {done} of {total} done
          </strong>
          {next ? <span className="setup-next"> · Next: {next.title}</span> : null}
        </p>
        <button type="button" className="setup-open" aria-expanded="false" onClick={() => setExpanded(true)}>
          Show steps
        </button>
        <button type="button" className="pv-link setup-hide" onClick={() => void hide()} disabled={busy}>
          Hide
        </button>
      </section>
    );
  }

  return (
    <section className="setup-guide wc-guide" aria-labelledby="wc-title">
      <div className="setup-guide-head">
        <div>
          <h2 id="wc-title">Getting started</h2>
          <p>
            {done} of {total} done. Each step ticks itself off once Mayfly sees it.
          </p>
        </div>
        <div className="setup-guide-actions">
          {hadPreview ? (
            <button type="button" className="setup-open" aria-expanded="true" onClick={() => setExpanded(false)}>
              Show less
            </button>
          ) : null}
          {view.show ? (
            <button type="button" className="pv-link setup-hide" onClick={() => void hide()} disabled={busy}>
              Hide
            </button>
          ) : null}
        </div>
      </div>
      <span className="setup-bar wc-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
      <ol className="setup-steps">
        {steps.map((step) => (
          <li key={step.id} data-done={step.done || undefined} data-current={next?.id === step.id || undefined}>
            <span className="setup-mark" aria-hidden="true">
              {step.done ? "✓" : ""}
            </span>
            <div className="setup-body wc-body">
              <div>
                <strong>
                  {step.title}
                  {step.optional ? <span className="setup-optional">Optional</span> : null}
                  <span className="visually-hidden">{step.done ? " (done)" : " (not done yet)"}</span>
                </strong>
                <p>{step.detail}</p>
              </div>
              <a className={next?.id === step.id ? "wc-link wc-link-next" : "wc-link"} href={step.href}>
                {step.action}
              </a>
            </div>
          </li>
        ))}
      </ol>
      {!view.show ? (
        <p className="wc-foot">
          {steps.every((step) => step.done || step.optional) ? "All set. This checklist stays out of the way from now on." : "Hidden: it won't show by itself. Open it again from the account menu."}
        </p>
      ) : null}
    </section>
  );
}
