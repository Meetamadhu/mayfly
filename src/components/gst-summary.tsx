"use client";

import { useCallback, useEffect, useState } from "react";

type Totals = { count: number; taxable: number; cgst: number; sgst: number; igst: number; total: number };
type Row = { invoiceNo: string; date: string; client: string; clientGstin: string; taxable: number; cgst: number; sgst: number; igst: number; total: number };

function rupees(amount: number) {
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function thisMonth() {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
}

/** Admin: one month's invoices and GST totals, with a CSV download for the accountant (GSTR-1). */
export function GstSummary({ ready }: { ready: boolean }) {
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState<{ invoices: Row[]; totals: Totals } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (wanted: string) => {
    try {
      const res = await fetch(`/api/admin/gst-summary?month=${encodeURIComponent(wanted)}`, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "The GST summary didn't load.");
      setData(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The GST summary didn't load.");
    }
  }, []);

  useEffect(() => {
    if (ready) void load(month);
  }, [ready, month, load]);

  if (!ready) return null;

  return (
    <div className="inv-summary">
      <div className="inv-summary-head">
        <h3>GST summary</h3>
        <label>
          <span>Month</span>
          <input type="month" value={month} max={thisMonth()} onChange={(event) => event.target.value && setMonth(event.target.value)} />
        </label>
        <a className="np-secondary" href={`/api/admin/gst-summary?month=${encodeURIComponent(month)}&format=csv`}>
          Download CSV
        </a>
      </div>
      <p className="help">Live payments only, by invoice number. Clients with a GSTIN are B2B; the rest are B2C. Hand the CSV to your accountant for GSTR-1.</p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {data ? (
        data.invoices.length === 0 ? (
          <p className="ac-empty">No invoices in this month.</p>
        ) : (
          <div className="rev-table-wrap">
            <table className="inv-table">
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Date</th>
                  <th scope="col">Client</th>
                  <th scope="col" className="inv-num">Taxable</th>
                  <th scope="col" className="inv-num">CGST + SGST</th>
                  <th scope="col" className="inv-num">IGST</th>
                  <th scope="col" className="inv-num">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.invoices.map((row) => (
                  <tr key={row.invoiceNo}>
                    <td>{row.invoiceNo}</td>
                    <td>{row.date}</td>
                    <td>
                      {row.client}
                      {row.clientGstin ? <small>{row.clientGstin}</small> : null}
                    </td>
                    <td className="inv-num">{rupees(row.taxable)}</td>
                    <td className="inv-num">{rupees(row.cgst + row.sgst)}</td>
                    <td className="inv-num">{rupees(row.igst)}</td>
                    <td className="inv-num">{rupees(row.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    {data.totals.count} {data.totals.count === 1 ? "invoice" : "invoices"}
                  </th>
                  <td className="inv-num">{rupees(data.totals.taxable)}</td>
                  <td className="inv-num">{rupees(data.totals.cgst + data.totals.sgst)}</td>
                  <td className="inv-num">{rupees(data.totals.igst)}</td>
                  <td className="inv-num">{rupees(data.totals.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )
      ) : null}
    </div>
  );
}
