"use client";

import { useEffect, useState, type FormEvent } from "react";
import { formatRupees } from "@/lib/plans";

type PromoRow = {
  code: string;
  kind: "percent" | "credit";
  value: number;
  expiresAt: string | null;
  maxUses: number | null;
  note: string | null;
  createdAt: string;
  status: "active" | "off" | "expired" | "used up";
  used: number;
  held: number;
  given: number;
  recent: { account: string; at: string; value: number }[];
};

type Form = { code: string; kind: "percent" | "credit"; value: string; expires: string; maxUses: string; note: string };
const EMPTY: Form = { code: "", kind: "percent", value: "", expires: "", maxUses: "", note: "" };

function day(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

/**
 * Admin → Promo codes: make discount codes (N% off a credit top-up) and free-credit codes, with an optional last day
 * and number of uses. Each client account can use a code once. The server works out every price.
 */
export function PromoCodesPanel() {
  const [codes, setCodes] = useState<PromoRow[] | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(method: string, url: string, body?: unknown) {
    const res = await fetch(url, {
      method,
      credentials: "include",
      cache: "no-store",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) throw new Error(json?.error ?? "Promo codes didn't load. Refresh to try again.");
    setCodes(json.codes as PromoRow[]);
  }

  useEffect(() => {
    call("GET", "/api/admin/promo-codes").catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const set = (key: keyof Form) => (event: { target: { value: string } }) => setForm((old) => ({ ...old, [key]: event.target.value }));

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await call("POST", "/api/admin/promo-codes", {
        code: form.code.trim(),
        kind: form.kind,
        value: Number(form.value),
        ...(form.expires ? { expires: form.expires } : {}),
        ...(form.maxUses ? { maxUses: Number(form.maxUses) } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      });
      setNotice(`${form.code.trim().toUpperCase()} is ready. Clients enter it on the Add credit page.`);
      setForm(EMPTY);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function act(row: PromoRow, action: "off" | "on" | "delete") {
    setError(null);
    setNotice(null);
    try {
      if (action === "delete") await call("DELETE", `/api/admin/promo-codes/${encodeURIComponent(row.code)}`);
      else await call("PATCH", `/api/admin/promo-codes/${encodeURIComponent(row.code)}`, { off: action === "off" });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="panel config-check pc-panel" id="promo-codes" aria-label="Promo codes">
      <h2>Promo codes</h2>
      <p className="help">
        Give pilot clients a discount on credit top-ups, or free credit with no payment. Each client account can use a code once. Discounted
        payments go through Razorpay, revenue and GST invoices at the price paid; free credit has no invoice.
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
      <form className="pc-form" onSubmit={(event) => void create(event)}>
        <label>
          <span>Code</span>
          <input
            required
            value={form.code}
            onChange={(event) => setForm((old) => ({ ...old, code: event.target.value.toUpperCase() }))}
            maxLength={24}
            pattern="[A-Za-z0-9_\-]{4,24}"
            placeholder="PILOT20"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
          />
          <small>4 to 24 letters, digits, - or _.</small>
        </label>
        <label>
          <span>Gives</span>
          <select value={form.kind} onChange={(event) => setForm((old) => ({ ...old, kind: event.target.value as Form["kind"] }))}>
            <option value="percent">% off a top-up</option>
            <option value="credit">Free credit (₹)</option>
          </select>
        </label>
        <label>
          <span>{form.kind === "percent" ? "Percent off" : "Free credit (₹)"}</span>
          <input
            required
            type="number"
            inputMode="numeric"
            min={1}
            max={form.kind === "percent" ? 90 : 10000}
            step={1}
            value={form.value}
            onChange={set("value")}
          />
          <small>{form.kind === "percent" ? "1 to 90. The client still gets the full credit." : "₹1 to ₹10,000, added without a payment."}</small>
        </label>
        <label>
          <span>Last day (optional)</span>
          <input type="date" value={form.expires} onChange={set("expires")} />
          <small>Works until midnight India time.</small>
        </label>
        <label>
          <span>Total uses (optional)</span>
          <input type="number" inputMode="numeric" min={1} step={1} value={form.maxUses} onChange={set("maxUses")} placeholder="No limit" />
        </label>
        <label>
          <span>Note (optional)</span>
          <input value={form.note} onChange={set("note")} maxLength={120} placeholder="For the December pilot" />
        </label>
        <div className="pc-actions">
          <button type="submit" className="np-primary" disabled={busy}>
            {busy ? "Saving…" : "Create code"}
          </button>
        </div>
      </form>

      {codes === null ? null : codes.length === 0 ? (
        <p className="chart-empty">No promo codes yet.</p>
      ) : (
        <div className="pc-table-wrap">
          <table className="pc-table">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Gives</th>
                <th scope="col">Status</th>
                <th scope="col">Used</th>
                <th scope="col">Given so far</th>
                <th scope="col">Last day</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {codes.map((row) => (
                <tr key={row.code}>
                  <td>
                    <code>{row.code}</code>
                    {row.note ? <span className="pc-note">{row.note}</span> : null}
                  </td>
                  <td>{row.kind === "percent" ? `${row.value}% off` : `${formatRupees(row.value)} free credit`}</td>
                  <td>
                    <span className="pc-status" data-status={row.status}>
                      {row.status === "active" ? "Active" : row.status === "off" ? "Off" : row.status === "expired" ? "Expired" : "Used up"}
                    </span>
                  </td>
                  <td>
                    {row.used}
                    {row.maxUses ? ` of ${row.maxUses}` : ""}
                    {row.held ? <span className="pc-note">{row.held} paying now</span> : null}
                    {row.recent.length ? <span className="pc-note">Last: {row.recent[0].account}, {day(row.recent[0].at)}</span> : null}
                  </td>
                  <td>{formatRupees(row.given)}</td>
                  <td>{row.expiresAt ? day(row.expiresAt) : "None"}</td>
                  <td>
                    <div className="pc-row-actions">
                      {row.status === "off" ? (
                        <button type="button" onClick={() => void act(row, "on")}>
                          Turn on
                        </button>
                      ) : (
                        <button type="button" onClick={() => void act(row, "off")}>
                          Turn off
                        </button>
                      )}
                      {row.used === 0 && row.held === 0 ? (
                        <button type="button" onClick={() => void act(row, "delete")}>
                          Delete
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
