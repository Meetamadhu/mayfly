"use client";

import { useEffect, useState, type ReactNode } from "react";
import { day, type BillingView } from "@/components/billing-page";
import { formatRupees, PLANS } from "@/lib/plans";

type Role = "owner" | "admin" | "member";

export type OverviewPerson = {
  id: string;
  name: string;
  email: string | null;
  githubLogin: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  signIn: string[];
  twoStep: boolean;
  role: Role;
  owner: { id: string; name: string } | null;
  teamSize: number;
};

export type OverviewBilling = Omit<BillingView, "topUps" | "min" | "max" | "orders"> & {
  orders: (BillingView["orders"][number] & { promo?: string; credit?: number })[];
  creditAlert: "low" | "out" | null;
  repositories: { repository: string; previews: number; awakeHours: number; cost: number }[];
  pendingRepositories: string[];
  paid: { count: number; total: number; refunded: number };
};

export type Overview = { ok: boolean; person: OverviewPerson; billing: OverviewBilling | null };

export const ROLE_LABEL: Record<Role, string> = { owner: "Account owner", admin: "Team admin", member: "Team member" };

export function money(amount: number) {
  return amount < 0 ? `-${formatRupees(-amount)}` : formatRupees(amount);
}

export function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function monthName(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Loads an overview, with the HTTP status kept so the page can tell signed-out and missing apart. */
export function useOverview<T extends Overview>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState<{ status: number; error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let gone = false;
    setProblem(null);
    void fetch(url, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
        if (gone) return;
        if (res.ok && body?.ok) setData(body);
        else setProblem({ status: res.status, error: body?.error ?? "The account details didn't load." });
      })
      .catch(() => {
        if (!gone) setProblem({ status: 0, error: "Mayfly couldn't be reached." });
      });
    return () => {
      gone = true;
    };
  }, [url, attempt]);
  return { data, problem, retry: () => setAttempt((n) => n + 1) };
}

export function Card({ id, title, aside, wide, children }: { id: string; title: string; aside?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className="board-rail-card bl-card ao-card" data-wide={wide ? "1" : undefined} aria-labelledby={`ao-${id}`}>
      <div className="bl-head">
        <h2 id={`ao-${id}`}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** An email too long for its line breaks before the @, not in the middle of a word. */
function EmailText({ email }: { email: string }) {
  const at = email.lastIndexOf("@");
  return at < 1 ? <>{email}</> : <>{email.slice(0, at)}<wbr />{email.slice(at)}</>;
}

export function Facts({ items }: { items: ([string, ReactNode] | null | false)[] }) {
  return (
    <dl className="bl-stmt ao-facts">
      {items.map((item) =>
        item ? (
          <div
            key={item[0]}
            data-long={typeof item[1] === "string" && item[1].length > 14 ? "1" : undefined}
            data-email={item[0] === "Email" && typeof item[1] === "string" && item[1].length > 16 ? "1" : undefined}
          >
            <dt>{item[0]}</dt>
            <dd>{item[0] === "Email" && typeof item[1] === "string" ? <EmailText email={item[1]} /> : item[1]}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div className="bl-limit-meter ao-meter" role="img" aria-label={label} data-full={value >= max ? "1" : undefined}>
      <span style={{ width: `${Math.min(100, Math.max(0, Math.round((value / max) * 100)))}%` }} />
    </div>
  );
}

export function DetailsCard({ person, admin = false, extra = [] }: { person: OverviewPerson; admin?: boolean; extra?: ([string, ReactNode] | null | false)[] }) {
  const team = person.owner ? (
    <>
      {ROLE_LABEL[person.role]} on {admin ? <a href={`/admin/accounts/${encodeURIComponent(person.owner.id)}`}>{person.owner.name}</a> : person.owner.name}&apos;s team
    </>
  ) : (
    `${ROLE_LABEL.owner}${person.teamSize ? `, ${plural(person.teamSize, "team member", "team members")}` : ""}`
  );
  return (
    <Card id="details" title="Account details" wide>
      <Facts
        items={[
          ["Name", person.name],
          ["Email", person.email ?? "None added"],
          person.githubLogin ? ["GitHub", `@${person.githubLogin}`] : null,
          ["Role", team],
          ["Member since", day(person.createdAt)],
          ["Last sign-in", person.lastSignInAt ? day(person.lastSignInAt) : "Never"],
          ["Signs in with", person.signIn.length ? person.signIn.join(", ") : "Email link"],
          ["Two-step sign-in", person.twoStep ? "On" : "Off"],
          ...extra,
        ]}
      />
    </Card>
  );
}

export function CreditCard({ billing, admin = false, readOnly = false }: { billing: OverviewBilling; admin?: boolean; readOnly?: boolean }) {
  const plan = PLANS[billing.plan];
  const unused = !plan.billed && billing.credited === 0 && billing.spent === 0;
  return (
    <section className="bl-credit board-rail-card ao-card" aria-labelledby="ao-credit" data-low={billing.creditAlert ? "1" : undefined}>
      <div>
        <h2 id="ao-credit">{billing.teamAdmin ? "Team credit" : "Credit"}</h2>
        {billing.payments.mode ? (
          <span className="bl-mode" data-mode={billing.payments.mode}>
            {billing.payments.mode === "test" ? "Test mode" : "Live payments"}
          </span>
        ) : null}
        <div className="bl-left">
          <strong>{money(billing.credit)}</strong>
          <span>left</span>
        </div>
        <dl className="bl-nums">
          <div>
            <dt>Added</dt>
            <dd>{formatRupees(billing.credited)}</dd>
          </div>
          <div>
            <dt>Used</dt>
            <dd>{formatRupees(billing.spent)}</dd>
          </div>
          {plan.billed ? (
            <div>
              <dt>Low warning</dt>
              <dd>{billing.warnBelow ? formatRupees(billing.warnBelow) : "Off"}</dd>
            </div>
          ) : null}
          {plan.billed || billing.monthLimit ? (
            <div>
              <dt>Monthly limit</dt>
              <dd>{billing.monthLimit ? formatRupees(billing.monthLimit) : "Off"}</dd>
            </div>
          ) : null}
        </dl>
        {billing.creditAlert ? (
          <p role="status">
            {billing.creditAlert === "out"
              ? "Credit is used up. New Pay as you go previews can't start until more is added."
              : `Credit is low: at or below the ${formatRupees(billing.warnBelow)} warning.`}
          </p>
        ) : !billing.payments.enabled ? (
          <p>Payments aren&apos;t open yet, so nothing is charged for now.</p>
        ) : unused && plan.freeHours !== null ? (
          <p>{plan.name} is free. Credit is used on Pay as you go.</p>
        ) : null}
      </div>
      {!admin && !readOnly && billing.payments.enabled ? (
        <a className="btn" href="/checkout">
          Add credit
        </a>
      ) : null}
    </section>
  );
}

export function PlanCard({ billing, admin = false, readOnly = false }: { billing: OverviewBilling; admin?: boolean; readOnly?: boolean }) {
  const plan = PLANS[billing.plan];
  const repos = billing.repositories.length;
  const included = plan.maxRepositories;
  // More than the plan includes (added by the admin, or kept after a plan change): "2 of 1" would read like a mistake.
  const repoCount = included === null ? `${repos}` : repos > included ? `${repos} (plan includes ${included})` : `${repos} of ${included}`;
  return (
    <Card id="plan" title="Plan" aside={<span className="bl-soon">{plan.price} {plan.per}</span>}>
      <p className="ao-big">{plan.name}</p>
      <Facts
        items={[
          ["Started", billing.planSince ? day(billing.planSince) : "Default free plan"],
          ["Previews", `${billing.statement.previews}${plan.maxPreviews !== null ? ` of ${plan.maxPreviews}` : ""}`],
          ["Repositories", repoCount],
          plan.billed ? ["Payment", billing.planDemo ? "Nothing charged yet" : "Paid through Razorpay"] : null,
        ]}
      />
      {!admin && !readOnly ? (
        <div className="ao-actions">
          {billing.teamAdmin ? <span className="help">Only the team owner can change the plan.</span> : (
            <a className="np-secondary" href="/pricing">
              Change plan
            </a>
          )}
          <a className="np-secondary" href="/billing">
            Manage billing
          </a>
        </div>
      ) : null}
    </Card>
  );
}

export function UsageCard({ billing, csvHref, admin = false }: { billing: OverviewBilling; csvHref: string; admin?: boolean }) {
  const plan = PLANS[billing.plan];
  const { statement } = billing;
  return (
    <Card id="usage" title="Usage this month" aside={<span className="bl-soon">{monthName(statement.month)}</span>} wide>
      <Facts
        items={[
          ["Awake hours", `${statement.awakeHours}${plan.freeHours !== null ? ` of ${plan.freeHours}` : ""} h`],
          ["Active previews", statement.previews],
          ["Bill so far", statement.amount == null ? "Custom" : formatRupees(statement.amount)],
          plan.billed && statement.projected != null ? ["Projected for the month", formatRupees(statement.projected)] : null,
          plan.billed && billing.monthLimit
            ? ["Spending limit", `${formatRupees(billing.monthSpend ?? 0)} of ${formatRupees(billing.monthLimit)}${billing.limitReached ? " · reached" : ""}`]
            : null,
        ]}
      />
      {plan.freeHours !== null ? <Meter value={statement.awakeHours} max={plan.freeHours} label="Free awake hours used this month" /> : null}
      {plan.billed && billing.monthLimit ? <Meter value={billing.monthSpend ?? 0} max={billing.monthLimit} label="This month's spend against the limit" /> : null}
      <p className="help">{statement.note}</p>
      {admin ? (
        billing.repositories.length ? (
          <table className="ao-table">
            <thead>
              <tr>
                <th scope="col">Repository</th>
                <th scope="col">Previews</th>
                <th scope="col">Awake hours</th>
                {plan.billed ? <th scope="col">Cost</th> : null}
              </tr>
            </thead>
            <tbody>
              {billing.repositories.map((repo) => (
                <tr key={repo.repository}>
                  <th scope="row">{repo.repository}</th>
                  <td>{repo.previews}</td>
                  <td>{repo.awakeHours} h</td>
                  {plan.billed ? <td>{formatRupees(repo.cost)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="bl-empty">No repositories yet.</p>
        )
      ) : null}
      {billing.pendingRepositories.length ? <p className="help">Waiting for approval: {billing.pendingRepositories.join(", ")}</p> : null}
      <div className="ao-actions">
        {billing.repositories.length ? (
          <a className="np-secondary" href={csvHref} download>
            Download usage (CSV)
          </a>
        ) : null}
        {!admin ? (
          <a className="np-secondary" href={billing.repositories.length ? "/cost" : "/repositories"}>
            {billing.repositories.length ? "See cost details" : "Connect a repository"}
          </a>
        ) : null}
      </div>
    </Card>
  );
}

export function PaymentsCard({ billing, admin = false }: { billing: OverviewBilling; admin?: boolean }) {
  const base = admin ? "/api/admin" : "/api/billing";
  const { paid, orders } = billing;
  return (
    <Card
      id="payments"
      title={admin ? "Payments and invoices" : "Recent payments"}
      aside={paid.count ? <span className="bl-soon">{plural(paid.count, "payment", "payments")} · {formatRupees(paid.total)}</span> : null}
      wide
    >
      {admin && paid.refunded ? <p className="help">{formatRupees(paid.refunded)} of this was refunded.</p> : null}
      {admin && !billing.invoices?.ready ? (
        <p className="help">
          Invoices are off. <a href="/admin?tab=people#invoices">Add your business details</a> to turn them on.
        </p>
      ) : null}
      {orders.length === 0 ? (
        <p className="bl-empty">No payments yet.</p>
      ) : (
        <ul className="bl-payments pm-list">
          {orders.map((order) => (
            <li key={order.id}>
              <div>
                <strong>{formatRupees(order.amount)}</strong>
                <span>
                  {order.purpose === "plan" ? "Plan start · Pay as you go" : "Credit top-up"}
                  {order.paidAt ? ` · ${day(order.paidAt)}` : ""}
                  {order.mode === "test" ? " · test" : ""}
                  {order.promo ? ` · ${formatRupees(order.credit ?? order.amount)} credit with ${order.promo}` : ""}
                  {order.refunded ? ` · ${formatRupees(order.refunded)} refunded` : ""}
                </span>
                <span className="bl-ref">
                  {order.invoiceNo ? `${order.invoiceNo} · ` : ""}
                  {order.paymentId ?? order.id}
                </span>
              </div>
              <div className="bl-docs">
                {billing.invoices?.ready ? (
                  <a className="np-secondary" href={`${base}/invoice/${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">
                    {order.mode === "test" ? "Test invoice" : "Invoice"}
                  </a>
                ) : null}
                <a className="np-secondary" href={`${base}/receipt/${encodeURIComponent(order.id)}`} target="_blank" rel="noreferrer">
                  Receipt
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!admin && paid.count > orders.length ? (
        <div className="ao-actions">
          <a className="np-secondary" href="/billing#payments">
            See all payments
          </a>
        </div>
      ) : null}
    </Card>
  );
}

export function InvoiceDetailsCard({ billing, billedName, admin = false, readOnly = false }: { billing: OverviewBilling; billedName: string; admin?: boolean; readOnly?: boolean }) {
  const to = billing.invoiceTo;
  if (!admin && !to && !billing.invoices?.ready) return null;
  return (
    <Card id="invoice" title="Billing details" wide={!admin}>
      <Facts
        items={[
          ["Billed to", to?.legalName ?? billedName],
          ["GSTIN", to?.gstin ?? "None added"],
          ["Billing address", to?.address ? <span className="ao-address">{to.address}</span> : "None added"],
        ]}
      />
      {!admin && !readOnly && !billing.teamAdmin && billing.invoices?.ready ? (
        <div className="ao-actions">
          <a className="np-secondary" href="/billing#invoice-details">
            {to ? "Edit billing details" : "Add billing details"}
          </a>
        </div>
      ) : null}
    </Card>
  );
}

/** The top of /account: the signed-in person's details, credit, plan, usage and recent payments. */
export function MyAccountOverview({ name, email, readOnly }: { name?: string; email?: string; readOnly: boolean }) {
  const { data, problem, retry } = useOverview<Overview>("/api/account/overview");
  const settled = Boolean(data || problem);
  // Coming back from an email-change link, or to a section such as #two-step: the settings sit below this overview.
  useEffect(() => {
    if (!settled) return;
    const target = new URLSearchParams(window.location.search).has("email") ? "pf-title" : window.location.hash.slice(1);
    const el = target ? document.getElementById(target) : null;
    if (el?.closest(".ao-settings")) el.scrollIntoView({ block: "center" });
  }, [settled]);
  if (problem) {
    return (
      <div className="ao-problem">
        <p className="error" role="alert">
          {problem.error}
        </p>
        <button type="button" className="np-secondary" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (!data) return <p className="help">Loading your account…</p>;
  // Name and email come from the form below, so a change saved there shows here at once.
  const person = { ...data.person, name: name ?? data.person.name, email: email ?? data.person.email };
  const billing = data.billing ? { ...data.billing, teamAdmin: person.role === "admin" } : null;
  return (
    <div className="ao-grid">
      {billing ? (
        <>
          <CreditCard billing={billing} readOnly={readOnly} />
          <PlanCard billing={billing} readOnly={readOnly} />
        </>
      ) : null}
      <DetailsCard person={person} />
      {billing ? (
        <>
          <UsageCard billing={billing} csvHref="/api/billing/usage.csv" />
          <PaymentsCard billing={billing} />
          <InvoiceDetailsCard billing={billing} billedName={person.owner?.name ?? person.name} readOnly={readOnly} />
        </>
      ) : (
        <Card id="team-billing" title="Billing" wide>
          <p>
            Your team owner{person.owner ? `, ${person.owner.name},` : ""} handles the plan, credit and payments.{" "}
            <a href="/team">See your team</a>
          </p>
        </Card>
      )}
    </div>
  );
}
