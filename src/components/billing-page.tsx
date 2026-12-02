"use client";

import { AppShell } from "@/components/app-shell";

/** What the Billing page will hold. None of it is built yet, so each one says so instead of showing made-up numbers. */
const SOON: { title: string; body: string; empty: string }[] = [
  {
    title: "Payments",
    body: "Every credit top-up, whether it went through, and a receipt you can download for your records.",
    empty: "Payments will be listed here.",
  },
  {
    title: "Usage statement",
    body: "Each month's awake hours by preview and size, and how much credit they used.",
    empty: "Monthly statements will be listed here.",
  },
  {
    title: "Low-credit warning",
    body: "A message on the board and in your team chat before credit runs out and new previews have to wait.",
    empty: "You'll pick the amount to be warned at here.",
  },
  {
    title: "Paying for a plan",
    body: "Pay for a plan change through Razorpay, instead of the demo checkout that switches plans without a payment.",
    empty: "Plan payments will be set up here.",
  },
];

export function BillingPage() {
  return (
    <AppShell active="billing">
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Billing</h1>
          <p className="lede">
            Payments, receipts and usage in one place. Adding credit already works on the <a href="/pricing">Pricing</a> page; the
            rest of this page is on its way.
          </p>
        </div>
      </section>

      <section className="bl-credit board-rail-card" aria-labelledby="bl-credit-title">
        <div>
          <h2 id="bl-credit-title">Credit</h2>
          <p>Top up with UPI, cards, net banking or wallets through Razorpay. Your balance is on the Pricing page.</p>
        </div>
        <a className="btn" href="/pricing#credit">
          Add credit
        </a>
      </section>

      <ul className="bl-grid" aria-label="Coming soon">
        {SOON.map((item) => (
          <li key={item.title} className="bl-card">
            <div className="bl-head">
              <h2>{item.title}</h2>
              <span className="bl-soon">Coming soon</span>
            </div>
            <p>{item.body}</p>
            <p className="bl-empty">{item.empty}</p>
          </li>
        ))}
      </ul>
    </AppShell>
  );
}
