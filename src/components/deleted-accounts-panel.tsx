"use client";

import { useEffect, useState } from "react";
import { adminGet } from "@/components/admin-frame";
import type { DeletedRow } from "@/lib/deleted-accounts";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function stayed(row: DeletedRow) {
  if (!row.createdAt) return null;
  const days = Math.max(0, Math.round((Date.parse(row.deletedAt) - Date.parse(row.createdAt)) / 86_400_000));
  return days === 0 ? "the day they joined" : days === 1 ? "after 1 day" : days < 60 ? `after ${days} days` : `after ${Math.round(days / 30)} months`;
}

/** Admin → Accounts → Deleted: who went, when, who did it and why. */
export function DeletedAccountsPanel() {
  const [rows, setRows] = useState<DeletedRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [by, setBy] = useState<"all" | "self" | "admin">("all");

  useEffect(() => {
    let live = true;
    const load = () =>
      adminGet<{ deleted: DeletedRow[] }>("/api/admin/deleted-accounts").then(
        (body) => live && (setRows(body.deleted), setError(null)),
        (problem: unknown) => live && setError(problem instanceof Error ? problem.message : "Couldn't load the list."),
      );
    void load();
    // Someone may just have been deleted in the list of accounts, which shares this page.
    const again = () => void load();
    window.addEventListener("hashchange", again);
    window.addEventListener("mayfly:section-part", again);
    return () => {
      live = false;
      window.removeEventListener("hashchange", again);
      window.removeEventListener("mayfly:section-part", again);
    };
  }, []);

  const shown = rows?.filter((row) => by === "all" || row.by === by) ?? [];
  const count = (which: "all" | "self" | "admin") => rows?.filter((row) => which === "all" || row.by === which).length ?? 0;

  return (
    <section className="panel config-check ac-panel" id="deleted-accounts" aria-labelledby="da-title">
      <div className="ac-head">
        <h2 id="da-title">Deleted accounts</h2>
        {rows?.length ? (
          <a className="np-secondary" href="/api/admin/deleted-accounts.csv" download>
            Download CSV
          </a>
        ) : null}
      </div>
      <p className="help ac-intro">Kept for a year, with most of each email hidden. Payments and invoices of deleted clients stay in Payments.</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!rows && !error ? <p className="help">Loading…</p> : null}
      {rows && rows.length === 0 ? <p className="ac-empty">Nobody has been deleted.</p> : null}
      {rows?.length ? (
        <>
          <div className="md-ui">
            <div className="md-switch da-switch" role="group" aria-label="Deleted by">
              {([["all", "All"], ["self", "By themselves"], ["admin", "By you"]] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={by === id} onClick={() => setBy(id)}>
                  {label} ({count(id)})
                </button>
              ))}
            </div>
          </div>
          {shown.length ? (
            <ul className="da-list">
              {shown.map((row, i) => (
                <li key={`${row.deletedAt}-${i}`}>
                  <div>
                    <strong>{row.name}</strong>
                    <span className="ac-meta">{[row.email, row.kind === "member" ? "Team member" : row.plan, row.paid ? "Paid client" : null].filter(Boolean).join(" · ")}</span>
                  </div>
                  <p>{row.reason ? `“${row.reason}”` : <span className="ac-meta">No reason given</span>}</p>
                  <div>
                    <span>{row.by === "self" ? "By themselves" : "By you"}</span>
                    <span className="ac-meta">
                      <time dateTime={row.deletedAt}>{day(row.deletedAt)}</time>
                      {stayed(row) ? `, ${stayed(row)}` : ""}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ac-empty">Nobody here.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
