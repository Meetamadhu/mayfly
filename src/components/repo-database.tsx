"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Kind = "postgres" | "mysql" | "mongo";
type DbView = { kind: Kind; envName: string; seed: "empty" | "template" | "script"; template?: string; script?: string };
type Listing = { ok: boolean; repository: string; database: DbView | null; available: Kind[]; problem: string | null; maxScriptChars: number };
type Form = { kind: Kind | "none"; envName: string; seed: "empty" | "template" | "script"; script: string };

const LABEL: Record<Kind, string> = { postgres: "Postgres", mysql: "MySQL", mongo: "MongoDB" };
const DEFAULT_NAME: Record<Kind, string> = { postgres: "DATABASE_URL", mysql: "DATABASE_URL", mongo: "MONGODB_URI" };
const EXAMPLE: Record<Kind, string> = {
  postgres: "CREATE TABLE users (id serial PRIMARY KEY, name text);\nINSERT INTO users (name) VALUES ('Test user');",
  mysql: "CREATE TABLE users (id int AUTO_INCREMENT PRIMARY KEY, name varchar(100));\nINSERT INTO users (name) VALUES ('Test user');",
  mongo: '{ "users": [ { "name": "Test user" } ] }',
};

const formFor = (db: DbView | null): Form => ({ kind: db?.kind ?? "none", envName: db?.envName ?? "", seed: db?.seed ?? "empty", script: db?.script ?? "" });

/**
 * The database each preview of one of the client's repositories gets (Repositories page, owner and team admins).
 * Every preview gets its own fresh database and login, loaded with the test data saved here, and removed with it.
 */
export function RepoDatabase({ repository, onClose }: { repository: string; onClose: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [form, setForm] = useState<Form>(formFor(null));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [owner, name] = repository.split("/");
  const url = `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/database`;
  const id = repository.replace(/[^\w-]/g, "-");

  const show = useCallback((body: Listing) => {
    setListing(body);
    setForm(formFor(body.database));
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    const body = (await res.json().catch(() => null)) as (Listing & { error?: string }) | null;
    if (!res.ok || !body?.ok) {
      setError(body?.error ?? "The database settings didn't load.");
      return;
    }
    show(body);
  }, [url, show]);

  useEffect(() => {
    void load();
  }, [load]);

  function edit(change: Partial<Form>) {
    setForm((current) => ({ ...current, ...change }));
    setDirty(true);
    setNotice(null);
  }

  function close() {
    if (dirty && !window.confirm("Close without saving your changes?")) return;
    onClose();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const kept = listing?.database;
    const database =
      form.kind === "none"
        ? null
        : {
            kind: form.kind,
            envName: form.envName.trim(),
            seed: form.seed,
            ...(form.seed === "script" ? { script: form.script } : {}),
            // The Mayfly team's template can be kept as it is, not changed.
            ...(form.seed === "template" && kept?.template ? { template: kept.template } : {}),
          };
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ database }),
      });
      const body = (await res.json().catch(() => null)) as (Listing & { error?: string }) | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "The database settings weren't saved. Try again.");
      show(body);
      setNotice(
        database
          ? "Saved. New previews get their own database. Open previews get one on their next commit or when rebuilt."
          : "Saved. New previews start without a database. Databases of open previews are removed when those previews close.",
      );
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The database settings weren't saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const choices: (Kind | "none")[] = ["none", ...(listing?.available ?? [])];
  // A kind the server can't make any more stays visible, so the client sees what's saved.
  if (listing?.database && !choices.includes(listing.database.kind)) choices.push(listing.database.kind);
  const kind = form.kind === "none" ? null : form.kind;

  return (
    <form className="rv-panel ps-vars" onSubmit={(event) => void save(event)} aria-labelledby={`rdb-${id}`}>
      <div className="rv-head">
        <h3 id={`rdb-${id}`}>Database for each preview</h3>
        <button type="button" className="ps-link" onClick={close}>
          Close
        </button>
      </div>
      <p className="help">
        Give every preview of {repository} its own fresh database, loaded with your test data, so a pull request never touches real data. Each one
        has its own login that can reach only that database, and it&apos;s removed when the pull request closes.
      </p>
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
      {!listing && !error ? <p className="help">Loading…</p> : null}

      {listing ? (
        <>
          {listing.available.length === 0 && !listing.database ? (
            <p className="ps-banner ps-banner-key" role="status">
              Databases for previews aren&apos;t turned on for this server yet. Contact the Mayfly team.
            </p>
          ) : (
            <div className="ps-seg" role="radiogroup" aria-label="Database">
              {choices.map((choice) => (
                <label key={choice} className="ps-check" data-on={form.kind === choice ? "1" : undefined}>
                  <input
                    type="radio"
                    name={`rdb-kind-${id}`}
                    checked={form.kind === choice}
                    onChange={() => {
                      const keepsTemplate = listing.database?.seed === "template" && listing.database.kind === choice;
                      edit({ kind: choice, seed: form.seed === "template" && !keepsTemplate ? "empty" : form.seed });
                    }}
                  />
                  {choice === "none" ? "None" : LABEL[choice]}
                </label>
              ))}
            </div>
          )}
          {kind ? (
            <>
              {listing.problem && listing.database?.kind === kind ? (
                <p className="ps-banner ps-banner-key" role="status">
                  {LABEL[kind]} databases aren&apos;t available on this server right now, so previews can&apos;t start with one. Contact the Mayfly team.
                </p>
              ) : null}
              <label className="ps-cell">
                <span>Variable your app reads</span>
                <input
                  className="mono"
                  value={form.envName}
                  placeholder={DEFAULT_NAME[kind]}
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={100}
                  onChange={(event) => edit({ envName: event.target.value.replace(/\s/g, "") })}
                />
              </label>
              <label className="ps-cell">
                <span>Starts with</span>
                <select value={form.seed} onChange={(event) => edit({ seed: event.target.value as Form["seed"] })}>
                  <option value="empty">Nothing (an empty database)</option>
                  <option value="script">{kind === "mongo" ? "Test data from JSON" : "Test data from a SQL script"}</option>
                  {listing.database?.seed === "template" && listing.database.kind === kind ? (
                    <option value="template">A copy of the database the Mayfly team set up</option>
                  ) : null}
                </select>
              </label>
              {form.seed === "script" ? (
                <label className="ps-cell">
                  <span>{kind === "mongo" ? 'JSON like { "users": [ { "name": "Ann" } ] }' : "SQL, run once on each new database"}</span>
                  <textarea
                    rows={8}
                    className="mono"
                    spellCheck={false}
                    value={form.script}
                    placeholder={EXAMPLE[kind]}
                    maxLength={listing.maxScriptChars}
                    onChange={(event) => edit({ script: event.target.value })}
                  />
                </label>
              ) : null}
              <p className="help ps-build-help">
                Use made-up test data only: it&apos;s saved with these settings, and the preview&apos;s code can read it.{" "}
                {kind === "postgres" ? "Use plain SQL (pg_dump --inserts works), not psql commands or COPY … FROM STDIN." : null}
              </p>
            </>
          ) : null}
          {listing.available.length > 0 || listing.database ? (
            <div className="ps-add">
              <button type="submit" className="np-primary" disabled={busy || !dirty}>
                {busy ? "Saving…" : "Save database"}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </form>
  );
}
