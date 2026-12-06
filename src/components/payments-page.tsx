"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { day, downloadReceipt, type BillingView } from "@/components/billing-page";
import { formatRupees } from "@/lib/plans";

/** Every payment Razorpay confirmed (admins only), newest first, each with its receipt. */
export function PaymentsPage() {
  const [data, setData] = useState<BillingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/billing", { credentials: "include", cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401) {
          setNeedsSignIn(true);
          return;
        }
        const body = (await res.json().catch(() => ({}))) as BillingView & { error?: string };
        if (!res.ok || !body.ok) {
          setError(body.error ?? "Payments didn't load.");
          return;
        }
        setData(body);
      } catch {
        if (!cancelled) setError("Mayfly couldn't be reached.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const orders = data
    ? [...data.orders].sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? ""))
    : [];
  const total = orders.reduce((sum, order) => sum + order.amount, 0);

  return (
    <AppShell active="payments">
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Payments</h1>
          <p className="lede">
            Every payment Razorpay confirmed, newest first. Credit and usage are on <a href="/billing">Billing</a>; add
            credit on <a href="/pricing#credit">Pricing</a>.
          </p>
        </div>
      </section>

      {needsSignIn ? (
        <p className="bl-signin" role="status">
          Sign in as admin to see payments. <a href="/admin/login?next=/payments">Sign in</a>
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {data ? (
        <section className="board-rail-card bl-card pm-card" aria-labelledby="pm-title">
          <div className="bl-head">
            <h2 id="pm-title">Recent payments</h2>
            {orders.length ? (
              <span className="bl-soon">
                {orders.length} {orders.length === 1 ? "payment" : "payments"} · {formatRupees(total)}
              </span>
            ) : null}
          </div>
          {orders.length === 0 ? (
            <div className="pm-empty">
              <p className="bl-empty">No payments yet.</p>
              <a className="btn" href="/checkout">
                Add credit
              </a>
            </div>
          ) : (
            <ul className="bl-payments pm-list">
              {orders.map((order) => (
                <li key={order.id}>
                  <div>
                    <strong>{formatRupees(order.amount)}</strong>
                    <span>
                      {order.purpose === "plan" ? "Plan start · Pay as you go" : "Credit top-up"}
                      {order.paidAt ? ` · ${day(order.paidAt)}` : ""}
                      {order.mode === "test" ? " · test" : ""}
                    </span>
                    <span className="bl-ref">{order.paymentId ?? order.id}</span>
                  </div>
                  <button type="button" className="np-secondary" onClick={() => downloadReceipt(order.id, order.paymentId, order.receipt)}>
                    Receipt
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </AppShell>
  );
}
