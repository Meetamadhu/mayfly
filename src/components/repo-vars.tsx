"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { parseDotEnv } from "@/lib/dotenv";

type VarView = { name: string; build: boolean; updatedAt: string; readable: boolean };
type Listing = { ok: boolean; repository: string; keyConfigured: boolean; vars: VarView[]; reserved: string | null; maxVars: number };
type Row = { key: number; name: string; value: string; saved: VarView | null; build: boolean; show: boolean };

let rowKey = 0;
const newRow = (over: Partial<Row> = {}): Row => ({ key: (rowKey += 1), name: "", value: "", saved: null, build: false, show: false, ...over });
const rowsFor = (listing: Listing) => listing.vars.map((item) => newRow({ name: item.name, saved: item, build: item.build }));

function day(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Environment variables and secrets for one of the client's repositories (Repositories page, owner and team admins).
 * Saved values never come back from the server: the page shows names and dates, and typing a value replaces it.
 */
export function RepoVars({ repository, onClose }: { repository: string; onClose: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [paste, setPaste] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [owner, name] = repository.split("/");
  const url = `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/vars`;
  const id = repository.replace(/[^\w-]/g, "-");

  const load = useCallback(async () => {
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    const body = (await res.json().catch(() => null)) as (Listing & { error?: string }) | null;
    if (!res.ok || !body?.ok) {
      setError(body?.error ?? "The variables didn't load.");
      return;
    }
    setListing(body);
    setRows(rowsFor(body));
    setDirty(false);
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  function edit(key: number, change: Partial<Row>) {
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));
    setDirty(true);
    setNotice(null);
  }

  function addFromPaste() {
    const parsed = parseDotEnv(paste ?? "");
    if (!parsed.length) {
      setError("No NAME=value lines found to add.");
      return;
    }
    setRows((list) => {
      const next = list.map((row) => ({ ...row }));
      for (const item of parsed) {
        const found = next.find((row) => row.name === item.name);
        if (found) found.value = item.value;
        else next.push(newRow({ name: item.name, value: item.value }));
      }
      return next;
    });
    setPaste(null);
    setDirty(true);
    setError(null);
    setNotice(`${parsed.length} ${parsed.length === 1 ? "variable" : "variables"} added below. Save to keep them.`);
  }

  function close() {
    if (dirty && !window.confirm("Close without saving your changes?")) return;
    onClose();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const vars = [];
    for (const row of rows) {
      const varName = row.name.trim();
      if (!varName && !row.value) continue;
      if (!varName) {
        setError("A variable is missing its name.");
        return;
      }
      const keeps = row.value === "" && row.saved && row.saved.name === varName && row.saved.readable;
      if (!keeps && row.value === "") {
        setError(`Enter a value for ${varName}.`);
        return;
      }
      vars.push(keeps ? { name: varName, build: row.build } : { name: varName, value: row.value, build: row.build });
    }
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vars }),
      });
      const body = (await res.json().catch(() => null)) as (Listing & { error?: string }) | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "The variables weren't saved. Try again.");
      setListing(body);
      setRows(rowsFor(body));
      setDirty(false);
      setNotice("Saved. New previews get these variables. Open previews pick them up on their next commit or when rebuilt.");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The variables weren't saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="rv-panel ps-vars" onSubmit={(event) => void save(event)} aria-labelledby={`rv-${id}`}>
      <div className="rv-head">
        <h3 id={`rv-${id}`}>Variables and secrets</h3>
        <button type="button" className="ps-link" onClick={close}>
          Close
        </button>
      </div>
      <p className="help">
        Every preview of {repository} gets these, like a <code>.env</code> file. Values are encrypted, and once saved they are never shown again,
        to you or anyone else. Type a new value to replace one. Use test keys and test databases here, not your live ones.
      </p>
      {listing && !listing.keyConfigured ? (
        <p className="ps-banner ps-banner-key" role="status">
          Variables aren&apos;t turned on for this server yet. Contact the Mayfly team.
        </p>
      ) : null}
      {listing?.reserved ? (
        <p className="help">
          <code>{listing.reserved}</code> is set by this repository&apos;s sandbox database.
        </p>
      ) : null}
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
          {rows.length ? (
            <ul className="ps-rows">
              {rows.map((row) => {
                const needsValue = Boolean(row.saved && !row.saved.readable);
                return (
                  <li key={row.key} className="ps-row" data-problem={needsValue ? "1" : undefined}>
                    <label className="ps-cell">
                      <span>Name</span>
                      <input
                        className="mono"
                        value={row.name}
                        placeholder="STRIPE_TEST_KEY"
                        spellCheck={false}
                        autoComplete="off"
                        maxLength={100}
                        onChange={(event) => edit(row.key, { name: event.target.value.replace(/\s/g, "") })}
                      />
                    </label>
                    <label className="ps-cell ps-cell-value">
                      <span>Value</span>
                      <input
                        className="mono"
                        type={row.show ? "text" : "password"}
                        value={row.value}
                        placeholder={
                          needsValue ? "Can't be read any more. Enter it again" : row.saved ? `Saved ${day(row.saved.updatedAt)}. Type to replace` : "Value"
                        }
                        spellCheck={false}
                        autoComplete="new-password"
                        onChange={(event) => edit(row.key, { value: event.target.value })}
                      />
                    </label>
                    <div className="ps-row-tools">
                      <label className="ps-check">
                        <input type="checkbox" checked={row.build} onChange={(event) => edit(row.key, { build: event.target.checked })} />
                        Needed while building
                      </label>
                      {row.value ? (
                        <button type="button" className="ps-link" onClick={() => edit(row.key, { show: !row.show })}>
                          {row.show ? "Hide" : "Show"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ps-link ps-remove"
                        onClick={() => {
                          setRows((list) => list.filter((item) => item.key !== row.key));
                          setDirty(true);
                          setNotice(null);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="ps-empty">No variables yet.</p>
          )}
          <div className="ps-add">
            <button
              type="button"
              className="np-secondary"
              disabled={rows.length >= listing.maxVars}
              onClick={() => setRows((list) => [...list, newRow()])}
            >
              + Add variable
            </button>
            <button type="button" className="np-secondary" onClick={() => setPaste(paste === null ? "" : null)}>
              Paste a .env file
            </button>
          </div>
          {paste !== null ? (
            <div className="ps-paste">
              <label htmlFor={`rv-paste-${id}`}>Paste NAME=value lines. Comments and blank lines are skipped.</label>
              <textarea
                id={`rv-paste-${id}`}
                rows={6}
                className="mono"
                spellCheck={false}
                autoComplete="off"
                value={paste}
                onChange={(event) => setPaste(event.target.value)}
              />
              <div className="ps-add">
                <button type="button" className="np-secondary" onClick={addFromPaste}>
                  Add these
                </button>
                <button type="button" className="ps-link" onClick={() => setPaste(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
          <p className="help ps-build-help">
            <strong>Needed while building</strong> is for values the app bakes in when it builds, like <code>NEXT_PUBLIC_</code> ones. They can end
            up inside the built app, so only tick it for values that aren&apos;t secret.
          </p>
          <div className="ps-add">
            <button type="submit" className="np-primary" disabled={busy || !dirty}>
              {busy ? "Saving…" : "Save variables"}
            </button>
          </div>
        </>
      ) : null}
    </form>
  );
}
