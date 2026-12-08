import { creditLeft, isCreditLow, warnBelowOf } from "./billing";
import type { AccountLedger } from "./ledger";
import { currentPlan } from "./plans";

/**
 * A credit warning to show inside the app (the low-credit email needs SMTP, which many servers don't have).
 *   "out": credit is at or below zero, so new Pay as you go previews can't start.
 *   "low": credit is at or below the account's warning amount.
 * Only for plans billed from credit, and only when payments are set up (otherwise credit isn't enforced).
 */
export type CreditAlert = { level: "low" | "out"; credit: number; warnBelow: number };

export function creditAlert(ledger: AccountLedger, paymentsOn: boolean): CreditAlert | null {
  if (!paymentsOn) return null;
  if (!currentPlan(ledger.plan).billed) return null;
  const credit = creditLeft(ledger.billing);
  const warnBelow = warnBelowOf(ledger.billing);
  if (credit <= 0) return { level: "out", credit, warnBelow };
  if (isCreditLow(ledger.billing)) return { level: "low", credit, warnBelow };
  return null;
}
