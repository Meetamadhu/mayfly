"use client";

import { useCallback, useEffect, useState } from "react";
import type { Revenue } from "@/lib/revenue";

function rupees(amount: number) {
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function when(iso: string | undefined) {
  if (!iso) return "–";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "–" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function monthLabel(key: string) {
  const [year, month] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" });
}

/** Admin: money taken through Razorpay, credit used and unused, active clients and the top spenders. */
export function RevenuePanel() {
  const [revenue, setRevenue] = useState<Revenue | null>(null);
  /** null until the first load: if every payment is a test payment, show those so the chart is not blank. */
  const [includeTest, setIncludeTest] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (test: boolean | null) => {
    try {
      const response = await fetch(`/api/admin/revenue${test ? "?test=1" : ""}`, { cache: "no-store", credentials: "include" });
      const body = (await response.json().catch(() => null)) as (Revenue & { ok?: boolean; error?: string }) | null;
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load revenue.");
      // No live payments yet: chart the test ones instead of an empty six months and an empty spender list.
      if (test === null && body.payments === 0 && body.testPayments > 0) {
        setIncludeTest(true);
        return;
      }
      setRevenue(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load revenue.");
    }
  }, []);

  useEffect(() => {
    void load(includeTest);
  }, [includeTest, load]);

  const peak = revenue ? Math.max(1, ...revenue.months.map((month) => month.amount)) : 1;

  return (
    <section className="panel config-check rev-panel" id="revenue" aria-label="Revenue">
      <div className="rev-head">
        <h2>Revenue</h2>
        <label className="rev-test">
          <input type="checkbox" checked={includeTest === true} onChange={(event) => setIncludeTest(event.target.checked)} />
          <span>Include test payments</span>
        </label>
      </div>
      <p className="help">
        {includeTest ? "Including test payments. These are not live charges." : "Live Razorpay payments."}
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!revenue ? (
        <p className="help">Loading…</p>
      ) : (
        <>
          <div className="rev-tiles">
            <div className="rev-tile rev-main">
              <span>Total sold</span>
              <strong>{rupees(revenue.total)}</strong>
              <small>
                {revenue.payments} {revenue.payments === 1 ? "payment" : "payments"}
              </small>
            </div>
            <div className="rev-tile">
              <span>This month</span>
              <strong>{rupees(revenue.thisMonth)}</strong>
              <small>Last month {rupees(revenue.lastMonth)}</small>
            </div>
            <div className="rev-tile">
              <span>Credit used</span>
              <strong>{rupees(revenue.creditUsed)}</strong>
              <small>{rupees(revenue.creditUnused)} still unused</small>
            </div>
            <div className="rev-tile">
              <span>Active clients</span>
              <strong>{revenue.activeClients}</strong>
              <small>
                {revenue.payingClients} paying · {revenue.clients} in all
              </small>
            </div>
          </div>
          {revenue.refunded > 0 ? <p className="rev-note">{rupees(revenue.refunded)} was refunded and is not counted here.</p> : null}
          {!includeTest && revenue.testPayments > 0 ? (
            <p className="rev-note">
              {revenue.testPayments} test {revenue.testPayments === 1 ? "payment" : "payments"} ({rupees(revenue.testAmount)}) left out.
            </p>
          ) : null}

          <h3>Last six months</h3>
          {revenue.months.every((month) => month.amount === 0) ? (
            <p className="act-empty chart-empty">
              {revenue.testPayments > 0 && !includeTest
                ? `${revenue.testPayments} test ${revenue.testPayments === 1 ? "payment is" : "payments are"} hidden. Include test payments to chart ${revenue.testPayments === 1 ? "it" : "them"}.`
                : "No payments in the last six months, so there's nothing to chart yet."}
            </p>
          ) : (
          <ol className="rev-months" aria-label="Money taken per month">
            {revenue.months.map((month) => (
              <li key={month.month} title={`${month.payments} ${month.payments === 1 ? "payment" : "payments"}`}>
                <span className="rev-amount">{month.amount > 0 ? rupees(month.amount) : ""}</span>
                <span className="rev-bar" style={{ height: `${Math.max(month.amount > 0 ? 4 : 0, (month.amount / peak) * 100)}%` }} />
                <span className="rev-month">{monthLabel(month.month)}</span>
              </li>
            ))}
          </ol>
          )}

          <h3>Top spenders</h3>
          {revenue.topSpenders.length === 0 ? (
            <p className="chart-empty">
              {revenue.testPayments > 0 && !includeTest ? "Test payments are hidden. Include them to see who paid." : "No payments yet."}
            </p>
          ) : (
            <div className="rev-table-wrap">
              <table className="rev-table">
                <thead>
                  <tr>
                    <th scope="col">Client</th>
                    <th scope="col">Paid</th>
                    <th scope="col">Payments</th>
                    <th scope="col">Credit left</th>
                    <th scope="col">Plan</th>
                    <th scope="col">Last paid</th>
                  </tr>
                </thead>
                <tbody>
                  {revenue.topSpenders.map((spender) => (
                    <tr key={spender.id ?? "server"}>
                      <td>
                        <strong>{spender.name}</strong>
                        {spender.email ? <small>{spender.email}</small> : null}
                      </td>
                      <td className="rev-num">{rupees(spender.paid)}</td>
                      <td className="rev-num">{spender.payments}</td>
                      <td className="rev-num">{rupees(spender.creditLeft)}</td>
                      <td>{spender.plan}</td>
                      <td>{when(spender.lastPaidAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
