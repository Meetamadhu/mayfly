"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Status = { enabled: boolean; enabledAt?: string; recoveryLeft?: number };
type Setup = { secret: string; otpauth: string };
type Mode = "idle" | "off" | "codes";

/**
 * Password page → Two-step sign-in, for clients: after the password (or email link, or GitHub), also ask for a code
 * from an authenticator app. Turning it on shows ten recovery codes once. Turning it off, or making new recovery
 * codes, needs a current code.
 */
export function ClientTwoStepCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<Mode>("idle");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/two-step", { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load two-step sign-in.");
      setStatus({ enabled: Boolean(body.enabled), enabledAt: body.enabledAt, recoveryLeft: body.recoveryLeft });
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
        headers: payload === undefined ? undefined : { "Content-Type": "application/json" },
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
    const body = await call("/api/auth/two-step/setup", "POST");
    if (body) {
      setSetup({ secret: body.secret, otpauth: body.otpauth });
      setCodes(null);
      setCode("");
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    const body = await call("/api/auth/two-step/confirm", "POST", { code });
    if (body) {
      setSetup(null);
      setCode("");
      setCodes(Array.isArray(body.recoveryCodes) ? body.recoveryCodes : null);
      setNotice("Two-step sign-in is on. You're still signed in here; anywhere else you were signed in has been signed out.");
      await load();
    }
  }

  async function turnOff(event: FormEvent) {
    event.preventDefault();
    const body = await call("/api/auth/two-step", "DELETE", { code });
    if (body) {
      setMode("idle");
      setCode("");
      setCodes(null);
      setNotice("Two-step sign-in is off. Your password, email link or GitHub alone signs you in again.");
      await load();
    }
  }

  async function newCodes(event: FormEvent) {
    event.preventDefault();
    const body = await call("/api/auth/two-step/recovery", "POST", { code });
    if (body) {
      setMode("idle");
      setCode("");
      setCodes(Array.isArray(body.recoveryCodes) ? body.recoveryCodes : null);
      setNotice("New recovery codes are ready. The old ones no longer work.");
      await load();
    }
  }

  function copy(text: string, what: string) {
    void navigator.clipboard?.writeText(text).then(() => setCopied(what));
  }

  function download(list: string[]) {
    const text = `Mayfly recovery codes (${window.location.host})\nEach code signs in once, if you can't use your authenticator app.\n\n${list.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "mayfly-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  const codeInput = (id: string, allowRecovery: boolean) => (
    <input
      id={id}
      inputMode={allowRecovery ? "text" : "numeric"}
      autoComplete="one-time-code"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={allowRecovery ? 14 : 7}
      required
      placeholder="123456"
      value={code}
      onChange={(event) => setCode(event.target.value)}
    />
  );

  return (
    <section className="si-card ts-panel ts-client" id="two-step" aria-labelledby="ts-title">
      <h2 id="ts-title">Two-step sign-in</h2>
      <p className="si-lede">
        After your password (or email link, or GitHub), Mayfly also asks for a 6-digit code from an authenticator app on your
        phone, such as Google Authenticator, Microsoft Authenticator or 1Password. Someone who learns your password still
        can&apos;t get in.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="si-sent" role="status">
          {notice}
        </p>
      ) : null}
      {codes ? (
        <div className="ts-codes" role="region" aria-label="Recovery codes">
          <p>
            <strong>Save these recovery codes now.</strong> If you lose your phone, each one signs you in once. They aren&apos;t
            shown again.
          </p>
          <ul>
            {codes.map((item) => (
              <li key={item}>
                <code>{item}</code>
              </li>
            ))}
          </ul>
          <p className="ts-key">
            <button type="button" className="secondary" onClick={() => copy(codes.join("\n"), "codes")}>
              {copied === "codes" ? "Copied" : "Copy codes"}
            </button>
            <button type="button" className="secondary" onClick={() => download(codes)}>
              Download
            </button>
            <button type="button" className="secondary" onClick={() => setCodes(null)}>
              I&apos;ve saved them
            </button>
          </p>
        </div>
      ) : null}
      {!status ? null : status.enabled ? (
        <>
          <p className="ts-state" data-on="true">
            <strong>On</strong>
            {status.enabledAt ? ` since ${new Date(status.enabledAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}.{" "}
            {typeof status.recoveryLeft === "number" ? `${status.recoveryLeft} recovery code${status.recoveryLeft === 1 ? "" : "s"} left.` : ""}
          </p>
          {mode === "off" || mode === "codes" ? (
            <form className="ts-form" onSubmit={(event) => void (mode === "off" ? turnOff(event) : newCodes(event))}>
              <label htmlFor="ts-client-code">
                {mode === "off" ? "Code from the app (or a recovery code), to turn it off" : "Code from the app (or a recovery code), to make new recovery codes"}
              </label>
              {codeInput("ts-client-code", true)}
              <button type="submit" className={mode === "off" ? "secondary ts-off" : "np-primary"} disabled={busy}>
                {busy ? "Checking…" : mode === "off" ? "Turn off" : "Make new codes"}
              </button>
              <button type="button" className="secondary" onClick={() => setMode("idle")}>
                Cancel
              </button>
            </form>
          ) : (
            <p className="ts-key">
              <button type="button" className="secondary" onClick={() => { setMode("codes"); setCode(""); }}>
                New recovery codes…
              </button>
              <button type="button" className="secondary" onClick={() => { setMode("off"); setCode(""); }}>
                Turn off…
              </button>
            </p>
          )}
        </>
      ) : setup ? (
        <ol className="ts-steps">
          <li>
            <p>
              Open your authenticator app, choose <strong>Add</strong> → <strong>Enter a setup key</strong>, and type this key (time
              based):
            </p>
            <p className="ts-key">
              <code>{setup.secret}</code>
              <button type="button" className="secondary" onClick={() => copy(setup.secret.replace(/\s/g, ""), "key")}>
                {copied === "key" ? "Copied" : "Copy key"}
              </button>
            </p>
            <p className="help">
              On this phone already? <a href={setup.otpauth}>Open in authenticator app</a>.
            </p>
          </li>
          <li>
            <form className="ts-form" onSubmit={(event) => void confirm(event)}>
              <label htmlFor="ts-client-new">Enter the 6-digit code the app shows for Mayfly</label>
              {codeInput("ts-client-new", false)}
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
            <strong>Off</strong>. Your password, email link or GitHub alone signs you in.
          </p>
          <button type="button" className="np-primary" disabled={busy} onClick={() => void start()}>
            Set up two-step sign-in
          </button>
        </>
      )}
    </section>
  );
}
