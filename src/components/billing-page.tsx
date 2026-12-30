"use client";

import { useEffect, useState } from "react";
import { BILLING_CHANGED_EVENT } from "./app-shell";
import { ChatAlertsCard } from "./chat-alerts-card";
import { SleepScheduleCard } from "./sleep-schedule-card";
import { AppShell } from "@/components/app-shell";
import { formatRupees, type PlanId } from "@/lib/plans";

export type BillingView = {
  ok: boolean;
  /** Whose credit this is: the server's (admins) or the signed-in user's own account. */
  account?: "server" | "user";
  /** True for a team admin looking at their team owner's credit: they can add credit, not change the plan or warning. */
  teamAdmin?: boolean;
  payments: { enabled: boolean; mode: "test" | "live" | null; keyId?: string; webhook?: boolean; problem?: string | null };
  plan: PlanId;
  planDemo: boolean;
  planSince: string | null;
  credit: number;
  credited: number;
  spent: number;
  low: boolean;
  warnBelow: number;
  /** Client accounts: the monthly spending limit (0 = none), this month's spend and whether the limit is reached. */
  monthLimit?: number;
  monthSpend?: number;
  limitReached?: boolean;
  topUps: number[];
  min: number;
  max: number;
  planStartCredit: number;
  orders: {
    id: string;
    amount: number;
    mode: "test" | "live";
    purpose: "credit" | "plan";
    planId: string | null;
    paidAt?: string;
    paymentId?: string;
    invoiceNo?: string;
    /** Rupees Razorpay refunded for this payment (its credit was taken back). */
    refunded?: number;
  }[];
  /** GST invoices: on once the Mayfly admin has saved their business details. */
  invoices?: { ready: boolean; mode?: "inclusive" | "unregistered" };
  /** The client's details printed on invoices. */
  invoiceTo?: { legalName?: string; gstin?: string; address?: string } | null;
  statement: {
    month: string;
    plan: PlanId;
    planName: string;
    awakeHours: number;
    previews: number;
    amount: number | null;
    projected: number | null;
    creditSpent: number;
    note: string;
  };
};

export function day(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function BillingPage() {
  const [data, setData] = useState<BillingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [warnBelow, setWarnBelow] = useState(200);
  const [monthLimit, setMonthLimit] = useState(0);
  const [limitBusy, setLimitBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invoiceTo, setInvoiceTo] = useState({ legalName: "", gstin: "", address: "" });
  const [invBusy, setInvBusy] = useState(false);

  async function reload() {
    const res = await fetch("/api/billing", { credentials: "include", cache: "no-store" });
    if (res.status === 401) {
      setNeedsSignIn(true);
      setError(null);
      setData(null);
      return;
    }
    const body = (await res.json().catch(() => ({}))) as BillingView & { error?: string };
    if (!res.ok || !body.ok) {
      setNeedsSignIn(false);
      setError(body.error ?? "Billing didn't load.");
      return;
    }
    setNeedsSignIn(false);
    setError(null);
    setData(body);
    setWarnBelow(body.warnBelow);
    setMonthLimit(body.monthLimit ?? 0);
    setInvoiceTo({ legalName: body.invoiceTo?.legalName ?? "", gstin: body.invoiceTo?.gstin ?? "", address: body.invoiceTo?.address ?? "" });
  }

  async function saveInvoiceTo(event: React.FormEvent) {
    event.preventDefault();
    setInvBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/billing/invoice-details", {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(invoiceTo),
      });
      const body = (await res.json().catch(() => ({}))) as BillingView & { error?: string };
      if (!res.ok || !body.ok) {
        setError(body.error ?? "Couldn't save your invoice details.");
        return;
      }
      setData(body);
      setNotice("Invoice details saved. They appear on every invoice you download, old ones included.");
    } catch {
      setError("Mayfly couldn't be reached.");
    } finally {
      setInvBusy(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  // Links from Your account (#payments, #invoice-details) arrive before these sections exist.
  const loaded = data !== null;
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (loaded && (target === "payments" || target === "invoice-details")) document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [loaded]);

  async function saveLimit() {
    setLimitBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/billing", {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ monthLimit }),
      });
      const body = (await res.json().catch(() => ({}))) as BillingView & { error?: string };
      if (!res.ok || !body.ok) {
        setError(body.error ?? "Couldn't save the limit.");
        return;
      }
      setData(body);
      window.dispatchEvent(new Event(BILLING_CHANGED_EVENT));
      setNotice(
        monthLimit <= 0
          ? "No monthly limit: previews keep running while you have credit."
          : body.limitReached
            ? `Limit set to ${formatRupees(monthLimit)}. This month's spend has already reached it, so your previews will go to sleep.`
            : `Limit set to ${formatRupees(monthLimit)} a month.`,
      );
    } catch {
      setError("Mayfly couldn't be reached.");
    } finally {
      setLimitBusy(false);
    }
  }

  async function saveWarn() {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/billing", {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ warnBelow }),
      });
      const body = (await res.json().catch(() => ({}))) as BillingView & { error?: string };
      if (!res.ok || !body.ok) {
        setError(body.error ?? "Couldn't save the warning amount.");
        return;
      }
      setData(body);
      window.dispatchEvent(new Event(BILLING_CHANGED_EVENT));
      setNotice(warnBelow <= 0 ? "Low-credit warnings are off." : `You'll be warned at ${formatRupees(warnBelow)}.`);
    } catch {
      setError("Mayfly couldn't be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell active="billing">
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Billing</h1>
          <p className="lede">
            {data?.teamAdmin ? (
              <>Your team&apos;s credit, usage and payments. As a team admin you can add credit; the team owner changes the plan and the warning amount.</>
            ) : data?.account === "user" ? (
              <>
                Your credit, usage, warnings and payments. Add credit below, or start Pay as you go on <a href="/pricing">Pricing</a>.
              </>
            ) : needsSignIn ? (
              <>Your credit, usage, warnings and payments.</>
            ) : !data ? null : (
              <>
                The server ledger, for repositories that are not on a client account yet. Clients add their own credit and choose a plan.
                Every payment is on <a href="/payments">Payments</a>.
              </>
            )}
          </p>
        </div>
      </section>

      {needsSignIn ? (
        <section className="board-rail-card bl-card bl-gate" aria-labelledby="bl-gate-title">
          <h2 id="bl-gate-title">Sign in to see your billing</h2>
          <p>Credit, the low-credit warning, your plan and receipts are on this page once you sign in.</p>
          <div className="bl-gate-actions">
            <a className="btn bl-gate-go" href="/signin?next=/billing">
              Sign in
            </a>
            <a className="btn secondary" href="/signin?tab=signup&next=/billing">
              Create account
            </a>
          </div>
        </section>
      ) : null}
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

      {!data ? (
        error || needsSignIn ? null : <p className="help">Loading billing…</p>
      ) : (
        <>
          <div className="bl-pair">
          <section className="bl-credit board-rail-card" aria-labelledby="bl-credit-title" data-low={data.low && data.payments.enabled ? "1" : undefined}>
            <div>
              <h2 id="bl-credit-title">Credit</h2>
              {data.payments.mode ? (
                <span className="bl-mode" data-mode={data.payments.mode}>
                  {data.payments.mode === "test" ? "Test mode" : "Live payments"}
                </span>
              ) : null}
              <div className="bl-left">
                <strong>{data.credit < 0 ? `-${formatRupees(-data.credit)}` : formatRupees(data.credit)}</strong>
                <span>left</span>
              </div>
              <dl className="bl-nums">
                <div>
                  <dt>Added</dt>
                  <dd>{formatRupees(data.credited)}</dd>
                </div>
                <div>
                  <dt>Used</dt>
                  <dd>{formatRupees(data.spent)}</dd>
                </div>
              </dl>
              {!data.payments.enabled ? (
                <p className="help">
                  {data.account === "server"
                    ? data.payments.problem ?? "Add Razorpay keys to enable payments."
                    : "Payments aren't open yet, so nothing is charged for now."}
                </p>
              ) : null}
            </div>
            {data.account === "user" ? (
              <a className="btn" href="/checkout">
                Add credit
              </a>
            ) : (
              <a className="btn" href="/payments">
                Payments
              </a>
            )}
          </section>
          {/* The warning only counts once payments are on: before that there is no credit to run low. */}
          <section
            className="board-rail-card bl-card bl-warncard"
            aria-labelledby="bl-warn-title"
            data-alert={data.low && data.payments.enabled ? "1" : undefined}
          >
            <div className="bl-head">
              <h2 id="bl-warn-title">Low-credit warning</h2>
            </div>
            <p>
              {data.account === "user"
                ? "Warn on the billing page, and in your Discord or Slack if you set up chat alerts below, when prepaid credit falls to this amount. Use 0 to turn it off."
                : "Warn on the billing page and in team chat when prepaid credit falls to this amount. Use 0 to turn it off."}
            </p>
            <div className="bl-warn-row">
              <label>
                <span>Warn at</span>
                <span className="pc-number">
                  <span>₹</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={data.max}
                    step={1}
                    value={warnBelow}
                    disabled={data.teamAdmin}
                    onChange={(e) => setWarnBelow(Math.round(Number(e.target.value) || 0))}
                  />
                </span>
              </label>
              {data.teamAdmin ? null : (
                <button type="button" className="np-primary" disabled={busy} onClick={() => void saveWarn()}>
                  {busy ? "Saving…" : "Save"}
                </button>
              )}
            </div>
            {data.low && data.payments.enabled ? (
              <p className="error" role="status">
                {data.account === "user" ? (
                  <>
                    Credit is at or below the warning amount. <a href="/checkout">Add credit</a> before new Pay as you go previews are blocked.
                  </>
                ) : (
                  <>Credit is at or below the warning amount. Repositories on a client account use that account&apos;s credit.</>
                )}
              </p>
            ) : null}
          </section>
          </div>

          {data.account === "user" ? (
          <div className="bl-pair">
          {typeof data.monthSpend === "number" ? (
            <section className="board-rail-card bl-card bl-limitcard" aria-labelledby="bl-limit-title" data-reached={data.limitReached ? "1" : undefined}>
              <div className="bl-head">
                <h2 id="bl-limit-title">Monthly spending limit</h2>
              </div>
              <p>
                Stop spending past a set amount each month. When this month&apos;s awake time reaches it, your previews go to
                sleep and don&apos;t wake until the 1st, or until you raise it. Use 0 for no limit.
              </p>
              <p className={data.limitReached ? "error" : "help"} role={data.limitReached ? "status" : undefined}>
                {formatRupees(data.monthSpend)}
                {data.monthLimit ? ` of ${formatRupees(data.monthLimit)}` : ""} spent this month.
                {data.limitReached ? " The limit is reached: your previews are asleep until the 1st. Raise the limit to wake them." : ""}
              </p>
              {data.monthLimit ? (
                <div className="bl-limit-meter" aria-label="This month's spend against the limit">
                  <span style={{ width: `${Math.min(100, Math.round(((data.monthSpend ?? 0) / data.monthLimit) * 100))}%` }} />
                </div>
              ) : null}
              <div className="bl-warn-row">
                <label>
                  <span>Limit per month</span>
                  <span className="pc-number">
                    <span>₹</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={100}
                      value={monthLimit}
                      disabled={data.teamAdmin}
                      onChange={(e) => setMonthLimit(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    />
                  </span>
                </label>
                {data.teamAdmin ? null : (
                  <button type="button" className="np-primary" disabled={limitBusy} onClick={() => void saveLimit()}>
                    {limitBusy ? "Saving…" : "Save"}
                  </button>
              )}
            </div>
            </section>
          ) : null}
          <SleepScheduleCard />
          </div>
          ) : null}

          {data.account === "user" && !data.teamAdmin ? <ChatAlertsCard /> : null}

          <div className="bl-pair">
          <section className="board-rail-card bl-card" aria-labelledby="bl-stmt-title">
            <div className="bl-head">
              <h2 id="bl-stmt-title">Usage statement</h2>
              <span className="bl-soon">{data.statement.month}</span>
            </div>
            <p>{data.statement.note}</p>
            <dl className="bl-stmt">
              <div>
                <dt>Plan</dt>
                <dd>
                  {data.statement.planName}
                  {data.planDemo ? " (nothing charged yet)" : " (paid)"}
                </dd>
              </div>
              <div>
                <dt>Awake this month</dt>
                <dd>{data.statement.awakeHours} h · {data.statement.previews} running</dd>
              </div>
              <div>
                <dt>Bill so far</dt>
                <dd>{data.statement.amount == null ? "—" : formatRupees(data.statement.amount)}</dd>
              </div>
              <div>
                <dt>Credit used</dt>
                <dd>{formatRupees(data.statement.creditSpent)}</dd>
              </div>
            </dl>
            <p className="bl-export">
              <a className="np-secondary" href="/api/billing/usage.csv" download>
                Download usage (CSV)
              </a>
              <span className="help">Awake hours and cost per repository per day, for the last 31 days.</span>
            </p>
          </section>

          <section className="board-rail-card bl-card" aria-labelledby="bl-plan-title">
            <div className="bl-head">
              <h2 id="bl-plan-title">Paying for a plan</h2>
            </div>
            <p>
              {data.account === "user" ? (
                <>
                  Sandbox is free. Enterprise stays custom. Pay as you go starts with a ₹{data.planStartCredit.toLocaleString("en-IN")} Razorpay
                  payment that also adds the same amount as prepaid credit.
                </>
              ) : (
                <>Each client chooses Sandbox, Pay as you go or Enterprise on their own account. This ledger is only for repositories that are not on a client yet.</>
              )}
            </p>
            <p className="help">
              Current plan: <strong>{data.statement.planName}</strong>
              {data.planSince ? ` since ${day(data.planSince)}` : ""}
              {data.plan === "payg" ? (data.planDemo ? " · nothing charged yet" : " · paid through Razorpay") : ""}
            </p>
            {data.account === "server" ? (
              <p className="help">Plans and checkout stay on the client account.</p>
            ) : data.teamAdmin ? (
              <p className="help">Only the team owner can change the plan.</p>
            ) : (
              <a className="btn" href="/pricing">
                Change plan on Pricing
              </a>
            )}
          </section>
          </div>

          {data.account === "user" ? (
            <section className="board-rail-card bl-card pm-card" id="payments" aria-labelledby="bl-pay-title">
              <div className="bl-head">
                <h2 id="bl-pay-title">{data.teamAdmin ? "Team payments" : "Your payments"}</h2>
              </div>
              {data.orders.length === 0 ? (
                <p className="bl-empty">No payments yet.</p>
              ) : (
                <ul className="bl-payments pm-list">
                  {[...data.orders]
                    .sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? ""))
                    .map((order) => (
                      <li key={order.id}>
                        <div>
                          <strong>{formatRupees(order.amount)}</strong>
                          <span>
                            {order.purpose === "plan" ? "Plan start · Pay as you go" : "Credit top-up"}
                            {order.paidAt ? ` · ${day(order.paidAt)}` : ""}
                            {order.mode === "test" ? " · test" : ""}
                            {order.refunded ? ` · ${formatRupees(order.refunded)} refunded` : ""}
                          </span>
                          <span className="bl-ref">
                            {order.invoiceNo ? `${order.invoiceNo} · ` : ""}
                            {order.paymentId ?? order.id}
                          </span>
                        </div>
                        <div className="bl-docs">
                          {data.invoices?.ready ? (
                            <a className="np-secondary" href={`/api/billing/invoice/${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">
                              {order.mode === "test" ? "Test invoice" : "Invoice"}
                            </a>
                          ) : null}
                          <a className="np-secondary" href={`/api/billing/receipt/${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">
                            Receipt
                          </a>
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          ) : null}

          {data.account === "user" && data.invoices?.ready ? (
            <section className="board-rail-card bl-card" id="invoice-details" aria-labelledby="bl-inv-title">
              <div className="bl-head">
                <h2 id="bl-inv-title">Invoice details</h2>
              </div>
              <p>
                {data.invoices.mode === "inclusive"
                  ? "Add your business name, GSTIN and address to get GST invoices you can claim input tax credit on. Leave them empty to be billed by your name."
                  : "Your business name and address for invoices. Leave them empty to be billed by your name."}
              </p>
              {data.teamAdmin ? (
                <p className="help">
                  {data.invoiceTo?.legalName ?? "No business name yet"}
                  {data.invoiceTo?.gstin ? ` · GSTIN ${data.invoiceTo.gstin}` : ""}. The team owner changes these.
                </p>
              ) : (
                <form className="bl-inv-form" onSubmit={(event) => void saveInvoiceTo(event)}>
                  <label>
                    <span>Business name</span>
                    <input value={invoiceTo.legalName} maxLength={120} onChange={(e) => setInvoiceTo((old) => ({ ...old, legalName: e.target.value }))} />
                  </label>
                  <label>
                    <span>GSTIN (optional)</span>
                    <input
                      value={invoiceTo.gstin}
                      maxLength={15}
                      placeholder="15 characters"
                      autoCapitalize="characters"
                      onChange={(e) => setInvoiceTo((old) => ({ ...old, gstin: e.target.value }))}
                    />
                  </label>
                  <label className="bl-inv-wide">
                    <span>Billing address</span>
                    <textarea rows={2} value={invoiceTo.address} maxLength={400} onChange={(e) => setInvoiceTo((old) => ({ ...old, address: e.target.value }))} />
                  </label>
                  <div className="bl-inv-actions">
                    <button type="submit" className="np-primary" disabled={invBusy}>
                      {invBusy ? "Saving…" : "Save details"}
                    </button>
                  </div>
                </form>
              )}
            </section>
          ) : null}
        </>
      )}
    </AppShell>
  );
}
