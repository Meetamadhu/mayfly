"use client";

import { useEffect, useRef, useState } from "react";
import { MayflyMark } from "@/components/admin-header";
import { LandingFooter } from "@/components/landing";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  HOURLY_RATES,
  estimateBill,
  formatRupees,
  overLimits,
  planLines,
  type MonthBill,
  type Plan,
  type PlanId,
  type PlanUsage,
} from "@/lib/plans";
import { PREVIEW_SIZES, SIZE_INFO, type PreviewSize } from "@/lib/sizes";

/**
 * Pricing: usage-based plans (Sandbox, Pay as you go, Enterprise), what this month has cost so far, the rates by
 * size and a calculator. With Razorpay set up, starting Pay as you go opens Checkout (starting credit + paid plan).
 * Sandbox and Enterprise still switch without a card. Everyone else sees the plans and is asked to sign in.
 */

type Overview = {
  current: { id: PlanId; since: string | null; chosen: boolean; demo?: boolean };
  plans: Plan[];
  usage: PlanUsage;
  bill: MonthBill;
  payments?: { enabled: boolean; mode: "test" | "live" | null; planStartCredit: number; problem?: string | null };
};

/** Hours in an average month, for "a month always on". */
const MONTH_HOURS = 730;

function day(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function hours(value: number) {
  if (value <= 0) return "0 h";
  if (value < 10) return `${value.toFixed(1).replace(/\.0$/, "")} h`;
  return `${Math.round(value).toLocaleString("en-IN")} h`;
}

function Meter({ label, used, limit, unit = "" }: { label: string; used: number; limit: number | null; unit?: string }) {
  const share = limit === null ? 0 : Math.min(1, used / Math.max(1, limit));
  const over = limit !== null && used > limit;
  const full = limit !== null && used >= limit;
  const shown = unit ? hours(used) : String(used);
  return (
    <div className="pr-meter" data-state={over ? "over" : full ? "full" : undefined}>
      <div className="pr-meter-top">
        <span>{label}</span>
        <strong>{limit === null ? `${shown} · no limit` : `${shown} of ${unit ? hours(limit) : limit}`}</strong>
      </div>
      <span className="pr-meter-bar" aria-hidden="true">
        <span style={{ width: `${limit === null ? 0 : Math.max(share * 100, used ? 3 : 0)}%` }} />
      </span>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="pr-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

function Tick() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** A number input with a slider beside it, kept in step. */
function Amount(props: { id: string; label: string; hint: string; value: number; min: number; max: number; step: number; suffix: string; onChange: (value: number) => void }) {
  const { id, label, hint, value, min, max, step, suffix, onChange } = props;
  const set = (raw: string) => {
    const n = Number(raw);
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
  };
  return (
    <div className="pc-field">
      <label htmlFor={id}>{label}</label>
      <p className="pc-hint">{hint}</p>
      <div className="pc-amount">
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => set(e.target.value)} />
        <span className="pc-number">
          <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} />
          <span>{suffix}</span>
        </span>
      </div>
    </div>
  );
}

type BillingView = {
  ok: boolean;
  payments: { enabled: boolean; mode: "test" | "live" | null; keyId?: string; webhook?: boolean; problem?: string | null };
  plan: PlanId;
  credit: number;
  credited: number;
  spent: number;
  topUps: number[];
  min: number;
  max: number;
  orders: { id: string; amount: number; mode: "test" | "live"; paidAt?: string; paymentId?: string }[];
};

type CheckoutResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayInstance = { open: () => void; on: (event: string, cb: (resp: { error?: { description?: string } }) => void) => void };
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

/** Razorpay's Checkout script, loaded only when someone pays. */
function loadCheckout(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/** Square logo shown in Razorpay Checkout (left brand panel). Absolute URL required. */
function checkoutLogoUrl() {
  return `${window.location.origin}/icons/icon-512.png`;
}

/**
 * Prepaid credit (admins): what's left, and adding more through Razorpay Checkout. The amount and the order come
 * from Mayfly's server, and the server checks Razorpay's signature before any credit is added.
 */
function CreditPanel({ onChanged }: { onChanged: () => void }) {
  const [billing, setBilling] = useState<BillingView | null>(null);
  const [amount, setAmount] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error" | "cancel"; text: string } | null>(null);

  async function refresh() {
    const res = await fetch("/api/billing", { credentials: "include", cache: "no-store" });
    if (res.ok) setBilling((await res.json()) as BillingView);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function pay() {
    if (!billing) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/billing/orders", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; checkout?: { key: string; orderId: string; amount: number; currency: string; name: string; description: string } };
      if (!res.ok || !body.ok || !body.checkout) {
        setMessage({ tone: "error", text: body.error ?? "The payment couldn't start. Try again." });
        setBusy(false);
        return;
      }
      if (!(await loadCheckout()) || !window.Razorpay) {
        setMessage({ tone: "error", text: "Razorpay's payment window didn't load. Check the connection, or turn off anything blocking checkout.razorpay.com." });
        setBusy(false);
        return;
      }
      const c = body.checkout;
      const rzp = new window.Razorpay({
        key: c.key,
        amount: c.amount,
        currency: c.currency,
        name: c.name,
        description: c.description,
        image: checkoutLogoUrl(),
        order_id: c.orderId,
        theme: { color: "#0e5f52" },
        modal: {
          ondismiss: () => {
            setBusy(false);
            setMessage({ tone: "cancel", text: "Payment cancelled. No credit was added." });
          },
        },
        handler: async (response: CheckoutResponse) => {
          const check = await fetch("/api/billing/verify", {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(response),
          });
          const result = (await check.json().catch(() => ({}))) as BillingView & { error?: string; added?: number };
          if (check.ok && result.ok) {
            setBilling(result);
            setMessage({ tone: "ok", text: `Payment received: ${formatRupees(result.added || amount)} added to your credit.` });
            onChanged();
          } else {
            setMessage({ tone: "error", text: result.error ?? "The payment couldn't be confirmed. If money left your account, it will show here once Razorpay confirms it." });
          }
          setBusy(false);
        },
      });
      rzp.on("payment.failed", (resp) => {
        const detail = (resp.error?.description ?? "").toLowerCase();
        const upiHint =
          detail.includes("upi") || detail.includes("vpa") || detail.includes("not available")
            ? " In test mode skip PhonePe/GPay (often not available) — use Enter UPI ID → success@razorpay, or a test card."
            : "";
        setMessage({
          tone: "error",
          text: `Payment failed: ${resp.error?.description ?? "try again or use another method"}.${upiHint}`,
        });
      });
      rzp.open();
    } catch {
      setMessage({ tone: "error", text: "Mayfly couldn't be reached. Check the connection and try again." });
      setBusy(false);
    }
  }

  if (!billing) return null;
  const { payments } = billing;
  const low = billing.credit <= 0;
  const valid = Number.isInteger(amount) && amount >= billing.min && amount <= billing.max;

  return (
    <section className="board-rail-card pay" id="credit" aria-labelledby="pay-title">
      <div className="pay-head">
        <div>
          <p className="pay-kicker">Billing</p>
          <h2 id="pay-title">Prepaid credit</h2>
          <p className="help">Pay as you go takes awake time from this credit. When it runs out, new previews wait; running ones carry on.</p>
        </div>
        {payments.mode ? (
          <span className="pay-mode" data-mode={payments.mode}>
            {payments.mode === "test" ? "Test mode · no real money" : "Live payments"}
          </span>
        ) : null}
      </div>

      {!payments.enabled ? (
        <div className="pay-setup">
          <strong>Payments aren&apos;t set up yet</strong>
          <p>
            {payments.problem ??
              "Add Razorpay test keys to the server's .env.local (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET), then restart Mayfly. Until then, credit isn't needed and Pay as you go stays demo pricing."}
          </p>
        </div>
      ) : (
        <div className="pay-body">
          <div className="pay-balance" data-low={low ? "1" : undefined}>
            <span className="pay-balance-label">Credit left</span>
            <strong className="pay-balance-amount">
              {billing.credit < 0 ? `-${formatRupees(-billing.credit)}` : formatRupees(billing.credit)}
            </strong>
            <dl className="pay-balance-meta">
              <div>
                <dt>Added</dt>
                <dd>{formatRupees(billing.credited)}</dd>
              </div>
              <div>
                <dt>Used</dt>
                <dd>{formatRupees(billing.spent)}</dd>
              </div>
            </dl>
            {billing.plan !== "payg" ? <p className="pay-balance-note">Only Pay as you go uses credit</p> : null}
          </div>
          <div className="pay-add">
            <span className="pay-add-label" id="pay-amount-label">
              Add credit
            </span>
            <div className="pay-chips" role="radiogroup" aria-labelledby="pay-amount-label">
              {billing.topUps.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={amount === value}
                  className="pay-chip"
                  onClick={() => setAmount(value)}
                >
                  {formatRupees(value)}
                </button>
              ))}
            </div>
            <label className="pay-own">
              <span>Or enter an amount</span>
              <span className="pay-own-field">
                <span aria-hidden="true">₹</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={billing.min}
                  max={billing.max}
                  step={1}
                  value={amount}
                  onChange={(e) => setAmount(Math.round(Number(e.target.value) || 0))}
                />
              </span>
            </label>
            <button type="button" className="np-primary pay-go" disabled={busy || !valid} onClick={() => void pay()}>
              {busy ? "Waiting for payment…" : `Pay ${valid ? formatRupees(amount) : ""} with Razorpay`}
            </button>
            <p className="help pay-small">
              {valid ? "UPI, cards, net banking and wallets." : `Between ${formatRupees(billing.min)} and ₹${billing.max.toLocaleString("en-IN")}.`}
            </p>
            {payments.mode === "test" ? (
              <div className="pay-test-upi" role="note">
                <p>
                  <strong>Test mode</strong> — PhonePe / GPay / QR often show <em>not available</em>; that is normal.
                </p>
                <p>
                  <strong>Card:</strong> <code>4100 2800 0000 1007</code> (Visa) or <code>5555 5100 0008 1006</code> (Mastercard) —
                  any future expiry, any CVV.
                </p>
                <p>
                  <strong>UPI:</strong> Enter UPI ID → <code>success@razorpay</code>
                </p>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {message ? (
        <p
          className={message.tone === "ok" ? "notice" : message.tone === "cancel" ? "pay-cancel" : "error"}
          role={message.tone === "ok" || message.tone === "cancel" ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}

      {billing.orders.length ? (
        <div className="pay-history">
          <h3>Recent payments</h3>
          <ul>
            {billing.orders.map((order) => (
              <li key={order.id}>
                <span className="pay-history-date">{order.paidAt ? day(order.paidAt) : "—"}</span>
                <strong className="pay-history-amount">{formatRupees(order.amount)}</strong>
                <span className="pay-ref">{order.paymentId ?? order.id}</span>
                {order.mode === "test" ? (
                  <span className="pay-mode" data-mode="test">
                    Test
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Calculator() {
  const [pullRequests, setPullRequests] = useState(40);
  const [size, setSize] = useState<PreviewSize>("standard");
  const [hoursAwake, setHoursAwake] = useState(3);
  const [daysOpen, setDaysOpen] = useState(4);
  const est = estimateBill({ pullRequests, size, hoursAwake, daysOpen });
  const share = est.alwaysOn > 0 ? est.mayfly / est.alwaysOn : 0;
  const percent = est.alwaysOn > 0 ? Math.round((est.saving / est.alwaysOn) * 100) : 0;

  return (
    <section className="board-rail-card pc" id="calculator" aria-labelledby="pc-title">
      <div className="pc-inputs">
        <h2 id="pc-title">Estimate your bill</h2>
        <p className="help">Pay as you go, for a month of pull requests. Change the numbers to match your team.</p>
        <Amount id="pc-prs" label="Pull requests a month" hint="Each one gets its own preview." value={pullRequests} min={1} max={500} step={1} suffix="PRs" onChange={setPullRequests} />
        <div className="pc-field">
          <span className="pc-label" id="pc-size-label">
            Preview size
          </span>
          <div className="pc-sizes" role="radiogroup" aria-labelledby="pc-size-label">
            {PREVIEW_SIZES.map((choice) => (
              <button key={choice} type="button" role="radio" aria-checked={size === choice} className="pc-size" onClick={() => setSize(choice)}>
                <strong>{SIZE_INFO[choice].label}</strong>
                <span>{formatRupees(HOURLY_RATES[choice])}/hr</span>
              </button>
            ))}
          </div>
        </div>
        <Amount
          id="pc-awake"
          label="Hours each preview is awake"
          hint="In total, while people review it. Mayfly puts it to sleep the rest of the time."
          value={hoursAwake}
          min={0.5}
          max={48}
          step={0.5}
          suffix="hours"
          onChange={setHoursAwake}
        />
        <Amount id="pc-days" label="Days each pull request stays open" hint="Only used to compare with previews that never sleep." value={daysOpen} min={1} max={30} step={1} suffix="days" onChange={setDaysOpen} />
      </div>

      <div className="pc-result" aria-live="polite">
        <span className="pc-result-label">With Mayfly, Pay as you go</span>
        <strong className="pc-total">{formatRupees(est.mayfly)}</strong>
        <span className="pc-result-sub">a month · {hours(est.awakeHours)} awake</span>

        <div className="pc-compare" role="img" aria-label={`Mayfly ${formatRupees(est.mayfly)} against ${formatRupees(est.alwaysOn)} if previews never slept.`}>
          <div className="pc-row">
            <span>Mayfly</span>
            <span className="pc-track">
              <span className="pc-fill" data-kind="mayfly" style={{ width: `${Math.max(share * 100, est.mayfly > 0 ? 1.5 : 0)}%` }} />
            </span>
            <span className="pc-amount-out">{formatRupees(est.mayfly)}</span>
          </div>
          <div className="pc-row">
            <span>Never sleeping</span>
            <span className="pc-track">
              <span className="pc-fill" data-kind="always" style={{ width: est.alwaysOn > 0 ? "100%" : "0%" }} />
            </span>
            <span className="pc-amount-out">{formatRupees(est.alwaysOn)}</span>
          </div>
        </div>

        <p className="pc-saving">
          You save <strong>{formatRupees(est.saving)}</strong> a month{percent > 0 ? ` (${percent}%)` : ""} because previews sleep when nobody is looking.
        </p>
        <p className="pc-fit" data-fit={est.fitsSandbox ? "1" : undefined}>
          {est.fitsSandbox
            ? `This fits the free Sandbox: ${hours(est.standardHours)} of its 30 hours a month (it runs 2 previews at a time).`
            : size === "large"
              ? "Large previews need Pay as you go."
              : `That's ${hours(est.standardHours)} at Standard size, past the Sandbox's 30 free hours.`}
        </p>
      </div>
    </section>
  );
}

export function PricingPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  async function reload() {
    const res = await fetch("/api/plan", { cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as Overview & { ok?: boolean };
    if (res.ok && body.ok) setData(body);
  }

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    void (async () => {
      const [plan, session] = await Promise.all([
        fetch("/api/plan", { cache: "no-store" }).then(async (res) => ({ ok: res.ok, body: (await res.json().catch(() => ({}))) as Overview & { ok?: boolean } })),
        fetch("/api/admin/session", { credentials: "include", cache: "no-store" })
          .then((res) => res.json() as Promise<{ signedIn?: boolean }>)
          .catch(() => ({ signedIn: false })),
      ]);
      setSignedIn(Boolean(session.signedIn));
      if (!plan.ok || !plan.body.ok) {
        setError("Plans didn't load. Refresh the page to try again.");
        return;
      }
      setData(plan.body);
    })();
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

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (picked && !dialog.open) dialog.showModal();
    if (!picked && dialog.open) dialog.close();
  }, [picked]);

  async function confirm() {
    if (!picked) return;
    setBusy(true);
    setCheckoutError(null);
    const needsPay = picked.id === "payg" && Boolean(data?.payments?.enabled);
    try {
      if (needsPay) {
        const res = await fetch("/api/billing/orders", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ purpose: "plan", plan: "payg" }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          checkout?: { key: string; orderId: string; amount: number; currency: string; name: string; description: string };
        };
        if (res.status === 401) {
          setCheckoutError("You've been signed out. Sign in again to change the plan.");
          setBusy(false);
          return;
        }
        if (!res.ok || !body.ok || !body.checkout) {
          setCheckoutError(body.error || "The payment couldn't start. Try again.");
          setBusy(false);
          return;
        }
        if (!(await loadCheckout()) || !window.Razorpay) {
          setCheckoutError("Razorpay's payment window didn't load. Check the connection, or turn off anything blocking checkout.razorpay.com.");
          setBusy(false);
          return;
        }
        const c = body.checkout;
        const rzp = new window.Razorpay({
          key: c.key,
          amount: c.amount,
          currency: c.currency,
          name: c.name,
          description: c.description,
          image: checkoutLogoUrl(),
          order_id: c.orderId,
          theme: { color: "#0e5f52" },
          modal: {
            ondismiss: () => {
              setBusy(false);
              setCheckoutError("Payment cancelled. The plan wasn't changed.");
            },
          },
          handler: async (response: CheckoutResponse) => {
            const check = await fetch("/api/billing/verify", {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(response),
            });
            const result = (await check.json().catch(() => ({}))) as { ok?: boolean; error?: string; added?: number };
            if (check.ok && result.ok) {
              await reload();
              setNotice(`You're on Pay as you go. ${formatRupees(result.added || data?.payments?.planStartCredit || 500)} added to credit.`);
              setPicked(null);
            } else {
              setCheckoutError(result.error ?? "The payment couldn't be confirmed. If money left your account, credit will show once Razorpay confirms it.");
            }
            setBusy(false);
          },
        });
        rzp.on("payment.failed", (resp) => {
          const detail = (resp.error?.description ?? "").toLowerCase();
          const upiHint =
            detail.includes("upi") || detail.includes("vpa") || detail.includes("not available")
              ? " In test mode skip PhonePe/GPay (often not available) — use Enter UPI ID → success@razorpay, or a test card."
              : "";
          setCheckoutError(`Payment failed: ${resp.error?.description ?? "try again or use another method"}.${upiHint}`);
          setBusy(false);
        });
        rzp.open();
        return;
      }

      const res = await fetch("/api/plan", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan: picked.id }),
      });
      const body = (await res.json().catch(() => ({}))) as Overview & { ok?: boolean; error?: string; code?: string; amount?: number };
      if (res.status === 401) {
        setCheckoutError("You've been signed out. Sign in again to change the plan.");
        return;
      }
      if (res.status === 402 || body.code === "payment_required") {
        setCheckoutError(body.error || "This plan needs a Razorpay payment.");
        return;
      }
      if (!res.ok || !body.ok) {
        setCheckoutError(body.error || "The plan didn't change. Try again.");
        return;
      }
      setData(body);
      setNotice(`You're on ${picked.name} now.`);
      setPicked(null);
    } catch {
      setCheckoutError("Mayfly couldn't be reached. Check the connection and try again.");
    } finally {
      if (!needsPay) setBusy(false);
    }
  }

  const current = data?.plans.find((plan) => plan.id === data.current.id) ?? null;
  const order = (id: PlanId) => data?.plans.findIndex((plan) => plan.id === id) ?? 0;
  const warnings = picked && data ? overLimits(picked, data.usage) : [];
  const lede = data?.payments?.enabled
    ? " Pay as you go starts with a Razorpay payment that adds prepaid credit; Sandbox and Enterprise still switch without a card."
    : " Without Razorpay keys, plan changes are a demo checkout and nothing is charged.";

  return (
    <main className="lp pr-site">
      <header className="lp-nav">
        <div className="lp-nav-inner">
          <a className="lp-brand" href="/" aria-label="Mayfly home">
            <MayflyMark className="lp-brand-mark" />
            <span>mayfly</span>
          </a>
          <div className="lp-nav-actions">
            <ThemeToggle theme={theme} onChange={chooseTheme} />
            <a className="lp-nav-contact" href="/contact">
              <svg className="lp-nav-contact-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M3.5 6.5 12 13l8.5-6.5" />
              </svg>
              <span className="lp-nav-contact-label">Contact us</span>
            </a>
            <a className="lp-signin" href={signedIn ? "/admin" : "/admin/login?next=/pricing"}>
              {signedIn ? "Admin" : "Sign in"}
            </a>
            <a className="lp-btn" href="/board">
              <span className="lp-label-long">Open dashboard</span>
              <span className="lp-label-short">Dashboard</span>
            </a>
          </div>
        </div>
      </header>

      <section className="pr-hero" aria-labelledby="pr-title">
        <div className="pr-hero-inner">
          <h1 id="pr-title">Pricing</h1>
          <p>
            You pay for the hours a preview is awake, billed by the second. Asleep previews are free.
            {lede}
          </p>
        </div>
      </section>

      <div className="pr-site-wrap pr-page">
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
          error ? null : <p className="help">Loading plans…</p>
        ) : (
          <>
            {current ? (
              <section className="board-rail-card pr-now" aria-label="Your plan this month">
                <div className="pr-now-name">
                  <span className="help">Your plan</span>
                  <strong>{current.name}</strong>
                  <span className="help">{data.current.since ? `Since ${day(data.current.since)}` : "The starting plan"}</span>
                </div>
                {current.freeHours !== null ? (
                  <>
                    <Meter label="Awake hours this month" used={data.usage.standardHours} limit={current.freeHours} unit="h" />
                    <Meter label="Previews running" used={data.usage.previews} limit={current.maxPreviews} />
                  </>
                ) : current.billed ? (
                  <>
                    <Stat label="This month so far" value={formatRupees(data.bill.amount ?? 0)} note={`${hours(data.usage.standardHours)} awake at Standard rate`} />
                    <Stat label="At this rate, by month end" value={formatRupees(data.bill.projected ?? 0)} note={`${data.usage.previews} ${data.usage.previews === 1 ? "preview" : "previews"} running now`} />
                  </>
                ) : (
                  <>
                    <Stat label="This month so far" value="Custom rates" note={`${hours(data.usage.standardHours)} awake at Standard rate`} />
                    <Stat label="Previews running" value={String(data.usage.previews)} note={`${data.usage.repositories} ${data.usage.repositories === 1 ? "repository" : "repositories"}`} />
                  </>
                )}
              </section>
            ) : null}

            {signedIn ? <CreditPanel onChanged={() => void reload()} /> : null}

            <ul className="pr-grid">
              {data.plans.map((plan) => {
                const isCurrent = plan.id === data.current.id;
                const up = order(plan.id) > order(data.current.id);
                return (
                  <li key={plan.id} className="pr-card" data-plan={plan.id} data-current={isCurrent ? "1" : undefined}>
                    <div className="pr-card-head">
                      <h2>{plan.name}</h2>
                      {isCurrent ? <span className="pr-tag">Your plan</span> : null}
                    </div>
                    <p className="pr-price">
                      <strong>{plan.price}</strong>
                      <span>{plan.per}</span>
                    </p>
                    <p className="pr-blurb">{plan.blurb}</p>
                    <ul className="pr-lines">
                      {planLines(plan).map((line) => (
                        <li key={line}>
                          <Tick />
                          {line}
                        </li>
                      ))}
                    </ul>
                    <div className="pr-card-foot">
                      {isCurrent ? (
                        <button type="button" className="np-secondary pr-pick" disabled>
                          Current plan
                        </button>
                      ) : signedIn ? (
                        <button
                          type="button"
                          className={`${up ? "np-primary" : "np-secondary"} pr-pick`}
                          onClick={() => {
                            setCheckoutError(null);
                            setNotice(null);
                            setPicked(plan);
                          }}
                        >
                          {plan.id === "enterprise" ? "Switch to Enterprise" : up ? `Upgrade to ${plan.name}` : `Switch to ${plan.name}`}
                        </button>
                      ) : (
                        <a className="np-secondary pr-pick" href="/admin/login?next=/pricing">
                          Sign in to change plan
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            <section className="board-rail-card pr-rates" aria-labelledby="pr-rates-title">
              <h2 id="pr-rates-title">Pay as you go rates</h2>
              <p className="help">Billed by the second while a preview is awake, and added up at the end of the month. The Sandbox counts its free hours the same way: a Small hour uses half an hour of them, a Large hour two.</p>
              <div className="pr-table-wrap">
                <table className="pr-table">
                  <thead>
                    <tr>
                      <th scope="col">Size</th>
                      <th scope="col">Good for</th>
                      <th scope="col">Awake</th>
                      <th scope="col">Asleep</th>
                      <th scope="col">Awake all month</th>
                    </tr>
                  </thead>
                  <tbody>
                    {PREVIEW_SIZES.map((size) => (
                      <tr key={size}>
                        <th scope="row">{SIZE_INFO[size].label}</th>
                        <td>{SIZE_INFO[size].text}</td>
                        <td className="pr-num">{formatRupees(HOURLY_RATES[size])}/hr</td>
                        <td className="pr-num">₹0</td>
                        <td className="pr-num">{formatRupees(HOURLY_RATES[size] * MONTH_HOURS)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        <Calculator />

        <p className="help pr-every">
          Every plan: previews sleep when nobody visits and wake on the next visit, a link on each pull request, feedback pins, and previews removed
          when the pull request closes. Plan limits apply when a new preview would start; previews already running are never stopped by a plan change.
        </p>
      </div>

      <LandingFooter signedIn={signedIn} />

      <dialog
        ref={dialogRef}
        className="np pr-checkout"
        aria-labelledby="pr-checkout-title"
        onClose={() => setPicked(null)}
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) setPicked(null);
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current && !busy) setPicked(null);
        }}
      >
        {picked && data ? (
          <div className="np-inner">
            <header className="np-head">
              <div>
                <h2 id="pr-checkout-title">
                  {picked.id === "payg" && data.payments?.enabled ? "Pay with Razorpay" : "Change plan"}
                </h2>
                <p>Change to {picked.name}.</p>
              </div>
              <button type="button" className="ra-close" aria-label="Close" disabled={busy} onClick={() => setPicked(null)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            </header>

            {picked.id === "payg" && data.payments?.enabled ? (
              <p className="pr-demo-note">
                Pay ₹{(data.payments.planStartCredit ?? 500).toLocaleString("en-IN")} through Razorpay to start Pay as you go. The same amount is added as
                prepaid credit. UPI, cards, net banking and wallets.
                {data.payments.mode === "test"
                  ? " Test mode: Card 4100 2800 0000 1007 (any future expiry + CVV), or UPI Enter UPI ID → success@razorpay. PhonePe/GPay may say not available."
                  : ""}
              </p>
            ) : (
              <p className="pr-demo-note">No payment is taken for this switch{data.payments?.enabled ? "" : " (Razorpay isn't set up yet)"}.</p>
            )}

            <dl className="pr-summary">
              <div>
                <dt>Plan</dt>
                <dd>{picked.name}</dd>
              </div>
              <div>
                <dt>Price</dt>
                <dd>
                  {picked.price} {picked.per}
                </dd>
              </div>
              <div>
                <dt>How it&apos;s billed</dt>
                <dd>
                  {picked.billed
                    ? "Awake time, by the second, each month"
                    : picked.freeHours !== null
                      ? `Free, ${picked.freeHours} awake hours a month`
                      : "Agreed with you (demo)"}
                </dd>
              </div>
              <div>
                <dt>Due today</dt>
                <dd>
                  {picked.id === "payg" && data.payments?.enabled
                    ? formatRupees(data.payments.planStartCredit ?? 500)
                    : "₹0"}
                </dd>
              </div>
            </dl>

            {warnings.length ? (
              <div className="pr-warn" role="note">
                <strong>More is running than {picked.name} allows</strong>
                <p>Right now {warnings.join(", and ")}. Running previews keep running; new ones won&apos;t start until you&apos;re within the limits.</p>
              </div>
            ) : null}

            {checkoutError ? (
              <p className="error" role="alert">
                {checkoutError}
              </p>
            ) : null}

            <div className="pr-checkout-foot">
              <button type="button" className="np-secondary" disabled={busy} onClick={() => setPicked(null)}>
                Cancel
              </button>
              <button type="button" className="np-primary" disabled={busy} onClick={() => void confirm()}>
                {busy
                  ? picked.id === "payg" && data.payments?.enabled
                    ? "Waiting for payment…"
                    : "Changing plan…"
                  : picked.id === "payg" && data.payments?.enabled
                    ? `Pay ${formatRupees(data.payments.planStartCredit ?? 500)} · start ${picked.name}`
                    : `Change to ${picked.name}`}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </main>
  );
}
