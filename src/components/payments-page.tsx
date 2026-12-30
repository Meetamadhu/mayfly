"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { day, type BillingView } from "@/components/billing-page";

type Payment = BillingView["orders"][number] & { account: string };
import { formatRupees } from "@/lib/plans";

/** Admins only: every payment Razorpay confirmed, for the server and every account, newest first, with receipts. */
export function PaymentsPage() {
  return (
    <AppShell active="payments">
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Payments</h1>
          <p className="lede">
            For admins: every payment Razorpay confirmed, for this server and for every account, newest first. Each
            customer sees their own payments and receipts on <a href="/billing">Billing</a>.
          </p>
        </div>
      </section>
      <nav className="adm-sublinks" aria-label="More about payments">
        <a href="/admin?tab=money#revenue">Revenue</a>
        <a href="/admin?tab=money#promo-codes">Promo codes</a>
        <a href="/admin?tab=money#invoices">Invoices</a>
      </nav>
      <PaymentsList />
    </AppShell>
  );
}

/** The list itself, also shown in Admin → Payments. */
export function PaymentsList() {
  const [data, setData] = useState<{ orders: Payment[]; invoices: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/payments", { credentials: "include", cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401) {
          setNeedsSignIn(true);
          return;
        }
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; payments?: Payment[]; invoicesReady?: boolean; error?: string };
        if (!res.ok || !body.ok) {
          setError(body.error ?? "Payments didn't load.");
          return;
        }
        setData({ orders: body.payments ?? [], invoices: Boolean(body.invoicesReady) });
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
    <>
      {needsSignIn ? (
        <p className="bl-signin" role="status">
          Payments are for admins. <a href="/signin?tab=admin&next=/payments">Admin sign-in</a>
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
              <a className="btn" href="/admin">
                Back to Admin
              </a>
            </div>
          ) : (
            <ul className="bl-payments pm-list">
              {orders.map((order) => (
                <li key={order.id}>
                  <div>
                    <strong>{formatRupees(order.amount)}</strong>
                    <span>
                      {order.account}
                      {" · "}
                      {order.purpose === "plan" ? "Plan start · Pay as you go" : "Credit top-up"}
                      {order.paidAt ? ` · ${day(order.paidAt)}` : ""}
                      {order.mode === "test" ? " · test" : ""}
                    </span>
                    <span className="bl-ref">
                      {order.invoiceNo ? `${order.invoiceNo} · ` : ""}
                      {order.paymentId ?? order.id}
                    </span>
                  </div>
                  <div className="bl-docs">
                    {data.invoices ? (
                      <a className="np-secondary" href={`/api/admin/invoice/${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">
                        {order.mode === "test" ? "Test invoice" : "Invoice"}
                      </a>
                    ) : null}
                    <a className="np-secondary" href={`/api/admin/receipt/${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">
                      Receipt
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}
