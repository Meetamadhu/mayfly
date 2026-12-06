"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MayflyMark } from "@/components/admin-header";
import { formatRupees } from "@/lib/plans";
import { LandingFooter, NavLinks } from "@/components/landing";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * Add credit: a focused checkout page. Pick an amount, see the order summary, then pay in Razorpay Checkout.
 * The order and the amount come from Mayfly's server (POST /api/billing/orders) and the server checks Razorpay's
 * signature before any credit is added (POST /api/billing/verify), exactly as the inline panel on Pricing did.
 *
 * Without Razorpay keys the page runs a demo checkout: nothing is charged and no credit is added.
 *
 * Outcomes get their own screen: confirmed, pending (the browser didn't get a confirmation; the page keeps checking
 * for the webhook), failed, and cancelled.
 */

type BillingView = {
  ok: boolean;
  payments: { enabled: boolean; mode: "test" | "live" | null; problem?: string | null };
  credit: number;
  topUps: number[];
  min: number;
  max: number;
  orders: { id: string; amount: number; paymentId?: string }[];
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
  | { kind: "confirmed"; amount: number; balance: number | null; reference: string | null; demo: boolean }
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

/** The checkout page inside Mayfly's own top bar and footer, the same as the home and Contact pages. */
function CheckoutFrame({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    let cancelled = false;
    fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
      .then((response) => response.json())
      .then((body: { signedIn?: boolean }) => {
        if (!cancelled) setSignedIn(Boolean(body.signedIn));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function chooseTheme(next: "light" | "dark") {
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("mayfly-theme", next);
    } catch {
      // Storage can be blocked. The choice still applies to this page.
    }
    setTheme(next);
  }

  return (
    <div className="lp ck-site">
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <a className="lp-brand" href="/" aria-label="Mayfly home">
            <MayflyMark className="lp-brand-mark" />
            <span>mayfly</span>
          </a>
          <NavLinks offHome />
          <div className="lp-nav-actions">
            <ThemeToggle theme={theme} onChange={chooseTheme} />
            <a className="lp-signin" href={signedIn ? "/admin" : "/admin/login"}>
              {signedIn ? "Admin" : "Sign in"}
            </a>
          </div>
        </div>
      </header>
      <div className="ck-page">
        <main className="ck-main">
          <p className="ck-secure">
            <LockIcon size={14} />
            Secure checkout
          </p>
          {children}
        </main>
      </div>
      <LandingFooter signedIn={signedIn} />
    </div>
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
        setStage({ kind: "confirmed", amount: paid.amount, balance: fresh!.credit, reference: paid.paymentId ?? orderId, demo: false });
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
        body: JSON.stringify({ amount }),
      });
      if (res.status === 401) {
        setNeedsSignIn(true);
        setStage({ kind: "form" });
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; checkout?: CheckoutInfo };
      if (!res.ok || !body.ok || !body.checkout) {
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
      const paidAmount = amount;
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
            const result = (await check.json().catch(() => ({}))) as BillingView & { error?: string; added?: number };
            if (check.ok && result.ok) {
              setBilling(result);
              setStage({
                kind: "confirmed",
                amount: result.added || paidAmount,
                balance: result.credit,
                reference: response.razorpay_payment_id,
                demo: false,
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
              ? "This was a demo checkout. Nothing was charged and no credit was added. Add Razorpay keys to take real payments."
              : `${formatRupees(stage.amount)} has been added to your credit. Razorpay confirmed the payment.`}
          </p>
          <Facts
            rows={[
              { label: stage.demo ? "Credit (demo)" : "Credit added", value: formatRupees(stage.amount) },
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
      <a className="ck-back" href="/pricing#credit">
        <svg {...icon} width={16} height={16}>
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        Back to Pricing
      </a>

      {needsSignIn ? (
        <section className="ck-card ck-signin" role="status">
          <h1>Add credit</h1>
          <p>Sign in as admin to add credit.</p>
          <a className="ck-btn ck-btn-primary" href="/admin/login?next=/checkout">
            Sign in
          </a>
        </section>
      ) : loadError ? (
        <p className="error" role="alert">
          {loadError}
        </p>
      ) : !billing ? (
        <p className="help">Loading checkout…</p>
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
                <div>
                  <dt>Fees and taxes</dt>
                  <dd>None added</dd>
                </div>
                <div className="ck-total">
                  <dt>Total to pay</dt>
                  <dd>{valid ? formatRupees(amount) : "—"}</dd>
                </div>
              </dl>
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
                  <p>{payments?.problem ?? "No payment is taken and no real credit is added. Add Razorpay keys to enable real payments."}</p>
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
                  `Continue to Razorpay${valid ? ` · ${formatRupees(amount)}` : ""}`
                )}
              </button>
              <a className="ck-btn ck-btn-secondary" href="/pricing#credit">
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
