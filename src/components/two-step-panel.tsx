"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Status = { enabled: boolean; enabledAt?: string; switchedOff: boolean };
type Setup = { secret: string; otpauth: string };

/**
 * Admin → Two-step sign-in: turn on a 6-digit code from an authenticator app, asked for after the admin token
 * when signing in. Turning it off needs a current code too.
 */
export function TwoStepPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [turningOff, setTurningOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/two-step", { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load two-step sign-in.");
      setStatus({ enabled: Boolean(body.enabled), enabledAt: body.enabledAt, switchedOff: Boolean(body.switchedOff) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load two-step sign-in.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function call(url: string, method: string, payload?: unknown) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: payload === undefined ? undefined : { "content-type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That didn't work. Try again.");
      return body;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    const body = await call("/api/admin/two-step/setup", "POST");
    if (body) {
      setSetup({ secret: body.secret, otpauth: body.otpauth });
      setCode("");
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    const body = await call("/api/admin/two-step/confirm", "POST", { code });
    if (body) {
      setSetup(null);
      setCode("");
      setNotice("Two-step sign-in is on. Next time you sign in, Mayfly asks for a code from the app after the token.");
      await load();
    }
  }

  async function turnOff(event: FormEvent) {
    event.preventDefault();
    const body = await call("/api/admin/two-step", "DELETE", status?.switchedOff ? {} : { code });
    if (body) {
      setTurningOff(false);
      setCode("");
      setNotice("Two-step sign-in is off. The admin token alone signs in again.");
      await load();
    }
  }

  const codeInput = (id: string) => (
    <input
      id={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]{6,7}"
      maxLength={7}
      required
      placeholder="123456"
      value={code}
      onChange={(event) => setCode(event.target.value)}
    />
  );

  return (
    <section className="panel config-check ts-panel" id="two-step" aria-label="Two-step sign-in">
      <h2>Two-step sign-in</h2>
      <p className="help">
        Ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and
        others) after the admin token, so the token alone can&apos;t open Admin in a browser.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}
      {!status ? null : status.enabled ? (
        <>
          <p className="ts-state" data-on="true">
            <strong>On</strong>
            {status.enabledAt ? ` since ${new Date(status.enabledAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}.
          </p>
          {status.switchedOff ? (
            <p className="si-idle">MAYFLY_ADMIN_TWO_STEP=off is set on the server, so codes aren&apos;t asked for right now. Remove it and restart to use them again.</p>
          ) : null}
          {turningOff ? (
            <form className="ts-form" onSubmit={(event) => void turnOff(event)}>
              {status.switchedOff ? (
                <label>Turn off two-step sign-in? No code is needed while MAYFLY_ADMIN_TWO_STEP=off is set.</label>
              ) : (
                <>
                  <label htmlFor="ts-off-code">Code from the app, to turn it off</label>
                  {codeInput("ts-off-code")}
                </>
              )}
              <button type="submit" className="secondary ts-off" disabled={busy}>
                {busy ? "Turning off…" : "Turn off"}
              </button>
              <button type="button" className="secondary" onClick={() => setTurningOff(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <button type="button" className="secondary" onClick={() => { setTurningOff(true); setCode(""); }}>
              Turn off…
            </button>
          )}
        </>
      ) : setup ? (
        <ol className="ts-steps">
          <li>
            <p>Open your authenticator app, choose <strong>Add</strong> → <strong>Enter a setup key</strong>, and type this key (time based):</p>
            <p className="ts-key">
              <code>{setup.secret}</code>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  void navigator.clipboard?.writeText(setup.secret.replace(/\s/g, "")).then(() => setCopied(true));
                }}
              >
                {copied ? "Copied" : "Copy key"}
              </button>
            </p>
            <p className="help">
              On the phone with the app? <a href={setup.otpauth}>Open in authenticator app</a>.
            </p>
          </li>
          <li>
            <form className="ts-form" onSubmit={(event) => void confirm(event)}>
              <label htmlFor="ts-code">Enter the 6-digit code the app shows for Mayfly</label>
              {codeInput("ts-code")}
              <button type="submit" className="np-primary" disabled={busy}>
                {busy ? "Checking…" : "Turn on"}
              </button>
              <button type="button" className="secondary" onClick={() => setSetup(null)}>
                Cancel
              </button>
            </form>
          </li>
        </ol>
      ) : (
        <>
          <p className="ts-state" data-on="false">
            <strong>Off</strong>. The admin token alone signs in.
          </p>
          <button type="button" className="np-primary" disabled={busy} onClick={() => void start()}>
            Set up two-step sign-in
          </button>
        </>
      )}
      <p className="help ts-note">
        Lost the phone? Add <code>MAYFLY_ADMIN_TWO_STEP=off</code> to the server&apos;s .env.local and restart, sign in with
        the token, turn two-step off here (no code needed then), remove the line and set it up again. While it&apos;s on,
        scripts that send the token in the Authorization header work only when they run on the server itself.
      </p>
    </section>
  );
}
