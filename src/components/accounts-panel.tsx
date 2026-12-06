"use client";

import { useCallback, useEffect, useState } from "react";

type AccountRow = {
  id: string;
  name: string;
  email?: string;
  githubLogin?: string;
  createdAt: string;
  lastSignInAt?: string;
  repositories: string[];
  plan: string;
  credit: number;
};

type Listing = {
  users: AccountRow[];
  pending: { repository: string; githubId: number }[];
  unowned: string[];
};

function when(iso: string | undefined) {
  if (!iso) return "never";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "–" : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function rupees(amount: number) {
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/**
 * Admin: everyone who has signed in, the repositories each one owns, their plan and credit left, and repositories
 * nobody owns yet (those stay on the server's own plan and credit). An admin can give a repository to an account
 * or free it again.
 */
export function AccountsPanel() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [repository, setRepository] = useState("");
  const [userId, setUserId] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/accounts", { cache: "no-store", credentials: "include" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load the accounts.");
      setListing({ users: body.users, pending: body.pending, unowned: body.unowned });
      setError(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't load the accounts.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function assign(repo: string, owner: string | null) {
    setBusy(repo);
    try {
      const response = await fetch("/api/admin/repo-owners", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository: repo, userId: owner }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "That didn't save.");
      setRepository("");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't save.");
    } finally {
      setBusy(null);
    }
  }

  const users = listing?.users ?? [];

  return (
    <section className="panel config-check ac-panel" id="accounts" aria-label="Accounts">
      <h2>Accounts</h2>
      <p className="help">
        People who have signed in, and the repositories billed to each of them. Repositories nobody owns use the
        server&apos;s own plan and credit, as before.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!listing ? (
        <p className="help">Loading…</p>
      ) : users.length === 0 ? (
        <p className="ac-empty">Nobody has signed in yet. Accounts appear here after someone signs in with GitHub or an email link.</p>
      ) : (
        <ul className="ac-list">
          {users.map((user) => (
            <li key={user.id}>
              <div className="ac-who">
                <strong>{user.name}</strong>
                <span className="ac-meta">
                  {[user.email, user.githubLogin ? `@${user.githubLogin}` : null].filter(Boolean).join(" · ")}
                </span>
                <span className="ac-meta">
                  Joined {when(user.createdAt)} · last signed in {when(user.lastSignInAt)}
                </span>
              </div>
              <div className="ac-ledger">
                <span className="adm-chip">{user.plan}</span>
                <span className="ac-credit">{rupees(user.credit)} credit</span>
              </div>
              <div className="ac-repos">
                {user.repositories.length === 0 ? (
                  <span className="ac-meta">No repositories yet</span>
                ) : (
                  user.repositories.map((repo) => (
                    <span key={repo} className="ac-repo mono">
                      {repo}
                      <button
                        type="button"
                        className="ac-free"
                        disabled={busy === repo}
                        aria-label={`Take ${repo} away from ${user.name}`}
                        title="Take this repository away (it goes back to the server's plan)"
                        onClick={() => void assign(repo, null)}
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {listing && listing.pending.length > 0 ? (
        <p className="help">
          Waiting for their owner to sign in with GitHub: {listing.pending.map((item) => item.repository).join(", ")}.
        </p>
      ) : null}

      {users.length > 0 ? (
        <form
          className="ac-assign"
          onSubmit={(event) => {
            event.preventDefault();
            if (repository.trim() && userId) void assign(repository.trim(), userId);
          }}
        >
          <label>
            <span>Repository</span>
            <input
              list="ac-unowned"
              placeholder="owner/name"
              value={repository}
              onChange={(event) => setRepository(event.target.value)}
              required
            />
            <datalist id="ac-unowned">
              {(listing?.unowned ?? []).map((repo) => (
                <option key={repo} value={repo} />
              ))}
            </datalist>
          </label>
          <label>
            <span>Account</span>
            <select value={userId} onChange={(event) => setUserId(event.target.value)} required>
              <option value="">Choose…</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                  {user.email ? ` (${user.email})` : ""}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="secondary" disabled={Boolean(busy)}>
            Give to account
          </button>
        </form>
      ) : null}
      {listing && listing.unowned.length > 0 ? (
        <p className="help">Not owned by anyone: {listing.unowned.join(", ")}.</p>
      ) : null}
    </section>
  );
}
