"use client";

import { useCallback, useEffect, useState } from "react";

export type LogEntry = { at: string; kind: string; detail: string; by: string; account?: string; accountId?: string };

const KIND_LABEL: Record<string, string> = {
  invite_made: "Invite",
  invite_cancelled: "Invite",
  member_joined: "People",
  member_removed: "People",
  member_left: "People",
  role_changed: "Role",
  credit_added: "Credit",
  credit_refunded: "Credit",
  plan_changed: "Plan",
  warning_changed: "Warning",
  password_changed: "Password",
  profile_changed: "Profile",
  reset_link_made: "Password",
  account_paused: "Access",
  account_resumed: "Access",
  account_deleted: "Access",
  limit_changed: "Limit",
  chat_alerts_changed: "Alerts",
  repo_requested: "Repository",
  repo_request_cancelled: "Repository",
  repo_added: "Repository",
  repo_request_declined: "Repository",
  vars_changed: "Variables",
  database_changed: "Database",
  domain_added: "Domain",
  domain_verified: "Domain",
  domain_removed: "Domain",
  promo_used: "Promo code",
  two_step_on: "Two-step",
  two_step_off: "Two-step",
  two_step_codes: "Two-step",
  two_step_recovery_used: "Two-step",
  two_step_reset: "Two-step",
};

function when(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** A list of account activity rows: what happened, who did it and when. */
export function AccountLogList({ entries, showAccount = false }: { entries: LogEntry[]; showAccount?: boolean }) {
  return (
    <ul className="al-list">
      {entries.map((entry, index) => (
        <li key={`${entry.at}-${index}`}>
          <span className={`al-kind al-${entry.kind.split("_")[0]}`}>{KIND_LABEL[entry.kind] ?? "Change"}</span>
          <div>
            <strong>{entry.detail}</strong>
            <span className="al-meta">
              {showAccount && entry.account ? `${entry.account} · ` : ""}by {entry.by} · <time dateTime={entry.at}>{when(entry.at)}</time>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Team page: the owner's and team admins' view of their own account's activity. Reloads when `version` changes. */
export function TeamActivity({ version }: { version: unknown }) {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch("/api/team/activity", { credentials: "include", cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { ok?: boolean; entries?: LogEntry[]; error?: string } | null;
        if (!res.ok || !body?.ok) throw new Error(body?.error ?? "The activity didn't load.");
        if (live) {
          setEntries(body.entries ?? []);
          setError(null);
        }
      } catch (problem) {
        if (live) setError(problem instanceof Error ? problem.message : "The activity didn't load.");
      }
    })();
    return () => {
      live = false;
    };
  }, [version]);

  const [all, setAll] = useState(false);
  const shown = entries && !all ? entries.slice(0, 12) : entries;

  return (
    <section className="board-rail-card tm-card al-card" aria-labelledby="al-team-title">
      <h2 id="al-team-title">Activity</h2>
      <p className="help">Who invited whom, changed a role, added credit or changed the plan.</p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : !entries ? (
        <p className="help">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="help">Nothing yet. Invites, role changes, payments and plan changes show up here.</p>
      ) : (
        <>
          <AccountLogList entries={shown ?? []} />
          {entries.length > 12 ? (
            <button type="button" className="secondary al-more" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${entries.length}`}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Admin: every client account's activity, newest first, with a filter by account. */
export function AdminActivityPanel() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState("");
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/activity", { credentials: "include", cache: "no-store" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; entries?: LogEntry[]; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load account activity.");
      setEntries(body.entries ?? []);
      setError(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't load account activity.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const accounts = entries
    ? [...new Map(entries.filter((e) => e.accountId).map((e) => [e.accountId as string, e.account ?? e.accountId])).entries()].sort((a, b) =>
        String(a[1]).localeCompare(String(b[1])),
      )
    : [];
  const filtered = (entries ?? []).filter((e) => !account || e.accountId === account);
  const shown = all ? filtered : filtered.slice(0, 20);

  return (
    <section className="panel config-check al-panel" id="account-activity" aria-label="Account activity">
      <div className="al-head">
        <h2>Account activity</h2>
        <div className="al-tools">
          {accounts.length > 1 ? (
            <select aria-label="Show one account" value={account} onChange={(event) => setAccount(event.target.value)}>
              <option value="">All accounts</option>
              {accounts.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className="secondary" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>
      <p className="help">Invites, joins and removals, role changes, payments and plan changes on every client account.</p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : !entries ? (
        <p className="help">Loading…</p>
      ) : filtered.length === 0 ? (
        <p className="help">Nothing recorded yet. Changes made from now on show up here.</p>
      ) : (
        <>
          <AccountLogList entries={shown} showAccount={!account} />
          {filtered.length > 20 ? (
            <button type="button" className="secondary al-more" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${filtered.length}`}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
