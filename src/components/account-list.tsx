"use client";

import { useEffect, useRef, useState } from "react";

export type AccountRow = {
  id: string;
  name: string;
  email?: string;
  githubLogin?: string;
  createdAt: string;
  lastSignInAt?: string;
  repositories: string[];
  plan: string;
  credit: number;
  /** Set for a team member: the team owner's name (their previews and billing are the owner's). */
  teamOf?: string;
  /** Set when the admin paused this account. */
  suspendedAt?: string;
  /** True when this person turned on two-step sign-in. */
  twoStep?: boolean;
  /** Set when a Pay as you go account's credit is at or below its warning amount ("low") or used up ("out"). */
  creditAlert?: "low" | "out";
  /** Monthly spending limit in rupees, this month's spend, and whether it's reached. */
  monthLimit?: number;
  monthSpend?: number;
  limitReached?: boolean;
};

export function rupees(amount: number) {
  const value = Math.abs(amount);
  const digits = Number.isInteger(value) ? 0 : 2;
  return `${amount < 0 ? "-" : ""}₹${value.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function when(iso: string | undefined) {
  if (!iso) return "never";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "–" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** "Today", "3 days ago", then the date: short enough for a column. */
function lately(iso: string | undefined) {
  if (!iso) return "Never";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (Number.isNaN(days)) return "–";
  if (days < 1) return "Today";
  return days === 1 ? "Yesterday" : days < 30 ? `${days} days ago` : when(iso);
}

/** What an admin should notice about an account, worst first. Most have nothing. */
export function AccountFlags({ user }: { user: AccountRow }) {
  return (
    <>
      {user.suspendedAt ? <span className="adm-chip ac-paused">Paused</span> : null}
      {user.creditAlert ? (
        <span className="adm-chip ac-low" data-level={user.creditAlert}>
          {user.creditAlert === "out" ? "Credit used up" : "Low credit"}
        </span>
      ) : null}
      {user.limitReached ? <span className="adm-chip ac-limit" data-reached="1">Limit reached</span> : null}
      {user.teamOf ? <span className="adm-chip ac-plan" title={`In ${user.teamOf}'s team`}>Team member</span> : null}
    </>
  );
}

type SortKey = "joined" | "name" | "plan" | "credit" | "signin" | "repos";
type Sort = { key: SortKey; down: boolean };
/** Each order with its two directions; the first is what one click gives. */
const ORDERS: Record<SortKey, [{ down: boolean; label: string }, { down: boolean; label: string }]> = {
  joined: [{ down: true, label: "Newest first" }, { down: false, label: "Oldest first" }],
  name: [{ down: false, label: "Name, A to Z" }, { down: true, label: "Name, Z to A" }],
  credit: [{ down: false, label: "Lowest credit" }, { down: true, label: "Highest credit" }],
  signin: [{ down: true, label: "Latest sign-in" }, { down: false, label: "Longest since sign-in" }],
  repos: [{ down: true, label: "Most repositories" }, { down: false, label: "Fewest repositories" }],
  plan: [{ down: false, label: "Plan, A to Z" }, { down: true, label: "Plan, Z to A" }],
};

function compare(a: AccountRow, b: AccountRow, key: SortKey) {
  switch (key) {
    case "name":
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    case "plan":
      return a.plan.localeCompare(b.plan);
    case "credit":
      return a.credit - b.credit;
    case "signin":
      return (a.lastSignInAt ?? "").localeCompare(b.lastSignInAt ?? "");
    case "repos":
      return a.repositories.length - b.repositories.length;
    default:
      return a.createdAt.localeCompare(b.createdAt);
  }
}

export function sortAccounts(users: AccountRow[], sort: Sort) {
  return [...users].sort((a, b) => (sort.down ? -1 : 1) * compare(a, b, sort.key) || a.name.localeCompare(b.name));
}

const PAGE_SIZE = 12;
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Client" },
  { key: "plan", label: "Plan" },
  { key: "credit", label: "Credit" },
  { key: "signin", label: "Last sign-in" },
  { key: "repos", label: "Repos" },
];

/** The accounts as one row each, sorted and in pages. Everything that can be done to one is behind Manage. */
export function AccountList({ users, total, fresh, onManage }: {
  users: AccountRow[];
  total: number;
  /** Just added or changed: lit for a few seconds, and brought into view. */
  fresh: string | null;
  onManage: (user: AccountRow) => void;
}) {
  const [sort, setSort] = useState<Sort>({ key: "joined", down: true });
  const [page, setPage] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const sorted = sortAccounts(users, sort);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  // A search or a delete can leave fewer pages than the one that was open.
  const current = Math.min(page, pages - 1);
  const first = current * PAGE_SIZE;
  const rows = sorted.slice(first, first + PAGE_SIZE);

  const ids = users.map((user) => user.id).join(" ");
  useEffect(() => setPage(0), [ids, sort]);
  useEffect(() => {
    if (!fresh) return;
    const at = sorted.findIndex((user) => user.id === fresh);
    if (at >= 0) setPage(Math.floor(at / PAGE_SIZE));
    // Not when the order changes, so the admin can sort and turn pages while it is still lit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh, ids]);

  function pick(key: SortKey) {
    setSort((now) => (now.key === key ? { key, down: !now.down } : { key, down: ORDERS[key][0].down }));
  }
  function turn(next: number) {
    setPage(next);
    listRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView({ block: "nearest" });
  }
  const value = `${sort.key}:${sort.down}`;
  const options = (Object.keys(ORDERS) as SortKey[]).flatMap((key) => ORDERS[key].map((order, i) => ({ value: `${key}:${order.down}`, label: order.label, usual: i === 0 && key !== "plan" })));

  return (
    <>
      <div className="al2-bar">
        <span className="ac-count" aria-live="polite">
          {users.length !== total ? `${users.length} of ${total} accounts` : `${total} ${total === 1 ? "account" : "accounts"}`}
        </span>
        <label className="al2-sort">
          <span>Sort by</span>
          <select
            value={value}
            onChange={(event) => {
              const [key, down] = event.target.value.split(":");
              setSort({ key: key as SortKey, down: down === "true" });
            }}
          >
            {options.filter((item) => item.usual || item.value === value).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
      </div>
      <div className="al2-fit">
      <div className="al2" role="table" aria-label="Accounts" aria-rowcount={sorted.length + 1} ref={listRef} tabIndex={-1}>
        <div className="al2-row al2-top" role="row" aria-rowindex={1}>
          {COLUMNS.map((column) => (
            <span key={column.key} role="columnheader" data-col={column.key} aria-sort={sort.key === column.key ? (sort.down ? "descending" : "ascending") : undefined}>
              <button type="button" onClick={() => pick(column.key)}>
                {column.label}
                <i aria-hidden="true">{sort.key === column.key ? (sort.down ? "↓" : "↑") : "↕"}</i>
              </button>
            </span>
          ))}
          <span role="columnheader" data-col="go"><span className="visually-hidden">Manage</span></span>
        </div>
        {rows.map((user, i) => (
          <div key={user.id} className="al2-row" role="row" aria-rowindex={first + i + 2} data-fresh={fresh === user.id ? "1" : undefined}>
            <span role="cell" data-col="name">
              <span className="al2-face" aria-hidden="true">{(user.name.trim()[0] ?? "?").toUpperCase()}</span>
              <span className="al2-who">
                <span className="al2-name">
                  <a className="ac-open" href={`/admin/accounts/${encodeURIComponent(user.id)}`} title="See this client's details, credit, usage and payments">{user.name}</a>
                  <AccountFlags user={user} />
                </span>
                <span className="ac-meta" title={user.email}>{[user.email, user.githubLogin ? `@${user.githubLogin}` : null].filter(Boolean).join(" · ") || "No email"}</span>
              </span>
            </span>
            <span role="cell" data-col="plan">{user.plan}</span>
            <span role="cell" data-col="credit" data-alert={user.creditAlert}>{rupees(user.credit)}</span>
            <span role="cell" data-col="signin" title={user.lastSignInAt ? when(user.lastSignInAt) : undefined}>{lately(user.lastSignInAt)}</span>
            <span role="cell" data-col="repos">{user.repositories.length}<span className="al2-unit"> {user.repositories.length === 1 ? "repository" : "repositories"}</span></span>
            <span role="cell" data-col="go">
              <button type="button" className="secondary" aria-haspopup="dialog" aria-label={`Manage ${user.name}`} onClick={() => onManage(user)}>Manage</button>
            </span>
          </div>
        ))}
      </div>
      </div>
      {pages > 1 ? (
        <nav className="ms-pager al2-pager" aria-label="Pages of accounts">
          <button type="button" className="secondary" disabled={current === 0} onClick={() => turn(current - 1)}>Previous</button>
          <span aria-live="polite">{first + 1}–{first + rows.length} of {sorted.length}</span>
          <button type="button" className="secondary" disabled={current === pages - 1} onClick={() => turn(current + 1)}>Next</button>
        </nav>
      ) : null}
    </>
  );
}
