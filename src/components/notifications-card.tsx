"use client";

import { useEffect, useState } from "react";
import { pushIsOn, pushWorks, turnPushOff, turnPushOn } from "@/lib/push-device";

type Choices = { email: boolean; address: string | null; pushKey: string };

/** Your account: news from Mayfly by email, and notifications on this device. */
export function NotificationsCard() {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [device, setDevice] = useState<"unknown" | "none" | "on" | "off">("unknown");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/account/notifications", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((body: Choices) => setChoices(body))
      .catch(() => setProblem("Your choices didn't load. Reload the page."));
    if (!pushWorks()) setDevice("none");
    else void pushIsOn().then((on) => setDevice(on ? "on" : "off"), () => setDevice("off"));
  }, []);

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn't work. Try again.");
    }
    setBusy(false);
  }

  const setEmail = (on: boolean) =>
    attempt(async () => {
      const response = await fetch("/api/account/notifications", { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: on }) });
      if (!response.ok) throw new Error("That didn't save. Try again.");
      setChoices((now) => now && { ...now, email: on });
    });

  return (
    <section className="si-card nt-card" id="notifications" aria-labelledby="nt-title">
      <h2 id="nt-title">News and notifications</h2>
      <p className="si-lede">Emails about your own account, such as receipts and password links, always come.</p>
      {problem ? <p className="error" role="alert">{problem}</p> : null}
      {choices ? (
        <>
          <label className="nt-row">
            <input type="checkbox" checked={choices.email && Boolean(choices.address)} disabled={busy || !choices.address} onChange={(event) => void setEmail(event.target.checked)} />
            <span>
              <b>News by email</b>
              <small>{choices.address ? `Updates from Mayfly to ${choices.address}` : "Add an email address to your profile first."}</small>
            </span>
          </label>
          <label className="nt-row">
            <input
              type="checkbox"
              checked={device === "on"}
              disabled={busy || device === "none" || device === "unknown"}
              onChange={(event) =>
                void attempt(async () => {
                  if (event.target.checked) await turnPushOn(choices.pushKey);
                  else await turnPushOff();
                  setDevice(event.target.checked ? "on" : "off");
                })
              }
            />
            <span>
              <b>Notifications on this device</b>
              <small>{device === "none" ? "This browser can't show them. On an iPhone, add Mayfly to your Home Screen and open it from there." : "News, and replies to your chat with us"}</small>
            </span>
          </label>
        </>
      ) : problem ? null : (
        <p className="si-lede">Loading…</p>
      )}
    </section>
  );
}
