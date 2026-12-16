import { ledgerOf, setLedger } from "./ledger";
import type { State } from "./store";

/**
 * Promo codes the Mayfly admin makes for pilot discounts. Two kinds:
 *
 *   percent  N% off a credit top-up at checkout. The client pays less through Razorpay and still gets the full
 *            credit. The Razorpay order, the receipt, revenue and the GST invoice all use the amount actually paid.
 *   credit   Free credit, added straight away with no payment (so no invoice and no revenue).
 *
 * Every price is worked out here, on the server, from the stored code. The browser only sends the code and the
 * credit it wants; the amount it is charged comes from Razorpay's order, which Mayfly creates with the discounted
 * amount, and the credit it gets comes from Mayfly's own order record.
 *
 * Each client account can use a code once. A code can also stop at an expiry date and a total number of uses.
 * A checkout with a code holds one use while the client pays (HOLD_MS); if they leave, the hold lapses. Starting a
 * new checkout with the same code moves the account's hold to the new order, and the older unpaid order loses its
 * discount: if it were still paid somehow, it would add only the credit actually paid for. So one account can never
 * get a code's discount twice. A payment Razorpay confirms always gets the price it was quoted, even if the hold
 * lapsed in between.
 */

export type PromoKind = "percent" | "credit";

export interface PromoUse {
  accountId: string;
  at: string;
  /** "held" while the client is paying (percent codes); "used" once paid or redeemed. */
  status: "held" | "used";
  /** The Razorpay order the hold belongs to (percent codes). */
  orderId?: string;
  /** Rupees off (percent) or credit given (credit). */
  value: number;
}

export interface PromoCode {
  /** Upper case, 4 to 24 of A-Z 0-9 - _. */
  code: string;
  kind: PromoKind;
  /** Percent off (1-90) for percent codes; rupees of credit (1-10,000) for credit codes. */
  value: number;
  /** ISO time after which the code stops working (end of the chosen day, India time). */
  expiresAt?: string;
  /** Total uses across all clients; absent = no limit. */
  maxUses?: number;
  /** Turned off by the admin (kept for its history). */
  off?: boolean;
  note?: string;
  createdAt: string;
  uses: PromoUse[];
}

export const MAX_PERCENT = 90;
export const MAX_FREE_CREDIT = 10000;
export const MAX_USES = 100000;
export const HOLD_MS = 2 * 60 * 60 * 1000;
const MAX_CODES = 500;
const MAX_USES_KEPT = 5000;
const CODE = /^[A-Z0-9_-]{4,24}$/;
const ACCOUNT = /^[\w-]{1,64}$/;
const ORDER = /^order_[A-Za-z0-9]{6,40}$/;
const NOTE_MAX = 120;

export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

const whole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const iso = (s: unknown): s is string => typeof s === "string" && Number.isFinite(Date.parse(s));

function asUse(value: unknown): PromoUse | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.accountId !== "string" || !ACCOUNT.test(raw.accountId) || !iso(raw.at)) return null;
  if (raw.status !== "held" && raw.status !== "used") return null;
  if (typeof raw.value !== "number" || !Number.isFinite(raw.value) || raw.value < 0) return null;
  return {
    accountId: raw.accountId,
    at: raw.at,
    status: raw.status,
    value: raw.value,
    ...(typeof raw.orderId === "string" && ORDER.test(raw.orderId) ? { orderId: raw.orderId } : {}),
  };
}

export function asPromoCodes(value: unknown): PromoCode[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: PromoCode[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const code = normalizeCode(raw.code);
    if (!code || seen.has(code) || (raw.kind !== "percent" && raw.kind !== "credit")) continue;
    if (!whole(raw.value, 1, raw.kind === "percent" ? MAX_PERCENT : MAX_FREE_CREDIT) || !iso(raw.createdAt)) continue;
    seen.add(code);
    out.push({
      code,
      kind: raw.kind,
      value: raw.value,
      ...(iso(raw.expiresAt) ? { expiresAt: raw.expiresAt } : {}),
      ...(whole(raw.maxUses, 1, MAX_USES) ? { maxUses: raw.maxUses } : {}),
      ...(raw.off === true ? { off: true } : {}),
      ...(typeof raw.note === "string" && raw.note.trim() ? { note: raw.note.trim().slice(0, NOTE_MAX) } : {}),
      createdAt: raw.createdAt,
      uses: (Array.isArray(raw.uses) ? raw.uses : []).map(asUse).filter((use): use is PromoUse => use !== null).slice(-MAX_USES_KEPT),
    });
  }
  return out.slice(-MAX_CODES);
}

/** Uses that count against the limits now: paid or redeemed ones, and holds that haven't lapsed. */
function liveUses(promo: PromoCode, now: number) {
  return promo.uses.filter((use) => use.status === "used" || now - Date.parse(use.at) < HOLD_MS);
}

export function usedCount(promo: PromoCode) {
  return promo.uses.filter((use) => use.status === "used").length;
}

/** Checkouts paying with the code right now (holds that haven't lapsed). */
export function heldCount(promo: PromoCode, now = Date.now()) {
  return promo.uses.filter((use) => use.status === "held" && now - Date.parse(use.at) < HOLD_MS).length;
}

/** What the admin types in the form, checked. Returns the new code or the reason it can't be saved. */
export function newPromoCode(input: unknown, existing: PromoCode[] | undefined, now = new Date()): { promo: PromoCode } | { error: string } {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const code = normalizeCode(raw.code);
  if (!code) return { error: "Use 4 to 24 letters, digits, - or _ for the code." };
  if ((existing ?? []).some((promo) => promo.code === code)) return { error: "That code already exists. Pick another." };
  if ((existing ?? []).length >= MAX_CODES) return { error: `Mayfly keeps up to ${MAX_CODES} codes. Delete unused ones first.` };
  if (raw.kind !== "percent" && raw.kind !== "credit") return { error: "Choose a discount or free credit." };
  if (raw.kind === "percent" && !whole(raw.value, 1, MAX_PERCENT)) return { error: `The discount is a whole percent from 1 to ${MAX_PERCENT}.` };
  if (raw.kind === "credit" && !whole(raw.value, 1, MAX_FREE_CREDIT)) return { error: `Free credit is whole rupees from ₹1 to ₹${MAX_FREE_CREDIT.toLocaleString("en-IN")}.` };
  let expiresAt: string | undefined;
  if (raw.expires !== undefined && raw.expires !== null && raw.expires !== "") {
    if (typeof raw.expires !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.expires)) return { error: "Pick the last day the code works." };
    // The end of that day in India (UTC+5:30).
    const end = Date.parse(`${raw.expires}T23:59:59.999+05:30`);
    if (!Number.isFinite(end)) return { error: "Pick the last day the code works." };
    if (end <= now.getTime()) return { error: "The last day is already over. Pick a later date." };
    expiresAt = new Date(end).toISOString();
  }
  let maxUses: number | undefined;
  if (raw.maxUses !== undefined && raw.maxUses !== null && raw.maxUses !== "" && raw.maxUses !== 0) {
    if (!whole(raw.maxUses, 1, MAX_USES)) return { error: "The number of uses is a whole number (leave it empty for no limit)." };
    maxUses = raw.maxUses;
  }
  const note = typeof raw.note === "string" ? raw.note.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) : "";
  return {
    promo: {
      code,
      kind: raw.kind,
      value: raw.value as number,
      ...(expiresAt ? { expiresAt } : {}),
      ...(maxUses ? { maxUses } : {}),
      ...(note ? { note } : {}),
      createdAt: now.toISOString(),
      uses: [],
    },
  };
}

export type PromoQuote =
  | { ok: true; code: string; kind: "percent"; percent: number; base: number; off: number; pay: number; credit: number }
  | { ok: true; code: string; kind: "credit"; credit: number }
  | { ok: false; error: string };

/** Rupees off `base` for a percent code, in whole rupees (rounded down), always leaving at least ₹1 to pay. */
export function discountOf(base: number, percent: number) {
  return Math.max(0, Math.min(base - 1, Math.floor((base * percent) / 100)));
}

/**
 * Whether `accountId` can use `code` now, and what it gives. For percent codes, `base` is the credit asked for.
 * The account's own hold doesn't count against it (a new checkout replaces it). Never changes state.
 */
export function quotePromo(state: State, accountId: string, input: unknown, base: number | null, now = Date.now()): PromoQuote {
  const code = normalizeCode(input);
  const unknown = { ok: false as const, error: "That promo code isn't valid." };
  if (!code) return unknown;
  const promo = state.promoCodes?.find((item) => item.code === code);
  if (!promo || promo.off) return unknown;
  if (promo.expiresAt && Date.parse(promo.expiresAt) <= now) return { ok: false, error: "That promo code has expired." };
  const live = liveUses(promo, now).filter((use) => !(use.accountId === accountId && use.status === "held"));
  if (live.some((use) => use.accountId === accountId)) return { ok: false, error: "Your account has already used this promo code." };
  if (promo.maxUses !== undefined && live.length >= promo.maxUses) return { ok: false, error: "That promo code has been fully used." };
  if (promo.kind === "credit") return { ok: true, code, kind: "credit", credit: promo.value };
  if (base === null) return { ok: false, error: "Enter the credit you want first, then apply the code." };
  const off = discountOf(base, promo.value);
  if (off <= 0) return { ok: false, error: `This code takes ${promo.value}% off. Pick a larger amount for it to apply.` };
  return { ok: true, code, kind: "percent", percent: promo.value, base, off, pay: base - off, credit: base };
}

/** Drop lapsed holds so they stop counting (and don't pile up). */
function prune(promo: PromoCode, now: number) {
  promo.uses = promo.uses.filter((use) => use.status === "used" || now - Date.parse(use.at) < HOLD_MS).slice(-MAX_USES_KEPT);
}

/**
 * Hold one use of a percent code for a Razorpay order the account is about to pay, replacing the account's earlier
 * hold on it (whose unpaid order loses its discount). Call inside `exclusive`, after quotePromo said ok.
 */
export function holdPromo(state: State, accountId: string, code: string, orderId: string, off: number, now = Date.now()) {
  const promo = state.promoCodes?.find((item) => item.code === code);
  if (!promo) return;
  promo.uses = promo.uses.filter((use) => !(use.accountId === accountId && use.status === "held"));
  const billing = ledgerOf(state, accountId).billing;
  if (billing && billing.orders.some((order) => order.status === "created" && order.promo === code)) {
    const orders = billing.orders.map((order) => {
      if (order.status !== "created" || order.promo !== code || order.id === orderId) return order;
      const plain = { ...order };
      delete plain.credit;
      delete plain.promo;
      delete plain.discount;
      return plain;
    });
    setLedger(state, accountId, { billing: { ...billing, orders } });
  }
  prune(promo, now);
  promo.uses.push({ accountId, at: new Date(now).toISOString(), status: "held", orderId, value: off });
}

/**
 * Mark a paid order's hold as used. If the hold lapsed (the client paid late), the use is recorded anyway: the
 * payment was quoted with the discount, so it keeps it. Safe to call twice. Call inside `exclusive`.
 */
export function confirmPromo(state: State, accountId: string, code: string, orderId: string, off: number, now = Date.now()) {
  const promo = state.promoCodes?.find((item) => item.code === code);
  if (!promo) return;
  const mine = promo.uses.find((use) => use.orderId === orderId);
  if (mine) {
    mine.status = "used";
    return;
  }
  prune(promo, now);
  promo.uses.push({ accountId, at: new Date(now).toISOString(), status: "used", orderId, value: off });
}

/** Record a free-credit code as used by the account. Call inside `exclusive`, after quotePromo said ok. */
export function redeemCredit(state: State, accountId: string, code: string, now = Date.now()) {
  const promo = state.promoCodes?.find((item) => item.code === code);
  if (!promo) return;
  prune(promo, now);
  promo.uses.push({ accountId, at: new Date(now).toISOString(), status: "used", value: promo.value });
}

/** The admin's list: each code with how often it was used and how much it gave, newest first. */
export function promoSummary(state: State, now = Date.now()) {
  const names = new Map((state.users ?? []).map((user) => [user.id, user.name]));
  return [...(state.promoCodes ?? [])].reverse().map((promo) => {
    const used = promo.uses.filter((use) => use.status === "used");
    const expired = Boolean(promo.expiresAt && Date.parse(promo.expiresAt) <= now);
    const full = promo.maxUses !== undefined && liveUses(promo, now).length >= promo.maxUses;
    return {
      code: promo.code,
      kind: promo.kind,
      value: promo.value,
      expiresAt: promo.expiresAt ?? null,
      maxUses: promo.maxUses ?? null,
      note: promo.note ?? null,
      createdAt: promo.createdAt,
      status: promo.off ? "off" : expired ? "expired" : full ? "used up" : "active",
      used: used.length,
      held: heldCount(promo, now),
      given: Math.round(used.reduce((sum, use) => sum + use.value, 0) * 100) / 100,
      recent: used
        .slice(-10)
        .reverse()
        .map((use) => ({ account: names.get(use.accountId) ?? "Removed client", at: use.at, value: use.value })),
    };
  });
}
