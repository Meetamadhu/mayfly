"use client";

import { useState } from "react";
import { AppShell } from "@/components/app-shell";

/**
 * Where "Stop these emails" in an announcement leads. It asks for one click, because mail apps open links by themselves to
 * check them, and that must not unsubscribe anyone.
 */
export function UnsubscribePage() {
  const [state, setState] = useState<"ask" | "off" | "on">("ask");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function choose(on: boolean) {
    setBusy(true);
    setProblem(null);
    const query = new URLSearchParams(window.location.search);
    try {
      const response = await fetch("/api/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ u: query.get("u") ?? "", t: query.get("t") ?? "", on }),
      });
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!body?.ok) throw new Error(body?.error ?? "That didn't work. Try again.");
      setState(on ? "on" : "off");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn't work. Try again.");
    }
    setBusy(false);
  }

  return (
    <AppShell active="unsubscribe">
      <div className="si-page">
        <section className="si-card" aria-labelledby="un-title" aria-live="polite">
          <h1 id="un-title">{state === "off" ? "You won't get these emails any more" : state === "on" ? "You'll get these emails again" : "Stop news by email?"}</h1>
          <p className="si-lede">
            {state === "on" ? "You can stop them whenever you like." : "Emails about your own account, such as receipts and password links, will still come."}
          </p>
          {problem ? <p className="error" role="alert">{problem}</p> : null}
          <button type="button" className={state === "off" ? "np-secondary" : "np-primary"} disabled={busy} onClick={() => void choose(state === "off")}>
            {busy ? "Saving…" : state === "off" ? "Undo" : "Stop these emails"}
          </button>
        </section>
      </div>
    </AppShell>
  );
}
