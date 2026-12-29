"use client";

import { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/app-shell";
import {
  HOURLY_RATES,
  PLAN_IDS,
  PLANS,
  USD_RUPEES,
  approxUsd,
  estimateBill,
  formatRupees,
  overLimits,
  planCardPrice,
  type MonthBill,
  type Plan,
  type PlanId,
  type PlanUsage,
} from "@/lib/plans";
import { PREVIEW_SIZES, SIZE_INFO, type PreviewSize } from "@/lib/sizes";
import { trackPurchase, type Purchase } from "@/lib/analytics-events";
import { PlanCardDetails } from "@/components/plan-card";

/**
 * Pricing: usage-based plans (Sandbox, Pay as you go, Enterprise), what this month has cost so far, the rates by
 * size and a calculator. With Razorpay set up, starting Pay as you go opens Checkout (starting credit + paid plan).
 * Sandbox needs no card, and Enterprise is set up by the Mayfly team. Everyone else sees the plans and is asked to sign in.
 */

type Payments = { enabled: boolean; mode: "test" | "live" | null; planStartCredit: number; problem?: string | null };

type Overview = {
  current: { id: PlanId; since: string | null; chosen: boolean; demo?: boolean };
  plans: Plan[];
  usage: PlanUsage;
  bill: MonthBill;
  payments?: Payments;
};

type Session = { signedIn?: boolean; admin?: boolean; team?: { role: "owner" | "admin" | "member" } };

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
        <Amount id="pc-days" label="Days each pull request stays open" hint="Only used to compare with keeping previews awake the whole time." value={daysOpen} min={1} max={30} step={1} suffix="days" onChange={setDaysOpen} />
      </div>

      <div className="pc-result" aria-live="polite">
        <span className="pc-result-label">With Mayfly, Pay as you go</span>
        <strong className="pc-total">{formatRupees(est.mayfly)}</strong>
        <span className="pc-result-sub">a month · {hours(est.awakeHours)} awake</span>

        <div className="pc-compare" role="img" aria-label={`Mayfly ${formatRupees(est.mayfly)} against ${formatRupees(est.alwaysOn)} if the same previews stayed awake the whole time at the same rate.`}>
          <div className="pc-row">
            <span>Mayfly</span>
            <span className="pc-track">
              <span className="pc-fill" data-kind="mayfly" style={{ width: `${Math.max(share * 100, est.mayfly > 0 ? 1.5 : 0)}%` }} />
            </span>
            <span className="pc-amount-out">{formatRupees(est.mayfly)}</span>
          </div>
          <div className="pc-row">
            <span>Always awake</span>
            <span className="pc-track">
              <span className="pc-fill" data-kind="always" style={{ width: est.alwaysOn > 0 ? "100%" : "0%" }} />
            </span>
            <span className="pc-amount-out">{formatRupees(est.alwaysOn)}</span>
          </div>
        </div>

        <p className="pc-saving">
          {est.saving > 0 ? (
            <>
              Sleeping cuts <strong>{percent}%</strong> of the running time. &quot;Always awake&quot; is hypothetical: the same previews kept awake the whole time at Mayfly&apos;s rate. It isn&apos;t another provider&apos;s price.
            </>
          ) : (
            "No time saved with these numbers: each preview is awake the whole time it's open."
          )}
        </p>
        {est.cappedHours !== null ? (
          <p className="pc-fit">
            A preview open for {daysOpen === 1 ? "1 day" : `${daysOpen} days`} can be awake for {est.cappedHours} hours at most, so this counts {est.cappedHours}, not {hoursAwake}.
          </p>
        ) : null}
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

export function PricingPage({ payments: initialPayments, specs }: { payments: Payments; specs: Record<PreviewSize, string> }) {
  const [data, setData] = useState<Overview | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [isUser, setIsUser] = useState(false);
  /** In someone else's team: the owner chooses and pays for the plan, and the server refuses anyone else. */
  const [inTeam, setInTeam] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** True while the plan dialog is closed so Razorpay's window can sit on top. Closing a modal dialog otherwise clears the plan. */
  const payOpen = useRef(false);
  /** "done" once Razorpay confirms, "failed" once it reports a failure, so closing its window doesn't say the payment was cancelled. */
  const payResult = useRef<"open" | "done" | "failed">("open");

  async function reload() {
    const res = await fetch("/api/plan", { cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as Overview & { ok?: boolean };
    if (res.ok && body.ok) setData(body);
  }

  useEffect(() => {
    void (async () => {
      const [plan, session] = await Promise.all([
        fetch("/api/plan", { cache: "no-store" }).then(async (res) => ({ ok: res.ok, body: (await res.json().catch(() => ({}))) as Overview & { ok?: boolean } })),
        // A signed-in user manages their own plan and credit; an admin the server's.
        fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
          .then((res) => res.json() as Promise<Session>)
          .catch((): Session => ({ signedIn: false, admin: false })),
      ]);
      setSignedIn(Boolean(session.signedIn || session.admin));
      setIsUser(Boolean(session.signedIn));
      setInTeam(Boolean(session.team && session.team.role !== "owner"));
      if (!plan.ok || !plan.body.ok) {
        setError("Your plan didn't load. Refresh the page to try again.");
        return;
      }
      setData(plan.body);
    })();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (picked && !dialog.open && !payOpen.current) dialog.showModal();
    if (!picked && dialog.open) dialog.close();
  }, [picked]);

  /** Drop the plan dialog out of the top layer so Razorpay's window, which is not a dialog, can be used. */
  function revealCheckout() {
    payOpen.current = true;
    payResult.current = "open";
    dialogRef.current?.close();
  }

  /** Bring the plan dialog back after Razorpay closes without a confirmed payment. */
  function returnToCheckout() {
    payOpen.current = false;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }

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
              if (payResult.current === "done") {
                payOpen.current = false;
                return;
              }
              if (payResult.current !== "failed") setCheckoutError("Payment cancelled. The plan wasn't changed.");
              payResult.current = "open";
              returnToCheckout();
            },
          },
          handler: async (response: CheckoutResponse) => {
            payResult.current = "done";
            const check = await fetch("/api/billing/verify", {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(response),
            });
            const result = (await check.json().catch(() => ({}))) as { ok?: boolean; error?: string; added?: number; purchase?: Purchase };
            if (check.ok && result.ok) {
              if (result.purchase) trackPurchase(result.purchase.transactionId, result.purchase.value);
              await reload();
              setNotice(`You're on Pay as you go. ${formatRupees(result.added || data?.payments?.planStartCredit || 500)} added to credit.`);
              payOpen.current = false;
              setPicked(null);
            } else {
              payResult.current = "failed";
              setCheckoutError(result.error ?? "The payment couldn't be confirmed. If money left your account, credit will show once Razorpay confirms it.");
              returnToCheckout();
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
          payResult.current = "failed";
          setCheckoutError(`Payment failed: ${resp.error?.description ?? "try again or use another method"}.${upiHint}`);
          setBusy(false);
        });
        revealCheckout();
        try {
          rzp.open();
        } catch {
          payOpen.current = false;
          setBusy(false);
          setCheckoutError("Razorpay's payment window didn't open. Try again.");
          returnToCheckout();
        }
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

  async function signOut() {
    await fetch("/api/admin/session", { method: "DELETE", credentials: "include" });
    setSignedIn(false);
    window.location.assign("/signin?tab=admin");
  }

  // The plans and prices are the same for everyone, so they show before /api/plan answers with this account's own.
  const plans = data?.plans ?? PLAN_IDS.map((id) => PLANS[id]);
  const payments = data?.payments ?? initialPayments;
  const current = data?.plans.find((plan) => plan.id === data.current.id) ?? null;
  const order = (id: PlanId) => plans.findIndex((plan) => plan.id === id);
  const warnings = picked && data ? overLimits(picked, data.usage) : [];

  return (
    <AppShell active="pricing" onSignOut={signOut}>
      <div className="pr-page ws-in-shell">
        {/* The same page header as the other website pages. */}
        <header className="ws-hero pr-ws-hero">
          <div className="ws-hero-inner">
            <p className="lp-kicker ws-kicker">Plans</p>
            <h1>Pricing</h1>
            <p className="ws-lede">You pay for the hours a preview is awake, billed by the second. Asleep previews are free.</p>
          </div>
        </header>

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

        {data && isUser && current ? (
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

        <ul className="pr-grid">
          {plans.map((plan) => {
            const isCurrent = isUser && plan.id === data?.current.id;
            const featured = plan.id === "payg" && !isCurrent;
            const up = data !== null && order(plan.id) > order(data.current.id);
            // Pay as you go picked (or moved from the server) before payments were set up still needs its first payment.
            const unpaid = isCurrent && plan.id === "payg" && payments.enabled && data?.current.demo !== false;
            return (
              <li key={plan.id} className="pr-card" data-plan={plan.id} data-current={isCurrent ? "1" : undefined} data-featured={featured ? "1" : undefined}>
                <PlanCardDetails plan={plan} lines badge={isCurrent ? "Your plan" : null} />
                <div className="pr-card-foot">
                  {isCurrent && !(unpaid && !inTeam) ? (
                    <button type="button" className="np-secondary pr-pick" disabled>
                      Current plan
                    </button>
                  ) : signedIn && isUser && plan.id === "enterprise" ? (
                    <a className="np-secondary pr-pick" href="/contact">
                      Talk to us about Enterprise
                    </a>
                  ) : signedIn && isUser && inTeam ? (
                    <p className="help">Your team owner chooses the plan.</p>
                  ) : signedIn && isUser ? (
                    <button
                      type="button"
                      disabled={!data}
                      className={`${up || unpaid ? "np-primary" : "np-secondary"} pr-pick`}
                      onClick={() => {
                        setCheckoutError(null);
                        setNotice(null);
                        setPicked(plan);
                      }}
                    >
                      {unpaid ? `Start ${plan.name}` : plan.id === "enterprise" ? "Switch to Enterprise" : up ? `Upgrade to ${plan.name}` : `Switch to ${plan.name}`}
                    </button>
                  ) : signedIn ? (
                    <p className="help">Chosen on each client account.</p>
                  ) : plan.id === "enterprise" ? (
                    <a className="np-secondary pr-pick" href="/contact?topic=sales">
                      Contact sales
                    </a>
                  ) : plan.id === "payg" ? (
                    <a className="np-primary pr-pick" href="/signin?tab=signup&next=/pricing">
                      Sign up for {plan.name}
                    </a>
                  ) : (
                    <a className="np-secondary pr-pick" href="/signin?tab=signup">
                      Start free
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {payments.enabled && payments.mode === "test" ? (
          <p className="help pr-test-note">
            <strong>Payments are in test mode.</strong> No real money is taken.
          </p>
        ) : null}

        <p className="pr-fit-note">
          <strong>Best fit:</strong> small and mid-size teams on GitHub, where developers, reviewers and team leads all need to see the change. A Dockerfile in the repository is used as it is, and Mayfly writes one for common web apps that don&apos;t have one.
        </p>

        <section className="board-rail-card pr-rates" aria-labelledby="pr-rates-title">
          <h2 id="pr-rates-title">Pay as you go rates</h2>
          <p className="help">Billed by the second while a preview is awake{payments.enabled ? ", and taken from your prepaid credit" : ""}. The Sandbox counts its 30 free hours at Standard size, so a Small hour uses half an hour of them.</p>
          <div className="pr-table-wrap" tabIndex={0} role="region" aria-label="Pay as you go rates, scrollable table">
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
                    <th scope="row">
                      {SIZE_INFO[size].label}
                      <small>{specs[size].replace(/ (MB|GB|CPU)/g, "\u00a0$1")}</small>
                    </th>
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

        <Calculator />

        {/* Good to know: payments, currency and plan rules. Kept out of the page header so it stays short. */}
        <ul className="help pr-every pr-notes">
          <li>
            {signedIn && !isUser
              ? "Each client adds credit and chooses a plan on their own account."
              : payments.enabled
                ? "Pay as you go starts with a Razorpay payment that adds prepaid credit. The Sandbox needs no card, and Enterprise is set up with you."
                : "Payments aren't open yet, so changing plan is free for now and nothing is charged."}
          </li>
          <li>
            Prices are in Indian rupees (₹) and paid through Razorpay. As a comparison only, at ₹{USD_RUPEES} to $1: Small about {approxUsd(HOURLY_RATES.small)},
            Standard about {approxUsd(HOURLY_RATES.standard)} and Large about {approxUsd(HOURLY_RATES.large)} an awake hour. Working in another currency?{" "}
            <a href="/contact">Contact us</a>.
          </li>
          <li>
            Every plan: previews sleep when nobody visits and wake on the next visit, a link on each pull request, feedback pins, and previews removed
            when the pull request closes. Plan limits apply when a new preview would start; previews already running are never stopped by a plan change.
          </li>
        </ul>
      </div>

      <dialog
        ref={dialogRef}
        className="np pr-checkout"
        aria-labelledby="pr-checkout-title"
        onClose={() => {
          if (payOpen.current) return;
          setPicked(null);
        }}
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
                <p>{picked.id === data.current.id ? `Start ${picked.name}.` : `Change to ${picked.name}.`}</p>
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
                  {planCardPrice(picked).from ? "from " : ""}
                  {planCardPrice(picked).amount} {planCardPrice(picked).per}
                </dd>
              </div>
              <div>
                <dt>How it&apos;s billed</dt>
                <dd>
                  {picked.billed
                    ? payments.enabled
                      ? "Awake time, by the second, from your prepaid credit"
                      : "Awake time, by the second"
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
    </AppShell>
  );
}
