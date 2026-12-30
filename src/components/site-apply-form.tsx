"use client";

import { useState, type FormEvent } from "react";

const MAX_CV = 3 * 1024 * 1024;

/** The signed-in person applying. Their name and email start filled in, and can be changed. */
export type Applicant = { name: string; email: string };

/** Sign up, then back to the form on the job's own page. */
export function applySignUpHref(jobHref: string) {
  return `/signin?tab=signup&next=${encodeURIComponent(`${jobHref}#apply`)}`;
}

/**
 * A job's application form, for people with an account: sent to /api/site/apply, read by the hiring team in
 * Admin → Website, and emailed to the HR address.
 */
export function ApplyForm({ jobId, applicant }: { jobId: string; applicant: Applicant }) {
  const [fields, setFields] = useState({ name: applicant.name, email: applicant.email, phone: "", website: "" });
  const [cv, setCv] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string | null; text: string } | null>(null);
  const [sent, setSent] = useState(false);

  const set = (key: keyof typeof fields) => (event: { target: { value: string } }) => setFields((prev) => ({ ...prev, [key]: event.target.value }));

  async function send(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!fields.name.trim()) {
      setError({ field: "name", text: "Enter your name." });
      return;
    }
    if (!fields.email.trim()) {
      setError({ field: "email", text: "Enter your email address." });
      return;
    }
    if (!cv) {
      setError({ field: "resume", text: "Upload your resume as a PDF." });
      return;
    }
    if (cv.size > MAX_CV) {
      setError({ field: "resume", text: "Your resume can be up to 3 MB." });
      return;
    }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await cv.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const resume = { name: cv.name, data: btoa(binary) };
      const response = await fetch("/api/site/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId, ...fields, resume }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; field?: string; error?: string };
      if (!response.ok || !body.ok) {
        setError({ field: body.field ?? null, text: body.error ?? "Your application wasn't sent. Try again in a moment." });
        return;
      }
      setSent(true);
    } catch {
      setError({ field: null, text: "Your application wasn't sent. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="ws-sent" role="status">
        <h3>Thank you, your application was sent.</h3>
        <p>The team reads every application and will reply by email.</p>
      </div>
    );
  }

  const invalid = (field: string) => (error?.field === field ? { "aria-invalid": true as const, "aria-describedby": "ws-apply-error" } : {});

  return (
    <form className="ws-form" onSubmit={send} noValidate>
      <div className="ws-form-row">
        <label>
          <span>Full name</span>
          <input required autoComplete="name" maxLength={80} value={fields.name} onChange={set("name")} {...invalid("name")} />
        </label>
        <label>
          <span>Email</span>
          <input required type="email" autoComplete="email" maxLength={200} value={fields.email} onChange={set("email")} {...invalid("email")} />
        </label>
      </div>
      <label>
        <span>
          Phone <small>(optional)</small>
        </span>
        <input type="tel" autoComplete="tel" maxLength={24} value={fields.phone} onChange={set("phone")} {...invalid("phone")} />
      </label>
      <label>
        <span>
          Upload your resume <small>(PDF, up to 3 MB)</small>
        </span>
        <input required type="file" accept="application/pdf,.pdf" onChange={(event) => setCv(event.target.files?.[0] ?? null)} {...invalid("resume")} />
      </label>
      <label className="ct-trap" aria-hidden="true">
        Website
        <input name="website" tabIndex={-1} autoComplete="off" value={fields.website} onChange={set("website")} />
      </label>
      {error ? (
        <p id="ws-apply-error" className="ws-error" role="alert">
          {error.text}
        </p>
      ) : null}
      <div className="ws-form-foot">
        <button type="submit" className="lp-btn lp-btn-lg" disabled={busy}>
          {busy ? "Sending…" : "Send application"}
        </button>
        <p className="ws-muted">Your details go only to our hiring team and are used only for this application.</p>
      </div>
    </form>
  );
}
