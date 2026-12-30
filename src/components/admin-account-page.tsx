"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Card, CreditCard, DetailsCard, InvoiceDetailsCard, money, PaymentsCard, PlanCard, plural, ROLE_LABEL, UsageCard, useOverview, type Overview, type OverviewBilling, type OverviewPerson } from "@/components/account-overview";
import { day } from "@/components/billing-page";

type ClientOverview = Overview & {
  billing: OverviewBilling;
  suspendedAt: string | null;
  emailUnverified: boolean;
  members: { id: string; name: string; email: string | null; role: OverviewPerson["role"]; lastSignInAt: string | null }[];
  activity: { at: string; detail: string; by: string }[];
  separate: { credit: number; payments: number; repositories: string[] } | null;
};

const LIST = "/admin?tab=people#accounts";
const pageOf = (id: string) => `/admin/accounts/${encodeURIComponent(id)}`;

function dateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Admin: one client's account details, credit, usage, payments, invoices, team and recent activity. */
export function AdminAccountPage({ id }: { id: string }) {
  const { data, problem, retry } = useOverview<ClientOverview>(`/api/admin/accounts/${encodeURIComponent(id)}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (data) document.title = `${data.person.name} · Mayfly admin`;
  }, [data]);

  async function viewAs() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/view-as", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: id }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; next?: string; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't open their view.");
      window.location.assign(body.next ?? "/board");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't open their view.");
      setBusy(false);
    }
  }

  const person = data?.person;
  const manage = person ? `/admin?tab=people&q=${encodeURIComponent(person.email ?? person.name)}#accounts` : LIST;

  return (
    <AppShell active="admin" adminTab="people">
      <div className="ao-page">
        <a className="ao-back" href={LIST}>
          ← All accounts
        </a>
        {problem ? (
          <div className="ao-problem">
            <h1>Client account</h1>
            <p className="error" role="alert">
              {problem.status === 401 ? (
                <>
                  Your admin sign-in has ended. <a href={`/signin?tab=admin&next=${encodeURIComponent(pageOf(id))}`}>Sign in again</a>
                </>
              ) : (
                problem.error
              )}
            </p>
            {problem.status !== 401 && problem.status !== 404 ? (
              <button type="button" className="np-secondary" onClick={retry}>
                Try again
              </button>
            ) : null}
          </div>
        ) : !data || !person ? (
          <p className="help">Loading account…</p>
        ) : (
          <>
            <header className="ao-head">
              <div>
                <h1>{person.name}</h1>
                <div className="ao-chips">
                  {data.suspendedAt ? (
                    <span className="adm-chip" data-tone="bad">Paused</span>
                  ) : (
                    <span className="adm-chip" data-tone="ok">Active</span>
                  )}
                  <span className="adm-chip ao-chip">{data.billing.statement.planName}</span>
                  {data.billing.creditAlert ? (
                    <span className="adm-chip" data-tone={data.billing.creditAlert === "out" ? "bad" : "warn"}>
                      {data.billing.creditAlert === "out" ? "Credit used up" : "Low credit"}
                    </span>
                  ) : null}
                  {data.billing.limitReached ? <span className="adm-chip" data-tone="bad">Limit reached</span> : null}
                </div>
              </div>
              <div className="ao-actions">
                {!data.suspendedAt ? (
                  <button type="button" className="np-secondary" disabled={busy} onClick={() => void viewAs()} title="Open Mayfly as this person sees it, read-only">
                    View as client
                  </button>
                ) : null}
                <a className="np-primary" href={manage} title="Set a limit, reset the password, pause or delete this account">
                  Manage account
                </a>
              </div>
            </header>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            {person.owner ? (
              <p className="notice" role="note">
                {person.name} is on <a href={pageOf(person.owner.id)}>{person.owner.name}</a>&apos;s team. The credit, plan, usage and payments below belong to that team.
                {data.separate
                  ? ` Their own account from before joining also holds ${money(data.separate.credit)} credit, ${plural(data.separate.payments, "payment", "payments")}${data.separate.repositories.length ? ` and ${data.separate.repositories.join(", ")}` : ""}.`
                  : ""}
              </p>
            ) : null}
            <div className="ao-grid">
              <DetailsCard
                person={person}
                admin
                extra={[
                  data.emailUnverified ? ["Email status", "Not verified yet"] : null,
                  data.suspendedAt ? ["Paused since", day(data.suspendedAt)] : null,
                  ["Account ID", person.id],
                ]}
              />
              <CreditCard billing={data.billing} admin />
              <PlanCard billing={data.billing} admin />
              <UsageCard billing={data.billing} csvHref={`/api/admin/accounts/${encodeURIComponent(id)}/usage.csv`} admin />
              <PaymentsCard billing={data.billing} admin />
              <InvoiceDetailsCard billing={data.billing} billedName={person.owner?.name ?? person.name} admin />
              <Card id="team" title="Team" aside={<span className="bl-soon">{plural(data.members.length, "member", "members")}</span>}>
                {data.members.length === 0 ? (
                  <p className="bl-empty">No team members.</p>
                ) : (
                  <ul className="bl-payments">
                    {person.owner ? (
                      <li>
                        <div>
                          <a href={pageOf(person.owner.id)}>{person.owner.name}</a>
                          <span>{ROLE_LABEL.owner}</span>
                        </div>
                      </li>
                    ) : null}
                    {data.members.map((member) => (
                      <li key={member.id}>
                        <div>
                          {member.id === person.id ? <strong>{member.name}</strong> : <a href={pageOf(member.id)}>{member.name}</a>}
                          <span>
                            {ROLE_LABEL[member.role]}
                            {member.email ? ` · ${member.email}` : ""}
                          </span>
                          <span>{member.lastSignInAt ? `Last signed in ${day(member.lastSignInAt)}` : "Never signed in"}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card id="activity" title="Recent activity" wide>
                {data.activity.length === 0 ? (
                  <p className="bl-empty">No activity yet.</p>
                ) : (
                  <ul className="bl-payments">
                    {data.activity.map((entry, index) => (
                      <li key={`${entry.at}-${index}`}>
                        <div>
                          <strong className="ao-entry">{entry.detail}</strong>
                          <span>
                            {entry.by} · {dateTime(entry.at)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
