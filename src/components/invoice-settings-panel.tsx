"use client";

import { useEffect, useState, type FormEvent } from "react";
import { GstSummary } from "@/components/gst-summary";

type Settings = { sellerName: string; address: string; gstin?: string; sac?: string; mode: "inclusive" | "unregistered"; prefix: string; email?: string };

/** Admin: the business details printed on clients' GST invoices. Invoices appear on Billing once these are saved. */
export function InvoiceSettingsPanel() {
  const [form, setForm] = useState<Settings>({ sellerName: "", address: "", gstin: "", sac: "", mode: "inclusive", prefix: "MF", email: "" });
  const [ready, setReady] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/admin/invoice-settings", { credentials: "include", cache: "no-store" });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Invoice settings didn't load.");
        if (body.settings) setForm({ gstin: "", sac: "", email: "", ...body.settings });
        setReady(Boolean(body.ready));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Invoice settings didn't load.");
      }
    })();
  }, []);

  const set = (key: keyof Settings) => (event: { target: { value: string } }) => setForm((old) => ({ ...old, [key]: event.target.value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/invoice-settings", {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "The invoice details weren't saved.");
      setReady(Boolean(body.ready));
      setNotice("Saved. Clients can now download invoices from Billing.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The invoice details weren't saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel config-check inv-panel" id="invoices" aria-label="Invoices">
      <h2>GST invoices</h2>
      <p className="help">
        Your business details, printed on every client&apos;s invoice. Clients download an invoice for each Razorpay payment from Billing.
        {ready === false ? " Invoices are off until you save these." : ""}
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
      <form className="inv-form" onSubmit={(event) => void save(event)}>
        <div className="inv-choice">
        <fieldset className="inv-mode">
          <legend>GST</legend>
          <label>
            <input type="radio" name="inv-mode" checked={form.mode === "inclusive"} onChange={() => setForm((old) => ({ ...old, mode: "inclusive" }))} />
            <span>
              <strong>Prices include 18% GST</strong>
              <small>The invoice splits each payment into taxable value and CGST + SGST, or IGST for clients in another state.</small>
            </span>
          </label>
          <label>
            <input type="radio" name="inv-mode" checked={form.mode === "unregistered"} onChange={() => setForm((old) => ({ ...old, mode: "unregistered" }))} />
            <span>
              <strong>Not GST-registered yet</strong>
              <small>A plain invoice with no GST, saying the seller isn&apos;t registered.</small>
            </span>
          </label>
        </fieldset>
        <div className="inv-actions">
          <button type="submit" className="np-primary" disabled={busy}>
            {busy ? "Saving…" : "Save invoice details"}
          </button>
        </div>
        </div>
        <label>
          <span>Business name</span>
          <input required value={form.sellerName} onChange={set("sellerName")} maxLength={120} />
        </label>
        <label>
          <span>GSTIN {form.mode === "unregistered" ? "(optional)" : ""}</span>
          <input
            value={form.gstin ?? ""}
            onChange={set("gstin")}
            maxLength={15}
            placeholder="15 characters"
            autoCapitalize="characters"
            required={form.mode === "inclusive"}
          />
        </label>
        <label className="inv-wide">
          <span>Business address</span>
          <textarea required rows={3} value={form.address} onChange={set("address")} maxLength={400} />
        </label>
        <label>
          <span>SAC code (optional)</span>
          <input value={form.sac ?? ""} onChange={set("sac")} inputMode="numeric" maxLength={8} placeholder="Ask your accountant" />
        </label>
        <label>
          <span>Billing email (optional)</span>
          <input type="email" value={form.email ?? ""} onChange={set("email")} maxLength={120} />
        </label>
        <label>
          <span>Invoice number prefix</span>
          <input value={form.prefix} onChange={set("prefix")} maxLength={10} />
          <small>Numbers look like {(form.prefix || "MF").toUpperCase()}/2026-27/0001 and restart each April.</small>
        </label>
        <div className="inv-actions">
          <button type="submit" className="np-primary" disabled={busy}>
            {busy ? "Saving…" : "Save invoice details"}
          </button>
        </div>
      </form>
      <GstSummary ready={Boolean(ready)} />
    </section>
  );
}
