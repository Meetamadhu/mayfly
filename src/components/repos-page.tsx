"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { SignInNotice } from "@/components/sign-in-notice";
import { RepoDatabase } from "@/components/repo-database";
import { RepoVars } from "@/components/repo-vars";
import { RepoDomain } from "@/components/repo-domain";

type Repo = { repository: string; previews: number; building: boolean };
type Request = { id: string; repository: string; at: string; by: string; note?: string };
type Listing = { ok: boolean; repositories: Repo[]; requests: Request[]; canRequest: boolean; limit?: { plan: string; max: number } | null };

function day(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Repositories (/repositories): the repositories connected to this account, and asking for another one. The Mayfly
 * admin approves each request; until then it waits here and can be cancelled.
 */
export function ReposPage() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [repository, setRepository] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [varsFor, setVarsFor] = useState<string | null>(null);
  const [dbFor, setDbFor] = useState<string | null>(null);
  const [domainFor, setDomainFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/repos", { credentials: "include", cache: "no-store" });
    if (res.status === 401) {
      setNeedsSignIn(true);
      return;
    }
    const body = (await res.json().catch(() => null)) as (Listing & { error?: string }) | null;
    if (!res.ok || !body?.ok) {
      setError(body?.error ?? "Your repositories didn't load.");
      return;
    }
    setListing(body);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (!repository.trim() || busy) return;
    setBusy("ask");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/repos/requests", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository: repository.trim(), note: note.trim() || undefined }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; request?: Request } | null;
      if (!res.ok || !body?.ok) {
        // A teammate may have used the plan's last repository meanwhile: show the page as it is now.
        if ((body as { code?: string } | null)?.code === "plan_limit") await load();
        throw new Error(body?.error ?? "That request didn't go through.");
      }
      setNotice(`Asked for ${body.request?.repository ?? repository.trim()}. The Mayfly team will connect it and you'll see it here.`);
      setRepository("");
      setNote("");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That request didn't go through.");
    } finally {
      setBusy(null);
    }
  }

  async function cancel(request: Request) {
    if (busy) return;
    setBusy(request.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/repos/requests/${encodeURIComponent(request.id)}`, { method: "DELETE", credentials: "include" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't cancel that request.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't cancel that request.");
    } finally {
      setBusy(null);
    }
  }

  if (needsSignIn) {
    return (
      <AppShell active="repos">
        <SignInNotice title="Sign in to see your repositories" text="See the repositories connected to your account, and ask for more." />
      </AppShell>
    );
  }

  const repos = listing?.repositories ?? [];
  const requests = listing?.requests ?? [];
  const limit = listing?.limit ?? null;
  const used = new Set([...repos, ...requests].map((item) => item.repository)).size;
  const full = limit !== null && used >= limit.max;
  const included = limit ? `${limit.max} ${limit.max === 1 ? "repository" : "repositories"}` : "";

  return (
    <AppShell active="repos">
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Repositories</h1>
          <p className="lede">
            Each pull request on these repositories gets its own preview, billed to your plan. Set each repository&apos;s
            environment variables and secrets under Variables, give each preview its own test database under Database, and open its previews on your
            own domain under Domain.{full ? "" : " Ask for a repository below and the Mayfly team will connect it."}
          </p>
        </div>
      </section>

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

      {/* While the first request waits, an empty Connected card would only contradict it. */}
      {listing && (repos.length > 0 || requests.length === 0) ? (
        <section className="board-rail-card tm-card" aria-labelledby="rp-list-title">
          <h2 id="rp-list-title">Connected</h2>
          {repos.length === 0 ? (
            <p className="help">No repositories yet.{listing.canRequest ? " Ask for your first one below." : ""}</p>
          ) : (
            <ul className="tm-list rp-list">
              {repos.map((repo) => (
                <li key={repo.repository}>
                  <div>
                    <strong>{repo.repository}</strong>
                    <span className="tm-meta">
                      {repo.previews === 0 ? "No previews right now" : `${repo.previews} ${repo.previews === 1 ? "preview" : "previews"} running or asleep`}
                    </span>
                  </div>
                  <div className="tm-actions">
                    {listing.canRequest ? (
                      <button
                        type="button"
                        className="secondary rp-open"
                        aria-expanded={varsFor === repo.repository}
                        onClick={() => {
                          setVarsFor(varsFor === repo.repository ? null : repo.repository);
                          setDbFor(null);
                          setDomainFor(null);
                        }}
                      >
                        Variables
                      </button>
                    ) : null}
                    {listing.canRequest ? (
                      <button
                        type="button"
                        className="secondary rp-open"
                        aria-expanded={dbFor === repo.repository}
                        onClick={() => {
                          setDbFor(dbFor === repo.repository ? null : repo.repository);
                          setVarsFor(null);
                          setDomainFor(null);
                        }}
                      >
                        Database
                      </button>
                    ) : null}
                    {listing.canRequest ? (
                      <button
                        type="button"
                        className="secondary rp-open"
                        aria-expanded={domainFor === repo.repository}
                        onClick={() => {
                          setDomainFor(domainFor === repo.repository ? null : repo.repository);
                          setVarsFor(null);
                          setDbFor(null);
                        }}
                      >
                        Domain
                      </button>
                    ) : null}
                    {repo.building ? (
                      <a className="secondary rp-open" href={`/board?q=${encodeURIComponent(repo.repository)}`}>
                        See previews
                      </a>
                    ) : (
                      <span className="adm-chip rp-wait" title="The Mayfly team still has to finish setting it up">
                        Being set up
                      </span>
                    )}
                  </div>
                  {varsFor === repo.repository ? <RepoVars repository={repo.repository} onClose={() => setVarsFor(null)} /> : null}
                  {dbFor === repo.repository ? <RepoDatabase repository={repo.repository} onClose={() => setDbFor(null)} /> : null}
                  {domainFor === repo.repository ? <RepoDomain repository={repo.repository} onClose={() => setDomainFor(null)} /> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {listing && requests.length > 0 ? (
        <section className="board-rail-card tm-card" aria-labelledby="rp-req-title">
          <h2 id="rp-req-title">Waiting for approval</h2>
          <ul className="tm-list rp-list">
            {requests.map((request) => (
              <li key={request.id}>
                <div>
                  <strong>{request.repository}</strong>
                  <span className="tm-meta">
                    Asked by {request.by} on {day(request.at)}
                    {request.note ? ` · “${request.note}”` : ""}
                  </span>
                </div>
                {listing.canRequest ? (
                  <button type="button" className="secondary" disabled={busy === request.id} onClick={() => void cancel(request)}>
                    {busy === request.id ? "Cancelling…" : "Cancel"}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {listing?.canRequest && limit && full ? (
        <section className="board-rail-card tm-card" aria-labelledby="rp-limit-title">
          <h2 id="rp-limit-title">
            The {limit.plan} includes {included}
          </h2>
          <p className="help">
            {repos.length >= limit.max ? (
              <>
                <a href="/pricing">Move to Pay as you go</a> to add more repositories, or <a href="/contact">contact us</a> to switch to a
                different one.
              </>
            ) : requests.length > limit.max ? (
              <>
                You have {requests.length} requests waiting. Cancel the ones you don&apos;t need, or <a href="/pricing">move to Pay as you go</a>{" "}
                to connect them all.
              </>
            ) : (
              <>
                Cancel your request above to ask for a different repository, or <a href="/pricing">move to Pay as you go</a> to add more.
              </>
            )}
          </p>
        </section>
      ) : listing?.canRequest ? (
        <section className="board-rail-card tm-card" aria-labelledby="rp-ask-title">
          <h2 id="rp-ask-title">Add a repository</h2>
          <form className="tm-invite" onSubmit={(event) => void ask(event)}>
            <label htmlFor="rp-repo">GitHub repository</label>
            <div className="tm-row">
              <input
                id="rp-repo"
                required
                autoComplete="off"
                placeholder="owner/name or https://github.com/owner/name"
                value={repository}
                onChange={(event) => setRepository(event.target.value)}
              />
            </div>
            <label htmlFor="rp-note">Anything we should know (optional)</label>
            <div className="tm-row">
              <input
                id="rp-note"
                maxLength={300}
                placeholder="e.g. the app is in the web/ folder"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <button type="submit" className="np-primary" disabled={busy === "ask"}>
                {busy === "ask" ? "Sending…" : "Ask to connect"}
              </button>
            </div>
            <p className="help">
              {limit ? `The ${limit.plan} includes ${included}. ` : ""}
              The Mayfly team approves each repository. Private repositories also need the Mayfly GitHub app installed on them;
              we&apos;ll tell you if that&apos;s needed.
            </p>
          </form>
        </section>
      ) : listing ? (
        <p className="help">Your team owner or a team admin can ask for more repositories.</p>
      ) : null}
    </AppShell>
  );
}
