"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppShell } from "@/components/app-shell";
import { TeamActivity } from "@/components/account-log";
import { SignInNotice } from "@/components/sign-in-notice";

type Person = { id: string; name: string; email?: string; githubLogin?: string; joinedAt: string; lastSignInAt?: string; role?: "admin" | "member" };
type Invite = { id: string; email: string; createdAt: string; expiresAt: string };
type Team = { ok: boolean; role: "owner" | "admin" | "member"; you: string; owner: Person; members: Person[]; invites: Invite[] };

function day(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Team (/team): a client invites their team members. The owner types an email and gets an invite link to send
 * (WhatsApp, Slack, email); members see the team's previews, and only the owner handles billing. The owner can make
 * a member an admin, who can also invite people and add credit.
 */
export function TeamPage() {
  const [team, setTeam] = useState<Team | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/team", { credentials: "include", cache: "no-store" });
    if (res.status === 401) {
      setNeedsSignIn(true);
      return;
    }
    const body = (await res.json().catch(() => null)) as (Team & { error?: string }) | null;
    if (!res.ok || !body?.ok) {
      setError(body?.error ?? "Your team didn't load.");
      return;
    }
    setTeam(body);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy("invite");
    setError(null);
    setCopied(false);
    try {
      const res = await fetch("/api/team/invites", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; link?: string; invite?: Invite } | null;
      if (!res.ok || !body?.ok || !body.link) throw new Error(body?.error ?? "The invite wasn't made.");
      setLink({ email: body.invite?.email ?? email.trim(), url: body.link });
      setEmail("");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The invite wasn't made.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(url: string, what: string, confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setBusy(what);
    setError(null);
    try {
      const res = await fetch(url, { method: url.endsWith("/leave") ? "POST" : "DELETE", credentials: "include" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That didn't work.");
      if (url.endsWith("/leave")) {
        window.location.assign("/board");
        return;
      }
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  async function setRole(member: Person, role: "admin" | "member") {
    setBusy(member.id);
    setError(null);
    try {
      const res = await fetch(`/api/team/members/${encodeURIComponent(member.id)}/role`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "The role wasn't changed.");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The role wasn't changed.");
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const share = link
    ? `You're invited to join my team on Mayfly, where you'll see our pull request previews. Open this link to join: ${link.url}`
    : "";

  if (needsSignIn) {
    return (
      <AppShell active="team">
        <SignInNotice title="Sign in to manage your team" text="Invite your team members, and see who is on your team." />
      </AppShell>
    );
  }

  const owner = team?.role === "owner";
  const manager = team?.role === "owner" || team?.role === "admin";

  return (
    <AppShell active="team">
      <section className="board-welcome">
        <div>
          <h1 className="title-in-header">Team</h1>
          <p className="lede">
            {team && team.role === "admin"
              ? `You're an admin on ${team.owner.name}'s team. You can invite people and add credit on Billing; ${team.owner.name} handles the plan.`
              : team && !owner
                ? `You're on ${team.owner.name}'s team. You see the team's previews; ${team.owner.name} handles the plan, credit and payments.`
                : "Invite the people you work with. They see your previews and use your plan and credit. Make someone an admin to let them invite people and add credit too."}
          </p>
        </div>
      </section>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!team && !error ? <p className="help">Loading…</p> : null}

      {team && manager ? (
        <section className="board-rail-card tm-card" aria-labelledby="tm-invite-title">
          <h2 id="tm-invite-title">Invite someone</h2>
          <form className="tm-invite" onSubmit={(event) => void invite(event)}>
            <label htmlFor="tm-email">Their email</label>
            <div className="tm-row">
              <input
                id="tm-email"
                type="email"
                required
                placeholder="teammate@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <button type="submit" className="np-primary" disabled={busy === "invite"}>
                {busy === "invite" ? "Making link…" : "Make invite link"}
              </button>
            </div>
            <p className="help">Mayfly doesn&apos;t send the email: you get a link to send them yourself. It works once, for 7 days.</p>
          </form>
          {link ? (
            <div className="tm-link" role="status">
              <strong>Invite link for {link.email}</strong>
              <div className="tm-row">
                <input readOnly value={link.url} aria-label="Invite link" onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="secondary" onClick={() => void copy()}>
                  {copied ? "Copied" : "Copy link"}
                </button>
              </div>
              <p className="tm-share">
                Send it by{" "}
                <a href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noreferrer">
                  WhatsApp
                </a>{" "}
                or{" "}
                <a href={`mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent("Join my team on Mayfly")}&body=${encodeURIComponent(share)}`}>
                  email
                </a>
                .
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      {team ? (
        <section className="board-rail-card tm-card" aria-labelledby="tm-people-title">
          <h2 id="tm-people-title">People ({team.members.length + 1})</h2>
          <ul className="tm-list">
            <li>
              <div>
                <strong>
                  {team.owner.name}
                  {team.owner.id === team.you ? <span className="tm-you">you</span> : null}
                </strong>
                <span className="tm-meta">{team.owner.email ?? (team.owner.githubLogin ? `@${team.owner.githubLogin}` : "")}</span>
              </div>
              <span className="tm-role">Owner</span>
            </li>
            {team.members.map((member) => (
              <li key={member.id}>
                <div>
                  <strong>
                    {member.name}
                    {member.id === team.you ? <span className="tm-you">you</span> : null}
                  </strong>
                  <span className="tm-meta">
                    {member.email ?? (member.githubLogin ? `@${member.githubLogin}` : "")} · joined {day(member.joinedAt)}
                  </span>
                </div>
                {owner ? (
                  <div className="tm-actions">
                    <select
                        className="tm-rolepick"
                        aria-label={`Role for ${member.name}`}
                        value={member.role === "admin" ? "admin" : "member"}
                        disabled={busy === member.id}
                        onChange={(event) => void setRole(member, event.target.value === "admin" ? "admin" : "member")}
                      >
                        <option value="member">Member</option>
                        <option value="admin">Admin</option>
                      </select>
                    <button
                      type="button"
                      className="secondary tm-remove"
                      disabled={busy === member.id}
                      onClick={() => void remove(`/api/team/members/${encodeURIComponent(member.id)}`, member.id, `Remove ${member.name} from your team? They keep their sign-in but stop seeing your previews.`)}
                    >
                      Remove
                    </button>
                  </div>
                ) : member.id === team.you ? (
                  <div className="tm-actions">
                    <span className="tm-role">{member.role === "admin" ? "Admin" : "Member"}</span>
                    <button
                      type="button"
                      className="secondary tm-remove"
                      disabled={busy === "leave"}
                      onClick={() => void remove("/api/team/leave", "leave", `Leave ${team.owner.name}'s team? You'll stop seeing the team's previews.`)}
                    >
                      Leave team
                    </button>
                  </div>
                ) : (
                  <span className="tm-role">{member.role === "admin" ? "Admin" : "Member"}</span>
                )}
              </li>
            ))}
          </ul>
          {owner ? (
            <p className="help tm-roles-help">Admins can invite people and add credit. Only you change the plan, set the low-credit warning and remove people.</p>
          ) : null}
          {manager && team.invites.length > 0 ? (
            <>
              <h3 className="tm-sub">Invited, not joined yet</h3>
              <ul className="tm-list">
                {team.invites.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.email}</strong>
                      <span className="tm-meta">link works until {day(item.expiresAt)}</span>
                    </div>
                    <button
                      type="button"
                      className="secondary tm-remove"
                      disabled={busy === item.id}
                      onClick={() => void remove(`/api/team/invites/${encodeURIComponent(item.id)}`, item.id, `Cancel the invite for ${item.email}? Its link stops working.`)}
                    >
                      Cancel invite
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      {team && manager ? <TeamActivity version={team} /> : null}
    </AppShell>
  );
}
