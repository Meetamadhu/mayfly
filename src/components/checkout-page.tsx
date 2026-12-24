"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MayflyMark } from "@/components/admin-header";
import { trackPurchase, type Purchase } from "@/lib/analytics-events";
import { formatRupees } from "@/lib/plans";
import { AppShell } from "@/components/app-shell";

/**
 * Add credit: a focused checkout page. Pick an amount, see the order summary, then pay in Razorpay Checkout.
 * The order and the amount come from Mayfly's server (POST /api/billing/orders) and the server checks Razorpay's
 * signature before any credit is added (POST /api/billing/verify), exactly as the inline panel on Pricing did.
 *
 * Without Razorpay keys the page runs a demo checkout: nothing is charged and no credit is added.
 *
 * Outcomes get their own screen: confirmed, pending (the browser didn't get a confirmation; the page keeps checking
 * for the webhook), failed, and cancelled.
 *
 * Clients can apply a promo code. The server works out the discount (POST /api/billing/promo) and builds the
 * Razorpay order with it; this page only shows what the server said. A free-credit code is added without paying.
 */

type PromoQuote =
  | { ok: true; code: string; kind: "percent"; percent: number; base: number; off: number; pay: number; credit: number }
  | { ok: true; code: string; kind: "credit"; credit: number };

type BillingView = {
  ok: boolean;
  /** "server": the admin, who is told how to turn payments on; "user": a client, who isn't. */
  account?: "server" | "user";
  payments: { enabled: boolean; mode: "test" | "live" | null; problem?: string | null };
  credit: number;
  topUps: number[];
  min: number;
  max: number;
  orders: { id: string; amount: number; credit?: number; promo?: string; paymentId?: string }[];
};

type CheckoutInfo = { key: string; orderId: string; amount: number; currency: string; name: string; description: string };
type CheckoutResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayFailure = { error?: { description?: string; metadata?: { payment_id?: string; order_id?: string } } };
type RazorpayInstance = { open: () => void; on: (event: string, cb: (resp: RazorpayFailure) => void) => void };
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

/** Checkout's global, typed here (Pricing declares its own narrower one on Window). */
function razorpay(): RazorpayCtor | undefined {
  return (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
}

type Stage =
  | { kind: "form" }
  | { kind: "opening" }
  | { kind: "paying" }
  | { kind: "confirmed"; amount: number; balance: number | null; reference: string | null; demo: boolean; paid?: number; promo?: string; free?: boolean }
  | { kind: "pending"; amount: number; orderId: string; reference: string | null }
  | { kind: "failed"; amount: number; reference: string | null; reason: string | null }
  | { kind: "cancelled"; amount: number };

const POLL_MS = 5000;
const POLL_LIMIT = 24;

/** Razorpay's Checkout script, loaded only when someone pays. */
function loadCheckout(): Promise<boolean> {
  if (razorpay()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(razorpay()));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function rupees(amount: number) {
  return amount < 0 ? `-${formatRupees(-amount)}` : formatRupees(amount);
}

const icon = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function LockIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...icon} width={size} height={size}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg {...icon}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg {...icon}>
      <path d="M10.3 4.2 2.7 17.5A2 2 0 0 0 4.4 20.5h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  );
}

function ResultIcon({ tone }: { tone: "ok" | "pending" | "failed" | "cancelled" }) {
  return (
    <span className="ck-result-icon" data-tone={tone} aria-hidden="true">
      <svg {...icon} width={24} height={24}>
        {tone === "ok" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="m8.5 12.2 2.3 2.3 4.7-4.9" />
          </>
        ) : tone === "pending" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </>
        ) : tone === "failed" ? (
          <>
            <path d="M10.3 4.2 2.7 17.5A2 2 0 0 0 4.4 20.5h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
            <path d="M12 10v4M12 17h.01" />
          </>
        ) : (
          <path d="M7 7l10 10M17 7 7 17" />
        )}
      </svg>
    </span>
  );
}

/** The checkout page inside Mayfly's dashboard: its top bar and sidebar, like Pricing and Billing. */
function CheckoutFrame({ children }: { children: ReactNode }) {

  async function signOut() {
    await fetch("/api/admin/session", { method: "DELETE", credentials: "include" });
    window.location.assign("/signin?tab=admin");
  }

  return (
    <AppShell active="billing" onSignOut={signOut}>
      <div className="ck-site ck-in-shell">
        <div className="ck-page">
          <div className="ck-main">
            <p className="ck-secure">
              <LockIcon size={14} />
              Secure checkout
            </p>
            {children}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function Facts({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="ck-facts">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Result(props: { tone: "ok" | "pending" | "failed" | "cancelled"; title: string; children: ReactNode }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section className="ck-result" aria-labelledby="ck-result-title">
      <ResultIcon tone={props.tone} />
      <h1 id="ck-result-title" ref={headingRef} tabIndex={-1}>
        {props.title}
      </h1>
      {props.children}
    </section>
  );
}

export function CheckoutPage() {
  const [billing, setBilling] = useState<BillingView | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState(1000);
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [pendingNote, setPendingNote] = useState<string | null>(null);
  const failure = useRef<{ reference: string | null; reason: string | null } | null>(null);
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<PromoQuote | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/billing", { credentials: "include", cache: "no-store" });
      if (res.status === 401) {
        setNeedsSignIn(true);
        return null;
      }
      const body = (await res.json().catch(() => ({}))) as BillingView & { error?: string };
      if (!res.ok || !body.ok) {
        setLoadError(body.error ?? "Billing didn't load. Refresh the page to try again.");
        return null;
      }
      setNeedsSignIn(false);
      setLoadError(null);
      setBilling(body);
      return body;
    } catch {
      setLoadError("Mayfly couldn't be reached. Check the connection and refresh.");
      return null;
    }
  }, []);

  useEffect(() => {
    try {
      const wanted = Number(new URLSearchParams(window.location.search).get("amount"));
      if (Number.isInteger(wanted) && wanted > 0) setAmount(wanted);
    } catch {
      // Keep the default amount.
    }
    void load();
  }, [load]);

  /** Pending: look for the order among paid ones (the webhook may have credited it). */
  const checkPending = useCallback(
    async (orderId: string, manual: boolean) => {
      if (manual) setChecking(true);
      const fresh = await load();
      if (manual) setChecking(false);
      const paid = fresh?.orders.find((o) => o.id === orderId);
      if (paid) {
        setStage({
          kind: "confirmed",
          amount: paid.credit ?? paid.amount,
          balance: fresh!.credit,
          reference: paid.paymentId ?? orderId,
          demo: false,
          ...(paid.promo ? { paid: paid.amount, promo: paid.promo } : {}),
        });
        return true;
      }
      if (manual) setPendingNote("Still waiting for Razorpay. This page keeps checking.");
      return false;
    },
    [load],
  );

  useEffect(() => {
    if (stage.kind !== "pending") return;
    let tries = 0;
    let stopped = false;
    const timer = window.setInterval(async () => {
      tries += 1;
      const done = await checkPending(stage.orderId, false);
      if (done || stopped || tries >= POLL_LIMIT) window.clearInterval(timer);
    }, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [stage, checkPending]);

  const payments = billing?.payments;
  const demo = Boolean(billing && !payments?.enabled);
  const valid = Boolean(billing) && Number.isInteger(amount) && amount >= (billing?.min ?? 1) && amount <= (billing?.max ?? 0);
  const busy = stage.kind === "opening" || stage.kind === "paying";
  const canPromo = billing?.account === "user" && !demo;
  const discount = promo?.kind === "percent" && promo.base === amount ? promo : null;
  const toPay = discount ? discount.pay : amount;

  /** Ask the server what a code gives for this amount. Nothing is used up until a payment or redeem. */
  const applyPromo = useCallback(
    async (code: string, forAmount: number) => {
      setPromoBusy(true);
      setPromoError(null);
      try {
        const res = await fetch("/api/billing/promo", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code, amount: forAmount }),
        });
        const body = (await res.json().catch(() => ({}))) as PromoQuote & { ok?: boolean; error?: string };
        if (!res.ok || !body.ok) {
          setPromo(null);
          setPromoError(body.error ?? "That promo code couldn't be checked. Try again.");
          return;
        }
        setPromo(body);
      } catch {
        setPromoError("Mayfly couldn't be reached. Check the connection and try again.");
      } finally {
        setPromoBusy(false);
      }
    },
    [],
  );

  // A discount is worked out for one amount: when the amount changes, ask again.
  useEffect(() => {
    if (promo?.kind !== "percent" || promo.base === amount || !valid) return;
    const timer = window.setTimeout(() => void applyPromo(promo.code, amount), 400);
    return () => window.clearTimeout(timer);
  }, [amount, promo, valid, applyPromo]);

  function removePromo() {
    setPromo(null);
    setPromoError(null);
    setPromoInput("");
  }

  async function redeemFree() {
    if (promo?.kind !== "credit") return;
    setPromoBusy(true);
    setPromoError(null);
    try {
      const res = await fetch("/api/billing/promo/redeem", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: promo.code }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; added?: number };
      if (!res.ok || !body.ok) {
        setPromoError(body.error ?? "The credit couldn't be added. Try again.");
        return;
      }
      const fresh = await load();
      setStage({ kind: "confirmed", amount: body.added ?? promo.credit, balance: fresh?.credit ?? null, reference: null, demo: false, promo: promo.code, free: true });
      setPromo(null);
    } catch {
      setPromoError("Mayfly couldn't be reached. Check the connection and try again.");
    } finally {
      setPromoBusy(false);
    }
  }

  function backToForm() {
    setError(null);
    setPendingNote(null);
    setStage({ kind: "form" });
  }

  async function pay() {
    if (!billing || !valid) return;
    setError(null);
    failure.current = null;

    if (demo) {
      setStage({ kind: "confirmed", amount, balance: null, reference: null, demo: true });
      return;
    }

    setStage({ kind: "opening" });
    try {
      const res = await fetch("/api/billing/orders", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount, ...(discount ? { promo: discount.code } : {}) }),
      });
      if (res.status === 401) {
        setNeedsSignIn(true);
        setStage({ kind: "form" });
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string; checkout?: CheckoutInfo };
      if (!res.ok || !body.ok || !body.checkout) {
        if (body.code === "promo") {
          setPromo(null);
          setPromoError(body.error ?? "That promo code can't be used now.");
        }
        setError(body.error ?? "The payment couldn't start. Try again.");
        setStage({ kind: "form" });
        return;
      }
      const Razorpay = (await loadCheckout()) ? razorpay() : undefined;
      if (!Razorpay) {
        setError("Razorpay's payment window didn't load. Check the connection, or turn off anything blocking checkout.razorpay.com.");
        setStage({ kind: "form" });
        return;
      }
      const c = body.checkout;
      const paidAmount = discount ? discount.pay : amount;
      const promoPaid = discount ? { paid: discount.pay, promo: discount.code } : {};
      const rzp = new Razorpay({
        key: c.key,
        amount: c.amount,
        currency: c.currency,
        name: c.name,
        description: c.description,
        image: `${window.location.origin}/icons/icon-512.png`,
        order_id: c.orderId,
        theme: { color: "#0e5f52" },
        modal: {
          ondismiss: () => {
            const failed = failure.current;
            setStage(failed ? { kind: "failed", amount: paidAmount, reference: failed.reference, reason: failed.reason } : { kind: "cancelled", amount: paidAmount });
          },
        },
        handler: async (response: CheckoutResponse) => {
          try {
            const check = await fetch("/api/billing/verify", {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(response),
            });
            const result = (await check.json().catch(() => ({}))) as BillingView & { error?: string; added?: number; purchase?: Purchase };
            if (check.ok && result.ok) {
              if (result.purchase) trackPurchase(result.purchase.transactionId, result.purchase.value);
              setBilling(result);
              setPromo(null);
              setStage({
                kind: "confirmed",
                amount: result.added || paidAmount,
                balance: result.credit,
                reference: response.razorpay_payment_id,
                demo: false,
                ...promoPaid,
              });
              return;
            }
          } catch {
            // Fall through to pending: the webhook can still confirm it.
          }
          setStage({ kind: "pending", amount: paidAmount, orderId: c.orderId, reference: response.razorpay_payment_id });
        },
      });
      rzp.on("payment.failed", (resp) => {
        const detail = resp.error?.description ?? null;
        const lower = (detail ?? "").toLowerCase();
        const upiHint =
          payments?.mode === "test" && (lower.includes("upi") || lower.includes("vpa") || lower.includes("not available"))
            ? " In test mode skip PhonePe/GPay (often not available) — use Enter UPI ID → success@razorpay, or a test card."
            : "";
        failure.current = { reference: resp.error?.metadata?.payment_id ?? null, reason: detail ? `${detail}${upiHint}` : null };
      });
      rzp.open();
      setStage({ kind: "paying" });
    } catch {
      setError("Mayfly couldn't be reached. Check the connection and try again.");
      setStage({ kind: "form" });
    }
  }

  // ---- outcome screens ----
  if (stage.kind === "confirmed") {
    return (
      <CheckoutFrame>
        <Result tone="ok" title={stage.demo ? "Demo payment complete" : "Payment confirmed"}>
          <p className="ck-lede">
            {stage.demo
              ? `This was a demo checkout. Nothing was charged and no credit was added.${billing?.account === "server" ? " Add Razorpay keys to take real payments." : ""}`
              : stage.free
                ? `${formatRupees(stage.amount)} of free credit has been added with promo code ${stage.promo}. Nothing was charged.`
                : `${formatRupees(stage.amount)} has been added to your credit. Razorpay confirmed the payment.`}
          </p>
          <Facts
            rows={[
              { label: stage.demo ? "Credit (demo)" : "Credit added", value: formatRupees(stage.amount) },
              ...(stage.paid !== undefined ? [{ label: "You paid", value: `${formatRupees(stage.paid)} with ${stage.promo}` }] : []),
              ...(stage.balance !== null ? [{ label: "New balance", value: rupees(stage.balance) }] : []),
              ...(stage.reference ? [{ label: "Reference", value: <code>{stage.reference}</code> }] : []),
            ]}
          />
          <div className="ck-actions">
            <a className="ck-btn ck-btn-primary" href="/billing">
              Back to billing
            </a>
            <a className="ck-btn ck-btn-secondary" href="/board">
              Go to previews
            </a>
          </div>
        </Result>
      </CheckoutFrame>
    );
  }

  if (stage.kind === "pending") {
    return (
      <CheckoutFrame>
        <Result tone="pending" title="We’re confirming your payment">
          <p className="ck-lede">
            Razorpay hasn&apos;t confirmed this payment yet. Don&apos;t pay again. Your credit updates once it&apos;s confirmed, and you can
            close this page.
          </p>
          <Facts
            rows={[
              { label: "Amount", value: formatRupees(stage.amount) },
              ...(stage.reference ? [{ label: "Reference", value: <code>{stage.reference}</code> }] : []),
              { label: "Status", value: "Pending confirmation" },
            ]}
          />
          <div className="ck-note" data-tone="info">
            <InfoIcon />
            <div>
              <strong>This page checks again automatically</strong>
              <p>Credit is not shown as added until Razorpay confirms it.</p>
            </div>
          </div>
          <p className="ck-live" role="status" aria-live="polite">
            {pendingNote}
          </p>
          <div className="ck-actions">
            <button type="button" className="ck-btn ck-btn-primary" disabled={checking} onClick={() => void checkPending(stage.orderId, true)}>
              {checking ? "Checking…" : "Check status"}
            </button>
            <a className="ck-btn ck-btn-secondary" href="/billing">
              Back to billing
            </a>
          </div>
        </Result>
      </CheckoutFrame>
    );
  }

  if (stage.kind === "failed") {
    return (
      <CheckoutFrame>
        <Result tone="failed" title="Payment didn’t go through">
          <p className="ck-lede">No credit was added. If your bank shows a charge, contact support and quote the reference below.</p>
          <Facts
            rows={[
              { label: "Amount", value: formatRupees(stage.amount) },
              ...(stage.reference ? [{ label: "Reference", value: <code>{stage.reference}</code> }] : []),
              { label: "Status", value: "Failed" },
            ]}
          />
          {stage.reason ? <p className="ck-reason">Razorpay said: {stage.reason}</p> : null}
          <div className="ck-note" data-tone="warn">
            <WarnIcon />
            <div>
              <strong>Trying again starts a new payment</strong>
              <p>It opens Razorpay again with a new order. Mayfly only adds credit for a payment Razorpay confirms, and never twice for the same one.</p>
            </div>
          </div>
          <div className="ck-actions">
            <button type="button" className="ck-btn ck-btn-primary" onClick={backToForm}>
              Try again
            </button>
            <a className="ck-btn ck-btn-secondary" href="/billing">
              Back to billing
            </a>
          </div>
        </Result>
      </CheckoutFrame>
    );
  }

  if (stage.kind === "cancelled") {
    return (
      <CheckoutFrame>
        <Result tone="cancelled" title="Payment cancelled">
          <p className="ck-lede">You left Razorpay before paying. Nothing was charged and no credit was added.</p>
          <Facts
            rows={[
              { label: "Amount", value: formatRupees(stage.amount) },
              { label: "Status", value: "Cancelled" },
            ]}
          />
          <div className="ck-actions">
            <button type="button" className="ck-btn ck-btn-primary" onClick={backToForm}>
              Try again
            </button>
            <a className="ck-btn ck-btn-secondary" href="/billing">
              Back to billing
            </a>
          </div>
        </Result>
      </CheckoutFrame>
    );
  }

  // ---- the form ----
  return (
    <CheckoutFrame>
      <a className="ck-back" href="/billing">
        <svg {...icon} width={16} height={16}>
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        Back to Billing
      </a>

      {needsSignIn ? (
        <section className="ck-card ck-signin" role="status">
          <h1>Add credit</h1>
          <p>Sign in to add credit.</p>
          <a className="ck-btn ck-btn-primary" href="/signin?next=/checkout">
            Sign in
          </a>
        </section>
      ) : loadError ? (
        <p className="error" role="alert">
          {loadError}
        </p>
      ) : !billing ? (
        <p className="help">Loading checkout…</p>
      ) : billing.account === "server" ? (
        <section className="ck-card ck-signin" role="status">
          <h1>Add credit</h1>
          <p>Add credit is for a client account. Sign in as that client to pay. Payments from every account are on the Payments page.</p>
          <div className="ck-actions">
            <a className="ck-btn ck-btn-primary" href="/payments">
              Payments
            </a>
            <a className="ck-btn ck-btn-secondary" href="/billing">
              Back to billing
            </a>
          </div>
        </section>
      ) : (
        <div className="ck-grid">
          <section className="ck-card" aria-labelledby="ck-title">
            <h1 id="ck-title">Add credit</h1>
            <p className="ck-muted">Credit pays for awake hours at your preview size rates. Asleep previews are free.</p>
            <p className="ck-balance">
              Credit left now: <strong>{rupees(billing.credit)}</strong>
            </p>
            <div className="ck-chips" role="radiogroup" aria-label="Preset amounts">
              {billing.topUps.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={amount === value}
                  className="ck-chip"
                  disabled={busy}
                  onClick={() => setAmount(value)}
                >
                  <strong>
                    {amount === value ? (
                      <svg {...icon} width={14} height={14}>
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    ) : null}
                    {formatRupees(value)}
                  </strong>
                  <span>{value === 1 ? "test" : "top-up"}</span>
                </button>
              ))}
            </div>
            <label className="ck-field">
              <span>Amount (₹)</span>
              <input
                type="number"
                inputMode="numeric"
                min={billing.min}
                max={billing.max}
                step={1}
                value={amount}
                disabled={busy}
                aria-invalid={!valid}
                aria-describedby="ck-amount-hint"
                onChange={(e) => setAmount(Math.round(Number(e.target.value) || 0))}
              />
            </label>
            <p className="ck-hint" id="ck-amount-hint" data-invalid={!valid ? "1" : undefined}>
              Between {formatRupees(billing.min)} and ₹{billing.max.toLocaleString("en-IN")}, in whole rupees. UPI, cards, net banking and wallets.
            </p>
          </section>

          <div className="ck-side">
            <section className="ck-card" aria-labelledby="ck-summary-title">
              <h2 id="ck-summary-title">Order summary</h2>
              <dl className="ck-summary">
                <div>
                  <dt>Credit added</dt>
                  <dd>{valid ? formatRupees(amount) : "—"}</dd>
                </div>
                {discount ? (
                  <div className="ck-discount">
                    <dt>
                      Promo {discount.code} ({discount.percent}% off)
                    </dt>
                    <dd>-{formatRupees(discount.off)}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Fees and taxes</dt>
                  <dd>None added</dd>
                </div>
                <div className="ck-total">
                  <dt>Total to pay</dt>
                  <dd>{valid ? formatRupees(toPay) : "—"}</dd>
                </div>
              </dl>
              {canPromo ? (
                <div className="ck-promo">
                  {promo ? (
                    <div className="ck-promo-applied" role="status">
                      <p>
                        <strong>{promo.code}</strong>{" "}
                        {promo.kind === "percent"
                          ? discount
                            ? `takes ${formatRupees(discount.off)} off. You still get ${formatRupees(discount.credit)} of credit.`
                            : "Checking the discount for this amount…"
                          : `gives ${formatRupees(promo.credit)} of free credit. No payment needed.`}
                      </p>
                      <div className="ck-promo-actions">
                        {promo.kind === "credit" ? (
                          <button type="button" className="ck-btn ck-btn-primary" disabled={promoBusy || busy} onClick={() => void redeemFree()}>
                            {promoBusy ? "Adding…" : `Add ${formatRupees(promo.credit)} free credit`}
                          </button>
                        ) : null}
                        <button type="button" className="ck-link" disabled={promoBusy || busy} onClick={removePromo}>
                          Remove code
                        </button>
                      </div>
                    </div>
                  ) : promoOpen ? (
                    <form
                      className="ck-promo-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (promoInput.trim()) void applyPromo(promoInput.trim(), amount);
                      }}
                    >
                      <label>
                        <span>Promo code</span>
                        <input
                          value={promoInput}
                          onChange={(event) => setPromoInput(event.target.value.toUpperCase())}
                          maxLength={24}
                          autoCapitalize="characters"
                          autoComplete="off"
                          spellCheck={false}
                          disabled={promoBusy || busy}
                          aria-invalid={promoError ? true : undefined}
                          aria-describedby={promoError ? "ck-promo-error" : undefined}
                        />
                      </label>
                      <button type="submit" className="ck-btn ck-btn-secondary" disabled={promoBusy || busy || !promoInput.trim() || !valid}>
                        {promoBusy ? "Checking…" : "Apply"}
                      </button>
                    </form>
                  ) : (
                    <button type="button" className="ck-link" onClick={() => setPromoOpen(true)}>
                      Have a promo code?
                    </button>
                  )}
                  {promoError ? (
                    <p className="ck-promo-error" id="ck-promo-error" role="alert">
                      {promoError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {payments?.mode ? (
                <p className="ck-mode" data-mode={payments.mode}>
                  {payments.mode === "test" ? "Test mode · no real money" : "Live payments"}
                </p>
              ) : null}
            </section>

            {demo ? (
              <div className="ck-demo" role="note">
                <InfoIcon />
                <div>
                  <strong>Demo checkout — nothing is charged</strong>
                  <p>Payments aren&apos;t open yet, so no payment is taken and no real credit is added.</p>
                </div>
              </div>
            ) : null}

            <section className="ck-card ck-pay" aria-labelledby="ck-pay-title">
              <h2 id="ck-pay-title">
                <LockIcon />
                {demo ? "You’ll stay in Mayfly for the demo" : "You’ll pay on Razorpay’s secure page"}
              </h2>
              <p className="ck-muted">
                {demo
                  ? "This demo checkout never leaves Mayfly."
                  : "Razorpay opens over this page. When you finish, or cancel, you’ll come back to Mayfly. Nothing is charged until you confirm on Razorpay."}
              </p>
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="button" className="ck-btn ck-btn-primary" disabled={busy || !valid} onClick={() => void pay()}>
                {stage.kind === "opening" ? (
                  <>
                    <span className="ck-spinner" aria-hidden="true" />
                    Opening Razorpay…
                  </>
                ) : stage.kind === "paying" ? (
                  "Waiting for payment…"
                ) : demo ? (
                  "Continue (demo)"
                ) : (
                  `Continue to Razorpay${valid ? ` · ${formatRupees(toPay)}` : ""}`
                )}
              </button>
              <a className="ck-btn ck-btn-secondary" href="/billing">
                Cancel and go back
              </a>
              <p className="ck-live" role="status" aria-live="polite">
                {stage.kind === "opening" ? "Opening Razorpay. Please don’t close this tab." : stage.kind === "paying" ? "Razorpay is open. Finish or cancel there." : ""}
              </p>
              {payments?.mode === "test" ? (
                <div className="ck-test" role="note">
                  <p>
                    <strong>Test mode</strong> — PhonePe / GPay / QR often show <em>not available</em>; that is normal.
                  </p>
                  <p>
                    <strong>Card:</strong> <code>4100 2800 0000 1007</code> (Visa) or <code>5555 5100 0008 1006</code> (Mastercard), any
                    future expiry, any CVV.
                  </p>
                  <p>
                    <strong>UPI:</strong> Enter UPI ID → <code>success@razorpay</code>
                  </p>
                </div>
              ) : null}
            </section>
          </div>
        </div>
      )}
    </CheckoutFrame>
  );
}
