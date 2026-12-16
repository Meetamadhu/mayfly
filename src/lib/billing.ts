import { createHmac, timingSafeEqual } from "node:crypto";
import { STANDARD_RATE, type PlanId } from "./plans";

/**
 * Prepaid credit for Pay as you go, paid through Razorpay.
 *
 * Admins add credit (₹1 for test, then ₹500, ₹1,000, ₹2,000 or their own amount). Each awake second on Pay as you go is taken from it
 * at the size's hourly rate. When it runs out, new previews wait until credit is added; running ones carry on.
 *
 * Switching to Pay as you go while Razorpay is set up also goes through Checkout: the payment adds starting credit
 * and records the plan as paid (not a demo switch). Sandbox stays free; Enterprise stays a demo / custom switch.
 *
 * Razorpay is optional. Without keys, Pay as you go stays demo pricing and credit isn't enforced. With test keys
 * (rzp_test_…) payments are simulated: test UPI and cards, no real money. Live keys (rzp_live_…) are refused unless
 * RAZORPAY_ALLOW_LIVE=true, so a key pasted in the wrong place can't start taking real money.
 *
 * Settings (in .env.local, never in the repository):
 *   RAZORPAY_KEY_ID          rzp_test_… (shown to the browser; that's what it's for)
 *   RAZORPAY_KEY_SECRET      server only, signs and checks payments
 *   RAZORPAY_WEBHOOK_SECRET  optional, for /api/webhooks/razorpay (credits a payment even if the tab was closed)
 *   RAZORPAY_ALLOW_LIVE      "true" to allow rzp_live_ keys
 */

/** Amount buttons on Pricing. ₹1 is no longer a button, but MIN stays 1 so a ₹1 test payment can still be typed in. */
export const TOP_UPS = [500, 1000, 2000];
export const MIN_TOP_UP = 1;
export const MAX_TOP_UP = 50000;
/** Credit included when paying to start Pay as you go. */
export const PLAN_START_CREDIT = 1;
/** Warn when credit left is at or below this (0 = off). */
export const DEFAULT_WARN_BELOW = 200;
const KEPT_ORDERS = 100;

export type PaymentMode = "test" | "live";
export type OrderPurpose = "credit" | "plan";

export type BillingOrder = {
  /** Razorpay's order id. */
  id: string;
  /** Rupees. */
  amount: number;
  status: "created" | "paid";
  mode: PaymentMode;
  purpose: OrderPurpose;
  /** Set when purpose is plan. */
  planId?: Extract<PlanId, "payg">;
  createdAt: string;
  paidAt?: string;
  paymentId?: string;
  /** GST invoice number, given to paid live orders once invoices are set up (see invoices.ts). */
  invoiceNo?: string;
  /**
   * A promo code took money off: `amount` is what was paid, `credit` the credit it buys, `promo` the code and
   * `discount` the rupees off (credit - amount). Without a promo, the credit is the amount.
   */
  credit?: number;
  promo?: string;
  discount?: number;
  /** Razorpay refunds of this payment (rupees refunded, and the credit taken back for each). */
  refunds?: OrderRefund[];
};

export type OrderRefund = { id: string; amount: number; credit: number; at: string };

/** The credit an order adds when paid. */
export function creditOf(order: Pick<BillingOrder, "amount" | "credit">) {
  return typeof order.credit === "number" && order.credit > order.amount ? order.credit : order.amount;
}

export type Billing = {
  /** Rupees added through paid orders. */
  credited: number;
  /** Rupees of awake time taken on Pay as you go. */
  spent: number;
  /** Newest first. */
  orders: BillingOrder[];
  /** Warn (and alert once) when credit left is at or below this. 0 = off. */
  warnBelow: number;
  /** Last month key we fired a low-credit alert for, if any. */
  lowNotified?: string | null;
};

export function emptyBilling(): Billing {
  return { credited: 0, spent: 0, orders: [], warnBelow: DEFAULT_WARN_BELOW };
}

export function creditLeft(billing: Billing | undefined) {
  return round2((billing?.credited ?? 0) - (billing?.spent ?? 0));
}

export function warnBelowOf(billing: Billing | undefined) {
  return billing?.warnBelow ?? DEFAULT_WARN_BELOW;
}

export function isCreditLow(billing: Billing | undefined) {
  const floor = warnBelowOf(billing);
  if (floor <= 0) return false;
  return creditLeft(billing) <= floor;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

const money = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

function asPurpose(value: unknown): OrderPurpose {
  return value === "plan" ? "plan" : "credit";
}

/** A saved order's promo fields, only when they add up (credit = amount + discount, with a code). */
function promoOf(o: Partial<BillingOrder>): Pick<BillingOrder, "credit" | "promo" | "discount"> {
  if (!money(o.amount) || !money(o.credit) || !money(o.discount) || typeof o.promo !== "string" || !/^[A-Z0-9_-]{4,24}$/.test(o.promo)) return {};
  if (o.discount <= 0 || Math.abs(o.amount + o.discount - o.credit) > 0.001) return {};
  return { credit: o.credit, promo: o.promo, discount: o.discount };
}

/** Saved refunds, if well formed. */
function refundsOf(value: unknown): Pick<BillingOrder, "refunds"> {
  if (!Array.isArray(value)) return {};
  const refunds = value.filter(
    (r): r is OrderRefund =>
      Boolean(r) && typeof r.id === "string" && /^rfnd_[A-Za-z0-9]{6,40}$/.test(r.id) && money(r.amount) && money(r.credit) && typeof r.at === "string",
  );
  return refunds.length ? { refunds: refunds.map((r) => ({ id: r.id, amount: r.amount, credit: r.credit, at: r.at })) } : {};
}

/** Saved billing if it's well formed; damaged orders are dropped, not loaded. */
export function asBilling(value: unknown): Billing | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Partial<Billing>;
  if (!money(raw.credited) || !money(raw.spent)) return undefined;
  const warnBelow =
    typeof raw.warnBelow === "number" && Number.isInteger(raw.warnBelow) && raw.warnBelow >= 0 && raw.warnBelow <= MAX_TOP_UP
      ? raw.warnBelow
      : DEFAULT_WARN_BELOW;
  const orders: BillingOrder[] = [];
  for (const order of Array.isArray(raw.orders) ? raw.orders : []) {
    if (!order || typeof order !== "object") continue;
    const o = order as Partial<BillingOrder>;
    if (typeof o.id !== "string" || !/^order_[A-Za-z0-9]{6,40}$/.test(o.id)) continue;
    if (!money(o.amount) || (o.status !== "created" && o.status !== "paid") || (o.mode !== "test" && o.mode !== "live")) continue;
    if (typeof o.createdAt !== "string") continue;
    const purpose = asPurpose(o.purpose);
    const planId = purpose === "plan" && o.planId === "payg" ? ("payg" as const) : undefined;
    orders.push({
      id: o.id,
      amount: o.amount,
      status: o.status,
      mode: o.mode,
      purpose,
      ...(planId ? { planId } : {}),
      createdAt: o.createdAt,
      ...(typeof o.paidAt === "string" ? { paidAt: o.paidAt } : {}),
      ...(typeof o.paymentId === "string" && /^pay_[A-Za-z0-9]{6,40}$/.test(o.paymentId) ? { paymentId: o.paymentId } : {}),
      ...(typeof o.invoiceNo === "string" && /^[A-Z0-9-]{1,10}\/\d{4}-\d{2}\/\d{4,6}$/.test(o.invoiceNo) ? { invoiceNo: o.invoiceNo } : {}),
      ...promoOf(o),
      ...refundsOf(o.refunds),
    });
  }
  return {
    credited: raw.credited,
    spent: raw.spent,
    orders: orders.slice(0, KEPT_ORDERS),
    warnBelow,
    ...(typeof raw.lowNotified === "string" || raw.lowNotified === null ? { lowNotified: raw.lowNotified } : {}),
  };
}

/** Take awake time from the credit: `weightedSeconds` are awake seconds weighted by size (Standard = 1). */
export function chargeAwake(billing: Billing | undefined, weightedSeconds: number): Billing {
  const next = billing ? { ...billing, orders: [...billing.orders] } : emptyBilling();
  if (weightedSeconds > 0) next.spent = round2(next.spent + (weightedSeconds / 3600) * STANDARD_RATE);
  return next;
}

/** A whole-rupee amount within the limits, or the reason it isn't. */
export function topUpProblem(amount: unknown): string | null {
  if (typeof amount !== "number" || !Number.isInteger(amount)) return "Enter the amount in whole rupees.";
  if (amount < MIN_TOP_UP) return `The smallest top-up is ₹${MIN_TOP_UP}.`;
  if (amount > MAX_TOP_UP) return `The largest top-up is ₹${MAX_TOP_UP.toLocaleString("en-IN")}.`;
  return null;
}

export function warnBelowProblem(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return "Enter a whole number of rupees (0 to turn warnings off).";
  if (value < 0) return "The warning amount can't be negative.";
  if (value > MAX_TOP_UP) return `Keep the warning at or below ₹${MAX_TOP_UP.toLocaleString("en-IN")}.`;
  return null;
}

export function setWarnBelow(billing: Billing | undefined, warnBelow: number): Billing {
  const next = billing ? { ...billing, orders: [...billing.orders] } : emptyBilling();
  next.warnBelow = warnBelow;
  if (warnBelow <= 0 || creditLeft(next) > warnBelow) next.lowNotified = null;
  return next;
}

/** How long an unpaid order is kept, so a payment Razorpay confirms late (by webhook) is still credited. */
export const UNPAID_ORDER_DAYS = 7;

/** Remember a new order (unpaid ones older than UNPAID_ORDER_DAYS are dropped). */
export function addOrder(billing: Billing | undefined, order: BillingOrder, now = Date.now()): Billing {
  const next = billing ? { ...billing, orders: [...billing.orders] } : emptyBilling();
  const keep = UNPAID_ORDER_DAYS * 24 * 60 * 60 * 1000;
  const kept = next.orders.filter((o) => o.id !== order.id && (o.status === "paid" || now - Date.parse(o.createdAt) < keep));
  next.orders = [order, ...kept].slice(0, KEPT_ORDERS);
  return next;
}

/**
 * Mark one of our orders paid and add its amount to the credit. Safe to call twice (the browser and the webhook
 * both report the same payment): the second call changes nothing. Orders Mayfly didn't create are ignored.
 */
export function markPaid(billing: Billing | undefined, orderId: string, paymentId: string, now = Date.now()) {
  const current = billing ?? emptyBilling();
  const order = current.orders.find((o) => o.id === orderId);
  if (!order) return { billing: current, credited: false, known: false, order: null as BillingOrder | null };
  if (order.status === "paid") return { billing: current, credited: false, known: true, order };
  const paid: BillingOrder = { ...order, status: "paid", paidAt: new Date(now).toISOString(), paymentId };
  const next: Billing = {
    ...current,
    credited: round2(current.credited + creditOf(order)),
    orders: current.orders.map((o) => (o.id === orderId ? paid : o)),
  };
  if (isCreditLow(next) === false) next.lowNotified = null;
  return { billing: next, credited: true, known: true, order: paid };
}

/**
 * Take back the credit a refunded payment bought. A partial refund takes back the same share of the order's credit
 * (a promo's extra credit included). Safe to call twice for the same refund; never takes back more than the order
 * added. Credit already used can't be returned, so credit left may go below zero.
 */
export function markRefunded(
  billing: Billing | undefined,
  refund: { refundId: string; paymentId: string; orderId: string | null; amount: number },
  now = Date.now(),
) {
  const current = billing ?? emptyBilling();
  const order = current.orders.find(
    (o) => o.status === "paid" && (o.paymentId === refund.paymentId || (refund.orderId !== null && o.id === refund.orderId)),
  );
  if (!order) return { billing: current, changed: false, known: false, order: null as BillingOrder | null, credit: 0 };
  const refunds = order.refunds ?? [];
  if (refunds.some((r) => r.id === refund.refundId)) return { billing: current, changed: false, known: true, order, credit: 0 };
  const refundedSoFar = refunds.reduce((sum, r) => sum + r.amount, 0);
  const takenSoFar = refunds.reduce((sum, r) => sum + r.credit, 0);
  const amount = round2(Math.max(0, Math.min(refund.amount, order.amount - refundedSoFar)));
  const full = creditOf(order);
  const credit = round2(
    order.amount > 0 && refundedSoFar + amount >= order.amount ? full - takenSoFar : Math.min(full - takenSoFar, (full * amount) / order.amount),
  );
  const updated: BillingOrder = { ...order, refunds: [...refunds, { id: refund.refundId, amount, credit, at: new Date(now).toISOString() }] };
  const next: Billing = {
    ...current,
    credited: round2(Math.max(0, current.credited - credit)),
    orders: current.orders.map((o) => (o.id === order.id ? updated : o)),
  };
  return { billing: next, changed: true, known: true, order: updated, credit };
}

/** Add credit given for free (a free-credit promo code): no order, no payment, no invoice. */
export function addFreeCredit(billing: Billing | undefined, amount: number): Billing {
  const next = billing ? { ...billing, orders: [...billing.orders] } : emptyBilling();
  next.credited = round2(next.credited + amount);
  if (isCreditLow(next) === false) next.lowNotified = null;
  return next;
}

/** Whether a low-credit alert should fire now (once per dip below the threshold). */
export function lowCreditAlert(billing: Billing | undefined): { fire: boolean; billing: Billing } {
  const current = billing ?? emptyBilling();
  if (!isCreditLow(current)) {
    if (current.lowNotified) return { fire: false, billing: { ...current, lowNotified: null } };
    return { fire: false, billing: current };
  }
  const key = `low:${Math.floor(creditLeft(current))}`;
  if (current.lowNotified === key) return { fire: false, billing: current };
  return { fire: true, billing: { ...current, lowNotified: key } };
}

/** Plain-text receipt for a paid order. */
export function receiptText(order: BillingOrder, creditAfter: number) {
  const when = order.paidAt ? new Date(order.paidAt).toUTCString() : "";
  const what =
    order.purpose === "plan" && order.planId === "payg"
      ? "Pay as you go plan start (includes prepaid credit)"
      : "Prepaid credit top-up";
  return [
    "Mayfly payment receipt",
    "======================",
    `Payment: ${order.paymentId ?? "(pending)"}`,
    `Order:   ${order.id}`,
    `When:    ${when}`,
    `Amount:  ₹${order.amount.toLocaleString("en-IN")}`,
    ...(order.promo && order.discount
      ? [`Promo:   ${order.promo} took ₹${order.discount.toLocaleString("en-IN")} off ₹${creditOf(order).toLocaleString("en-IN")} of credit`]
      : []),
    `Mode:    ${order.mode}`,
    `For:     ${what}`,
    `Credit after this payment: ₹${creditAfter.toLocaleString("en-IN")}`,
    "",
    "Keep this for your records. Refunds are handled in the Razorpay dashboard.",
  ].join("\n");
}

// ---- Razorpay ----

export type RazorpaySettings =
  | { enabled: true; keyId: string; keySecret: string; webhookSecret: string | null; mode: PaymentMode; apiUrl: string }
  | { enabled: false; problem: string | null; mode: PaymentMode | null };

export function razorpaySettings(env: Record<string, string | undefined> = process.env): RazorpaySettings {
  const keyId = (env.RAZORPAY_KEY_ID ?? "").trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET ?? "").trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET ?? "").trim() || null;
  if (!keyId && !keySecret) return { enabled: false, problem: null, mode: null };
  const mode: PaymentMode | null = keyId.startsWith("rzp_test_") ? "test" : keyId.startsWith("rzp_live_") ? "live" : null;
  if (!mode) return { enabled: false, problem: "RAZORPAY_KEY_ID should start with rzp_test_ (or rzp_live_).", mode: null };
  if (!keySecret) return { enabled: false, problem: "RAZORPAY_KEY_SECRET is missing.", mode };
  if (mode === "live" && env.RAZORPAY_ALLOW_LIVE !== "true") {
    return { enabled: false, problem: "These are live Razorpay keys, which take real money. Set RAZORPAY_ALLOW_LIVE=true to allow them.", mode };
  }
  const apiUrl = (env.RAZORPAY_API_URL ?? "https://api.razorpay.com").replace(/\/+$/, "");
  return { enabled: true, keyId, keySecret, webhookSecret, mode, apiUrl };
}

function hmacHex(secret: string, message: string | Buffer) {
  return createHmac("sha256", secret).update(message).digest("hex");
}

function sameHex(a: string, b: string) {
  if (!/^[0-9a-f]+$/i.test(a) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** Checkout's signature: HMAC-SHA256 of "<our order id>|<payment id>" with the key secret. */
export function verifyPaymentSignature(orderId: string, paymentId: string, signature: string, keySecret: string) {
  return sameHex(signature, hmacHex(keySecret, `${orderId}|${paymentId}`));
}

/** Webhook signature: HMAC-SHA256 of the raw body with the webhook secret, in X-Razorpay-Signature. */
export function verifyWebhookSignature(raw: Buffer, signature: string | null, webhookSecret: string) {
  return Boolean(signature) && sameHex(signature!, hmacHex(webhookSecret, raw));
}

/** Create an order for `amount` rupees. Razorpay counts in paise. */
export async function createRazorpayOrder(
  settings: Extract<RazorpaySettings, { enabled: true }>,
  amount: number,
  notes: Record<string, string> = { purpose: "Mayfly prepaid credit" },
) {
  const res = await fetch(`${settings.apiUrl}/v1/orders`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${settings.keyId}:${settings.keySecret}`).toString("base64")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      amount: amount * 100,
      currency: "INR",
      receipt: `mayfly-${Date.now()}`,
      notes,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; amount?: number; error?: { description?: string } };
  if (!res.ok || typeof body.id !== "string" || !/^order_[A-Za-z0-9]{6,40}$/.test(body.id)) {
    const reason = body.error?.description ?? `HTTP ${res.status}`;
    throw new Error(res.status === 401 ? "Razorpay didn't accept the keys. Check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET." : `Razorpay couldn't create the payment: ${reason}`);
  }
  return { id: body.id };
}

/** A refund.processed webhook's refund id, payment id, order id and rupees refunded, if it is one. */
export function refundFromWebhook(payload: unknown): { refundId: string; paymentId: string; orderId: string | null; amount: number } | null {
  const p = payload as {
    event?: string;
    payload?: {
      refund?: { entity?: { id?: string; payment_id?: string; amount?: number; currency?: string } };
      payment?: { entity?: { id?: string; order_id?: string } };
    };
  };
  if (p?.event !== "refund.processed") return null;
  const refund = p.payload?.refund?.entity;
  const refundId = refund?.id;
  const paymentId = refund?.payment_id ?? p.payload?.payment?.entity?.id;
  const orderId = p.payload?.payment?.entity?.order_id;
  if (typeof refundId !== "string" || typeof paymentId !== "string") return null;
  if (refund?.currency !== undefined && refund.currency !== "INR") return null;
  // Razorpay gives amounts in paise.
  if (typeof refund?.amount !== "number" || !Number.isInteger(refund.amount) || refund.amount <= 0) return null;
  return { refundId, paymentId, orderId: typeof orderId === "string" ? orderId : null, amount: refund.amount / 100 };
}

/** The order and payment ids in an order.paid or payment.captured webhook, if it is one. */
export function paidFromWebhook(payload: unknown): { orderId: string; paymentId: string } | null {
  const p = payload as {
    event?: string;
    payload?: { order?: { entity?: { id?: string } }; payment?: { entity?: { id?: string; order_id?: string } } };
  };
  if (p?.event !== "order.paid" && p?.event !== "payment.captured") return null;
  const orderId = p.payload?.order?.entity?.id ?? p.payload?.payment?.entity?.order_id;
  const paymentId = p.payload?.payment?.entity?.id;
  if (typeof orderId !== "string" || typeof paymentId !== "string") return null;
  return { orderId, paymentId };
}
