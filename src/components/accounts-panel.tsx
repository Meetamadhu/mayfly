"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { showPart, useSectionPart } from "@/lib/section-menus";
import { AccountFlags, AccountList, rupees, when, type AccountRow } from "@/components/account-list";
import { ActionToast } from "@/components/action-toast";

type RepoRequestRow = {
  id: string;
  repository: string;
  at: string;
  by: string;
  note?: string;
  accountId: string;
  account: string;
  building: boolean;
  takenBy: string | null;
  overLimit?: string | null;
};

type ServerLedger = { plan: string; credit: number; payments: number; chosen: boolean };

type Listing = {
  server?: ServerLedger;
  users: AccountRow[];
  pending: { repository: string; githubId: number }[];
  unowned: string[];
  /** Live previews, awake hours and cost this month for each listed repository. */
  repos: Record<string, RepoStat>;
};

type RepoStat = { previews: number; awakeHours: number; monthCost: number };

const NO_STAT: RepoStat = { previews: 0, awakeHours: 0, monthCost: 0 };

type AccountFilter = "all" | "clients" | "members" | "low" | "paused" | "payg" | "sandbox" | "unused";

const FILTERS: { id: AccountFilter; label: string }[] = [
  { id: "all", label: "Everyone" },
  { id: "clients", label: "Clients (team owners)" },
  { id: "members", label: "Team members" },
  { id: "low", label: "Low or no credit" },
  { id: "paused", label: "Paused" },
  { id: "payg", label: "Pay as you go" },
  { id: "sandbox", label: "Sandbox" },
  { id: "unused", label: "Never signed in" },
];

function matchesFilter(user: AccountRow, filter: AccountFilter) {
  switch (filter) {
    case "clients":
      return !user.teamOf;
    case "members":
      return Boolean(user.teamOf);
    case "low":
      return Boolean(user.creditAlert);
    case "paused":
      return Boolean(user.suspendedAt);
    case "payg":
      return !user.teamOf && user.plan === "Pay as you go";
    case "sandbox":
      return !user.teamOf && user.plan === "Sandbox";
    case "unused":
      return !user.lastSignInAt;
    default:
      return true;
  }
}

/** Name, email, GitHub login, team owner or repository, ignoring case. */
function matchesSearch(user: AccountRow, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [user.name, user.email, user.githubLogin, user.teamOf, ...user.repositories].filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

/**
 * Admin: everyone who has signed in, the repositories each one owns, their plan and credit left, and repositories
 * nobody owns yet (those stay on the server's own plan and credit). An admin can give a repository to an account
 * or take it away again. One row for each account (account-list.tsx); what can be done to one is in the side panel.
 */
export function AccountsPanel() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [repository, setRepository] = useState("");
  const [declining, setDeclining] = useState<{ id: string; reason: string } | null>(null);
  const [userId, setUserId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  /** The Add client form, opened from the button next to the heading. */
  const [addOpen, setAddOpen] = useState(false);
  // Result of the Add client / Give to account forms, shown right under the form (the top of the panel can be
  // off screen when there are many accounts), and the account just made, highlighted for a few seconds.
  const clearMessages = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);
  const [formNote, setFormNote] = useState<{ form: "create" | "assign"; ok: boolean; text: string } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pwValue, setPwValue] = useState("");
  const [limitValue, setLimitValue] = useState("");
  const [resetFor, setResetFor] = useState<{ id: string; name: string; email: string | null; link: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [requests, setRequests] = useState<RepoRequestRow[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AccountFilter>("all");
  const [deleteFor, setDeleteFor] = useState<AccountRow | null>(null);
  const [deleteTyped, setDeleteTyped] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteRef = useRef<HTMLDialogElement>(null);
  /** The account open in the side panel, where everything that can be done to one is. */
  const [manageId, setManageId] = useState<string | null>(null);
  const manageRef = useRef<HTMLDialogElement>(null);
  const [serverTo, setServerTo] = useState("");

  useEffect(() => {
    if (!fresh) return;
    const timer = window.setTimeout(() => setFresh(null), 6000);
    return () => window.clearTimeout(timer);
  }, [fresh]);

  useEffect(() => {
    // ?q= (from "Manage account" on a client's page) opens the list on that client.
    setQuery((new URLSearchParams(window.location.search).get("q") ?? "").slice(0, 254));
  }, []);

  // A link to #accounts (the "See accounts" button) opens before the panels above have loaded and pushed this one
  // down, so go there once the list is in, and again while the page settles, until the admin scrolls.
  // The menu beside the page picks the filter through the address, and the list's own box writes it there.
  const part = useSectionPart("accounts");
  useEffect(() => {
    if (FILTERS.some((item) => item.id === part)) setFilter(part as AccountFilter);
  }, [part]);
  const repositoriesOnly = part === "repositories";
  const listed = listing !== null;
  useEffect(() => {
    if (!listed || window.location.hash !== "#accounts") return;
    const go = () => document.getElementById("accounts")?.scrollIntoView({ block: "start" });
    const observer = new ResizeObserver(go);
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const name of ["wheel", "touchstart", "keydown", "mousedown"]) window.removeEventListener(name, stop);
    };
    const timer = window.setTimeout(stop, 2500);
    for (const name of ["wheel", "touchstart", "keydown", "mousedown"]) window.addEventListener(name, stop, { passive: true });
    go();
    observer.observe(document.body);
    return stop;
  }, [listed]);

  useEffect(() => {
    const dialog = deleteRef.current;
    if (!dialog || !deleteFor || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("[data-confirm]")?.focus();
  }, [deleteFor]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/accounts", { cache: "no-store", credentials: "include" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't load the accounts.");
      setListing({ users: body.users, pending: body.pending, unowned: body.unowned, server: body.server, repos: body.repos ?? {} });
      setError(null);
      const asked = await fetch("/api/admin/repo-requests", { cache: "no-store", credentials: "include" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
      setRequests(Array.isArray(asked?.requests) ? asked.requests : []);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't load the accounts.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function answerRequest(request: RepoRequestRow, approve: boolean, reason = "") {
    if (busy) return;
    setBusy(`req:${request.id}`);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/repo-requests/${encodeURIComponent(request.id)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "That didn't go through.");
      setDeclining(null);
      const told: string[] = body.emailed ?? [];
      const mailed = [
        told.length ? ` We emailed ${told.join(" and ")}.` : "",
        body.mailProblem ? ` ${told.length ? "One email wasn't sent" : "No email was sent"}: ${String(body.mailProblem).replace(/[.!]?$/, ".")}` : "",
      ].join("");
      setNotice(
        approve
          ? `${request.repository} now belongs to ${request.account}.${mailed}` +
              (body.building ? "" : " It can't build yet: add it to PREVIEW_REPOS or install the Mayfly GitHub app on it, and point its webhook here.")
          : `Declined ${request.repository}.${mailed}`,
      );
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't go through.");
    } finally {
      setBusy(null);
    }
  }

  async function assign(repo: string, owner: string | null, fromForm = false) {
    setBusy(repo);
    if (fromForm) setFormNote(null);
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
      if (fromForm) {
        const to = users.find((user) => user.id === owner);
        setFormNote({ form: "assign", ok: true, text: `Gave ${repo} to ${to?.name ?? "that account"}.` });
        if (owner) setFresh(owner);
      } else {
        const to = users.find((user) => user.id === owner);
        setNotice(owner ? `${repo} now belongs to ${to?.name ?? "that account"}.` : `${repo} is back on the server's own plan.`);
        setError(null);
      }
      await load();
    } catch (problem) {
      const text = problem instanceof Error ? problem.message : "That didn't save.";
      if (fromForm) setFormNote({ form: "assign", ok: false, text });
      else setError(text);
    } finally {
      setBusy(null);
    }
  }

  async function createUser() {
    setBusy("create");
    setNotice(null);
    setFormNote(null);
    try {
      // Give up after 20 seconds with a clear message, rather than a button that seems to do nothing.
      const response = await fetch("/api/admin/accounts", {
        method: "POST",
        credentials: "include",
        signal: AbortSignal.timeout(20_000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), email: newEmail.trim(), ...(newPassword ? { password: newPassword } : {}) }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "That account wasn't created.");
      setFormNote({
        form: "create",
        ok: true,
        text:
          `Created ${body.user.name} (${body.user.email}). ` +
          (newPassword
            ? "They sign in at /signin with that email and the password you set."
            : "They can't sign in until they have a password: click Manage on their row, then Reset link, and send it to them."),
      });
      setFresh(body.user.id);
      setError(null);
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setAddOpen(false);
      await load();
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === "TimeoutError") {
        setFormNote({ form: "create", ok: false, text: "Mayfly took too long to answer, so the account may not have been made. Reload the page to check before trying again." });
        return;
      }
      setFormNote({ form: "create", ok: false, text: problem instanceof Error ? problem.message : "That account wasn't created." });
    } finally {
      setBusy(null);
    }
  }

  /** Set a new password for a client who forgot theirs; the admin passes it on. */
  async function setPassword(user: AccountRow) {
    if (busy) return;
    setBusy(`pw:${user.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}/password`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pwValue }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "The password wasn't set.");
      setNotice(
        `New password set for ${user.name}${user.email ? ` (${user.email})` : ""}. Send it to them; they can change it from their account menu → Password and two-step.`,
      );
      setError(null);
      setPwFor(null);
      setPwValue("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The password wasn't set.");
    } finally {
      setBusy(null);
    }
  }

  async function viewAsUser(user: AccountRow) {
    if (busy) return;
    setBusy(`view:${user.id}`);
    setError(null);
    try {
      const response = await fetch("/api/admin/view-as", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "Couldn't open their view.");
      window.location.assign(body.next ?? "/board");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn't open their view.");
    } finally {
      setBusy(null);
    }
  }

  async function saveLimit(user: AccountRow) {
    if (busy) return;
    const amount = Math.round(Number(limitValue) || 0);
    setBusy(`limit:${user.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}/limit`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monthLimit: amount }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "The limit wasn't saved.");
      setNotice(
        amount <= 0
          ? `${user.name} has no monthly spending limit now.`
          : `${user.name}'s limit is ${rupees(amount)} a month.${body.reached ? " This month's spend has already reached it, so their previews will go to sleep." : ""}`,
      );
      setError(null);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The limit wasn't saved.");
    } finally {
      setBusy(null);
    }
  }

  /** Pause (no sign-in, no new previews, running ones put to sleep) or resume a client's account. */
  async function setPaused(user: AccountRow, paused: boolean) {
    if (busy) return;
    if (
      paused &&
      !window.confirm(
        `Pause ${user.name}${user.email ? ` (${user.email})` : ""}?\n\nThey and their team are signed out and can't sign in or start new previews. Running previews are put to sleep. Nothing is deleted, and you can resume any time.`,
      )
    )
      return;
    setBusy(`pause:${user.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}/pause`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "That didn't change.");
      setNotice(
        paused
          ? `${user.name} is paused.${body.slept ? ` ${body.slept} running ${body.slept === 1 ? "preview was" : "previews were"} put to sleep.` : ""}`
          : `${user.name} is active again and can sign in.`,
      );
      setError(null);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't change.");
    } finally {
      setBusy(null);
    }
  }

  /** Turn off two-step sign-in for someone who lost their phone and recovery codes (after checking it's them). */
  async function resetTwoStep(user: AccountRow) {
    if (busy) return;
    if (
      !window.confirm(
        `Turn off two-step sign-in for ${user.name}${user.email ? ` (${user.email})` : ""}?\n\nOnly do this once you're sure it's really them (for example, call them on a number you already know). ` +
          "They're signed out everywhere, then sign in with their password, email link or GitHub alone, and can set two-step up again on a new phone.",
      )
    )
      return;
    setBusy(`2fa:${user.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}/two-step`, { method: "DELETE", credentials: "include" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "Two-step sign-in wasn't turned off.");
      setNotice(`Two-step sign-in is off for ${user.name}. Ask them to set it up again from their account menu → Password and two-step.`);
      setError(null);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Two-step sign-in wasn't turned off.");
    } finally {
      setBusy(null);
    }
  }

  /** Opens the delete popup. The account is removed only after DELETE is typed there. */
  function askDelete(user: AccountRow) {
    if (busy) return;
    setDeleteTyped("");
    setDeleteError(null);
    setDeleteFor(user);
  }

  /** Delete a client for good: repositories go back to the server, previews sleep, paid orders are kept. */
  async function deleteUser() {
    const user = deleteFor;
    if (!user || busy) return;
    if (deleteTyped.trim().toUpperCase() !== "DELETE") {
      setDeleteError("Type DELETE to confirm.");
      return;
    }
    setBusy(`delete:${user.id}`);
    setNotice(null);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: deleteReason }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? `${user.name} wasn't deleted.`);
      const freed = Array.isArray(body.freed) ? body.freed.length : 0;
      setNotice(
        `${user.name} is deleted.` +
          (freed ? ` ${freed} ${freed === 1 ? "repository went" : "repositories went"} back to the server.` : "") +
          (body.slept ? ` ${body.slept} running ${body.slept === 1 ? "preview was" : "previews were"} put to sleep.` : ""),
      );
      setError(null);
      if (resetFor?.id === user.id) setResetFor(null);
      deleteRef.current?.close();
      await load();
    } catch (problem) {
      setDeleteError(problem instanceof Error ? problem.message : `${user.name} wasn't deleted.`);
    } finally {
      setBusy(null);
    }
  }

  /** A one-time link (24 hours) the client opens to pick a new password; the admin sends it on WhatsApp or chat. */
  async function makeResetLink(user: AccountRow) {
    if (busy) return;
    setBusy(`reset:${user.id}`);
    setNotice(null);
    setCopied(false);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}/reset-link`, { method: "POST", credentials: "include" });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "The reset link wasn't made.");
      setResetFor({ id: user.id, name: user.name, email: body.email ?? null, link: body.link, expiresAt: body.expiresAt });
      setPwFor(null);
      setError(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The reset link wasn't made.");
    } finally {
      setBusy(null);
    }
  }

  async function takeServer(user: AccountRow) {
    const server = listing?.server;
    const what = server
      ? `the ${server.plan} plan, ${rupees(server.credit)} credit and ${server.payments} ${server.payments === 1 ? "payment" : "payments"}`
      : "the server's plan, credit and payments";
    const unowned = listing?.unowned.length ?? 0;
    const ok = window.confirm(
      `Move ${what} to ${user.name}${user.email ? ` (${user.email})` : ""}?` +
        (unowned ? `\n\nThe ${unowned} ${unowned === 1 ? "repository" : "repositories"} nobody owns yet will belong to this account too.` : "") +
        "\n\nThe server starts over with no credit. This can't be undone from here.",
    );
    if (!ok) return;
    setBusy(`take:${user.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/accounts/${encodeURIComponent(user.id)}/take-server`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repositories: true }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error ?? "That didn't move.");
      setNotice(
        `Moved to ${user.name}: ${rupees(body.credit)} credit, ${body.payments} ${body.payments === 1 ? "payment" : "payments"}` +
          (body.repositories.length ? ` and ${body.repositories.join(", ")}.` : "."),
      );
      setError(null);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't move.");
    } finally {
      setBusy(null);
    }
  }

  const users = listing?.users ?? [];
  const managed = users.find((user) => user.id === manageId) ?? null;

  function openManage(user: AccountRow) {
    setPwFor(null);
    setPwValue("");
    setLimitValue(user.monthLimit ? String(user.monthLimit) : "");
    setManageId(user.id);
  }

  // ?manage= (from "Manage account" on a client's page) opens that client's panel once the list is in.
  useEffect(() => {
    if (!listing) return;
    const url = new URL(window.location.href);
    const user = listing.users.find((item) => item.id === url.searchParams.get("manage"));
    if (!url.searchParams.has("manage")) return;
    url.searchParams.delete("manage");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    if (user) openManage(user);
  }, [listing]);

  // Open while there is an account to show; it closes by itself when that account is deleted.
  const managing = managed !== null;
  useEffect(() => {
    const dialog = manageRef.current;
    if (!dialog) return;
    if (managing && !dialog.open) dialog.showModal();
    if (!managing && dialog.open) dialog.close();
  }, [managing]);
  const shown = users.filter((user) => matchesFilter(user, filter) && matchesSearch(user, query));
  const filtering = filter !== "all" || query.trim() !== "";
  const server = listing?.server;
  const serverHasSomething = Boolean(server && (server.credit !== 0 || server.payments > 0 || server.chosen));

  return (
    <section className="panel config-check ac-panel" id="accounts" aria-label="Accounts">
      <div className="ac-head">
        <h2>{repositoriesOnly ? "Repositories" : filter === "all" ? "All accounts" : FILTERS.find((item) => item.id === filter)!.label}</h2>
        {!addOpen && !repositoriesOnly ? (
          <div className="ac-head-actions">
            {users.length ? (
              <a className="np-secondary" href="/api/admin/accounts.csv" download>
                Download CSV
              </a>
            ) : null}
            <button type="button" className="np-primary" onClick={() => setAddOpen(true)}>
              + Add client
            </button>
          </div>
        ) : null}
      </div>
      <p className="help ac-intro">
        {repositoriesOnly
          ? "Which account each repository is billed to. Ones nobody owns use the server's own plan and credit."
          : "Clients can sign up themselves, or you can add one. Click a name for full details, or Manage to change something."}
      </p>
      {addOpen ? (
        <>
        <form
          className="ac-assign ac-create"
          aria-label="Add client"
          onSubmit={(event) => {
            event.preventDefault();
            if (newEmail.trim()) void createUser();
          }}
        >
          <label>
            <span>Name</span>
            <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Asha Rao" maxLength={80} />
          </label>
          <label>
            <span>Email</span>
            <input type="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} placeholder="asha@example.com" required />
          </label>
          <label>
            <span>Password</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="Optional, 8+ characters"
            />
          </label>
          <button type="submit" className="np-primary" disabled={Boolean(busy)}>
            {busy === "create" ? "Adding…" : "Add client"}
          </button>
          <button type="button" className="secondary" onClick={() => setAddOpen(false)}>
            Cancel
          </button>
        </form>
        <FormNote note={formNote?.form === "create" ? formNote : null} />
        </>
      ) : (
        <FormNote note={formNote?.form === "create" ? formNote : null} />
      )}
      {/* Before the list has loaded an error belongs in its place; after that, messages follow the admin down the list. */}
      {error && !listing ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {/* While the side panel is open the message shows inside it, as a modal covers the rest of the page. */}
      {managed ? null : <ActionToast notice={notice} error={listing ? error : null} onClose={clearMessages} />}
      {server && serverHasSomething && users.length > 0 ? (
        <div className="ac-server" role="note">
          <p>
            Not on an account yet: {server.plan} plan, {rupees(server.credit)} credit and {server.payments}{" "}
            {server.payments === 1 ? "payment" : "payments"}, plus repositories nobody owns.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const user = users.find((item) => item.id === serverTo);
              if (user) void takeServer(user);
            }}
          >
            <select aria-label="Account to move this to" value={serverTo} onChange={(event) => setServerTo(event.target.value)} required>
              <option value="">Choose an account…</option>
              {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
            </select>
            <button type="submit" className="secondary" disabled={Boolean(busy)}>{busy?.startsWith("take:") ? "Moving…" : "Move to account"}</button>
          </form>
        </div>
      ) : null}
      {requests.length > 0 ? (
        <div className="ac-requests" role="region" aria-label="Repository requests">
          <h3>
            {requests.length} {requests.length === 1 ? "repository request" : "repository requests"}
          </h3>
          <ul>
            {requests.map((request) => (
              <li key={request.id}>
                <div>
                  <strong>{request.repository}</strong>
                  <span className="ac-meta">
                    For {request.account} · asked by {request.by} on {when(request.at)}
                  </span>
                  {request.note ? <span className="ac-meta">“{request.note}”</span> : null}
                  {request.takenBy ? (
                    <span className="ac-req-warn">Already belongs to another account. Move it with the form below if it should change hands.</span>
                  ) : request.overLimit ? (
                    <span className="ac-req-warn">{request.overLimit}</span>
                  ) : !request.building ? (
                    <span className="ac-req-warn">Not set up to build yet (PREVIEW_REPOS or the GitHub app).</span>
                  ) : null}
                </div>
                <span className="ac-req-actions">
                  <button
                    type="button"
                    className="np-primary"
                    disabled={Boolean(busy) || Boolean(request.takenBy) || Boolean(request.overLimit)}
                    onClick={() => void answerRequest(request, true)}
                  >
                    {busy === `req:${request.id}` ? "Saving…" : "Approve"}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={Boolean(busy)}
                    aria-expanded={declining?.id === request.id}
                    onClick={() => setDeclining(declining?.id === request.id ? null : { id: request.id, reason: "" })}
                  >
                    Decline…
                  </button>
                </span>
                {declining?.id === request.id ? (
                  <form
                    className="ac-decline"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void answerRequest(request, false, declining.reason);
                    }}
                  >
                    <label>
                      <span>Why? (optional)</span>
                      <input
                        autoFocus
                        maxLength={300}
                        value={declining.reason}
                        placeholder="We couldn't find this repository on GitHub"
                        onChange={(event) => setDeclining({ id: request.id, reason: event.target.value })}
                      />
                    </label>
                    <p className="ac-meta">We&apos;ll email {request.by} that it was declined. They see this reason there and in their account&apos;s activity.</p>
                    <span className="ac-req-actions">
                      <button type="submit" className="np-primary" disabled={Boolean(busy)}>
                        {busy === `req:${request.id}` ? "Declining…" : "Decline"}
                      </button>
                      <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => setDeclining(null)}>
                        Cancel
                      </button>
                    </span>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {repositoriesOnly && listing ? null : !listing ? (
        <p className="help">Loading…</p>
      ) : users.length === 0 ? (
        <p className="ac-empty">No accounts yet. They appear here when someone signs up, or when you add one with Add client.</p>
      ) : (
        <>
        <div className="ac-tools" role="search">
          <label className="ac-search">
            <span className="visually-hidden">Search accounts</span>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="6.5" />
              <path d="m20 20-4.2-4.2" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, email, GitHub or repository"
            />
          </label>
          <label className="ac-filter">
            <span className="visually-hidden">Show</span>
            <select value={filter} onChange={(event) => showPart(event.target.value === "all" ? "/admin?tab=people" : `/admin?tab=people&accounts=${event.target.value}`)}>
              {FILTERS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} ({users.filter((user) => matchesFilter(user, item.id)).length})
                </option>
              ))}
            </select>
          </label>
        </div>
        {shown.length === 0 ? (
          <p className="ac-empty">
            No accounts match.{" "}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setQuery("");
                showPart("/admin?tab=people");
              }}
            >
              Show everyone
            </button>
          </p>
        ) : null}
        {shown.length ? <AccountList users={shown} total={users.length} fresh={fresh} onManage={openManage} /> : null}
        </>
      )}


      <div className="md-part" id="repositories" data-on={repositoriesOnly ? "1" : undefined}>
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
            if (repository.trim() && userId) void assign(repository.trim(), userId, true);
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
      <FormNote note={formNote?.form === "assign" ? formNote : null} />
      {listing && listing.unowned.length > 0 ? (
        <div className="ac-unowned-list">
          <p className="help">Not owned by anyone (these use the server&apos;s own plan):</p>
          <RepoRows
            repos={listing.unowned}
            stats={listing.repos}
            busy={busy}
            targets={users.filter((other) => !other.teamOf)}
            onGive={async (repos, target) => {
              const label = repos.length === 1 ? repos[0] : `${repos.length} repositories`;
              if (!window.confirm(`Give ${label} to ${target.name}?`)) return false;
              for (const repo of repos) await assign(repo, target.id);
              return true;
            }}
          />
        </div>
      ) : null}
      </div>
      <dialog
        ref={manageRef}
        className="am"
        aria-labelledby="am-title"
        onClose={() => setManageId(null)}
        onClick={(event) => {
          if (event.target === manageRef.current) manageRef.current.close();
        }}
      >
        {managed ? (
          <div className="am-in">
            <header>
              <div>
                <h2 id="am-title">{managed.name}</h2>
                <p className="ac-meta">{[managed.email, managed.githubLogin ? `@${managed.githubLogin}` : null].filter(Boolean).join(" · ")}</p>
                <p className="ac-chips"><AccountFlags user={managed} /></p>
              </div>
              <button type="button" className="am-close" aria-label="Close" onClick={() => manageRef.current?.close()}>×</button>
            </header>
            <dl>
              <div><dt>Plan</dt><dd>{managed.plan}</dd></div>
              <div><dt>Credit</dt><dd data-alert={managed.creditAlert}>{rupees(managed.credit)}</dd></div>
              <div><dt>Joined</dt><dd>{when(managed.createdAt)}</dd></div>
              <div><dt>Last sign-in</dt><dd>{managed.lastSignInAt ? when(managed.lastSignInAt) : "Never"}</dd></div>
            </dl>
            {managed.teamOf ? <p className="help">In {managed.teamOf}&apos;s team. Previews and billing are on that account.</p> : null}
            <div className="am-row">
              <a className="btn" href={`/admin/accounts/${encodeURIComponent(managed.id)}`}>Full details</a>
              {!managed.suspendedAt ? (
                <button type="button" className="secondary" disabled={Boolean(busy)} title="Open Mayfly as this person sees it, read-only, to help them" onClick={() => void viewAsUser(managed)}>
                  View as client
                </button>
              ) : null}
            </div>

            {!managed.teamOf ? (
              <section aria-labelledby="am-limit">
                <h3 id="am-limit">Monthly spending limit</h3>
                <p className="help">
                  {managed.monthLimit ? `${rupees(managed.monthSpend ?? 0)} of ${rupees(managed.monthLimit)} spent this month. ` : "No limit now. "}
                  Previews sleep when it&apos;s reached. Use 0 for no limit.
                </p>
                <form
                  className="am-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveLimit(managed);
                  }}
                >
                  <input type="number" inputMode="numeric" min={0} step={100} placeholder="e.g. 2000" aria-label={`Monthly spending limit for ${managed.name} in rupees`} value={limitValue} onChange={(event) => setLimitValue(event.target.value)} />
                  <button type="submit" className="secondary" disabled={Boolean(busy)}>{busy === `limit:${managed.id}` ? "Saving…" : "Save limit"}</button>
                </form>
              </section>
            ) : null}

            <section aria-labelledby="am-signin">
              <h3 id="am-signin">Signing in</h3>
              <p className="help">A reset link lets them pick their own password. It works once, for 24 hours.</p>
              <div className="am-row">
                <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => void makeResetLink(managed)}>
                  {busy === `reset:${managed.id}` ? "Making…" : "Reset link"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={Boolean(busy)}
                  aria-expanded={pwFor === managed.id}
                  onClick={() => {
                    setPwFor((current) => (current === managed.id ? null : managed.id));
                    setPwValue("");
                  }}
                >
                  Set password
                </button>
                {managed.twoStep ? (
                  <button type="button" className="secondary" disabled={Boolean(busy)} title="Turn off two-step sign-in for someone who lost their phone and recovery codes" onClick={() => void resetTwoStep(managed)}>
                    {busy === `2fa:${managed.id}` ? "Turning off…" : "Reset two-step"}
                  </button>
                ) : null}
              </div>
              {resetFor?.id === managed.id ? (
                <div className="ac-pw ac-reset" role="status">
                  <label htmlFor={`ac-reset-${managed.id}`}>Reset link for {managed.name} (works once, for 24 hours)</label>
                  <input id={`ac-reset-${managed.id}`} readOnly value={resetFor.link} onFocus={(event) => event.currentTarget.select()} />
                  <button
                    type="button"
                    className="np-primary"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(resetFor.link)
                        .then(() => setCopied(true))
                        .catch(() => setCopied(false))
                    }
                  >
                    {copied ? "Copied" : "Copy link"}
                  </button>
                  <a
                    className="secondary ac-wa"
                    href={`https://wa.me/?text=${encodeURIComponent(`Open this link to set a new Mayfly password: ${resetFor.link}`)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    WhatsApp
                  </a>
                  <button type="button" className="secondary" onClick={() => setResetFor(null)}>
                    Done
                  </button>
                </div>
              ) : null}
              {pwFor === managed.id ? (
                <form
                  className="ac-pw"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void setPassword(managed);
                  }}
                >
                  <label htmlFor={`ac-pw-${managed.id}`}>New password for {managed.name}</label>
                  <input
                    id={`ac-pw-${managed.id}`}
                    type="text"
                    autoComplete="off"
                    minLength={8}
                    required
                    placeholder="At least 8 characters"
                    value={pwValue}
                    onChange={(event) => setPwValue(event.target.value)}
                  />
                  <button type="submit" className="np-primary" disabled={busy === `pw:${managed.id}`}>
                    {busy === `pw:${managed.id}` ? "Saving…" : "Save password"}
                  </button>
                  <button type="button" className="secondary" onClick={() => setPwFor(null)}>
                    Cancel
                  </button>
                </form>
              ) : null}
            </section>

            <section aria-labelledby="am-repos">
              <h3 id="am-repos">Repositories</h3>
              <RepoRows
                repos={managed.repositories}
                stats={listing?.repos ?? {}}
                busy={busy}
                owner={managed}
                targets={users.filter((other) => other.id !== managed.id && !other.teamOf)}
                onMove={(repo, target) => {
                  if (window.confirm(`Move ${repo} to ${target.name}? Its previews and costs will count on ${target.name}'s account from now on.`)) {
                    void assign(repo, target.id);
                  }
                }}
                onFree={(repo) => {
                  if (window.confirm(`Take ${repo} away from ${managed.name}? It goes back to the server's own plan.`)) void assign(repo, null);
                }}
              />
            </section>

            <section className="am-risk" aria-labelledby="am-risk">
              <h3 id="am-risk">{managed.teamOf ? "Delete" : managed.suspendedAt ? "Resume or delete" : "Pause or delete"}</h3>
              <p className="help">
                {managed.teamOf ? "" : managed.suspendedAt ? "Resume lets them sign in and start previews again. " : "Pause stops them signing in and starting previews. Nothing is deleted. "}
                Delete can&apos;t be undone.
              </p>
              <div className="am-row">
                {managed.teamOf ? null : (
                  <button type="button" className={`secondary${managed.suspendedAt ? "" : " ac-danger"}`} disabled={Boolean(busy)} onClick={() => void setPaused(managed, !managed.suspendedAt)}>
                    {busy === `pause:${managed.id}` ? "Saving…" : managed.suspendedAt ? "Resume account" : "Pause account"}
                  </button>
                )}
                <button type="button" className="secondary ac-danger" disabled={Boolean(busy)} onClick={() => askDelete(managed)}>
                  {busy === `delete:${managed.id}` ? "Deleting…" : "Delete account"}
                </button>
              </div>
            </section>
            <ActionToast notice={notice} error={error} onClose={clearMessages} />
          </div>
        ) : null}
      </dialog>
      <dialog
        ref={deleteRef}
        className="ac-delete"
        aria-labelledby="ac-delete-title"
        onClose={() => {
          setDeleteFor(null);
          setDeleteTyped("");
          setDeleteReason("");
          setDeleteError(null);
        }}
        onCancel={(event) => {
          if (busy?.startsWith("delete:")) event.preventDefault();
        }}
        onClick={(event) => {
          if (event.target === deleteRef.current && !busy?.startsWith("delete:")) deleteRef.current.close();
        }}
      >
        {deleteFor ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void deleteUser();
            }}
          >
            <h2 id="ac-delete-title">Delete {deleteFor.name}?</h2>
            {deleteFor.email ? <p className="ac-delete-who">{deleteFor.email}</p> : null}
            <p>
              They can&apos;t sign in any more. Their repositories go back to the server&apos;s own plan and running previews are put to sleep. Their payments stay in Revenue and GST invoices.
            </p>
            <label className="ac-delete-reason">
              <span>Why? (optional, only you see it)</span>
              <input value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} maxLength={300} placeholder="Asked to close the account" />
            </label>
            <p className="ac-delete-warn">This can&apos;t be undone. Type DELETE to confirm.</p>
            <input
              value={deleteTyped}
              onChange={(event) => setDeleteTyped(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="DELETE"
              data-confirm
              aria-label="Type DELETE to confirm"
            />
            {deleteError ? <p className="ac-delete-error" role="alert">{deleteError}</p> : null}
            <div className="ac-delete-actions">
              <button type="button" className="secondary" disabled={busy?.startsWith("delete:")} onClick={() => deleteRef.current?.close()}>
                Cancel
              </button>
              <button type="submit" className="ac-delete-go" disabled={Boolean(busy) || deleteTyped.trim().toUpperCase() !== "DELETE"}>
                {busy === `delete:${deleteFor.id}` ? "Deleting…" : "Delete account"}
              </button>
            </div>
          </form>
        ) : null}
      </dialog>
    </section>
  );
}

function RepoRows({
  repos,
  stats,
  busy,
  owner,
  targets,
  onMove,
  onGive,
  onFree,
}: {
  repos: string[];
  stats: Record<string, RepoStat>;
  busy: string | null;
  owner?: AccountRow;
  targets: AccountRow[];
  onMove?: (repo: string, target: AccountRow) => void;
  /** Unowned repositories: one account choice for the rows that are ticked. */
  onGive?: (repos: string[], target: AccountRow) => boolean | void | Promise<boolean | void>;
  onFree?: (repo: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [giveTo, setGiveTo] = useState("");
  if (repos.length === 0) {
    return (
      <div className="ac-repos">
        <span className="ac-meta">No repositories yet</span>
      </div>
    );
  }
  const total = repos.reduce((sum, repo) => sum + (stats[repo] ?? NO_STAT).monthCost, 0);
  const grouped = Boolean(onGive);
  const chosen = targets.find((item) => item.id === giveTo) ?? null;
  return (
    <>
    {grouped ? (
      <div className="ac-give">
        <span>{picked.length === 0 ? "Select repositories" : `${picked.length} selected`}</span>
        <select aria-label="Account" value={giveTo} onChange={(event) => setGiveTo(event.target.value)} disabled={Boolean(busy)}>
          <option value="">Choose an account…</option>
          {targets.map((target) => (
            <option key={target.id} value={target.id}>
              {target.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="secondary"
          disabled={Boolean(busy) || picked.length === 0 || !chosen}
          onClick={() => {
            if (!chosen) return;
            void Promise.resolve(onGive?.(picked, chosen)).then((done) => {
              if (done !== false) setPicked([]);
            });
          }}
        >
          Give to account
        </button>
      </div>
    ) : null}
    <div className="ac-repotable" role="table" aria-label={owner ? `${owner.name}'s repositories` : "Repositories nobody owns"}>
      <div className="ac-reporow ac-repohead" role="row">
        <span role="columnheader">Repository</span>
        <span role="columnheader">Previews</span>
        <span role="columnheader">This month</span>
        <span role="columnheader">
          <span className="visually-hidden">Actions</span>
        </span>
      </div>
      {repos.map((repo) => {
        const stat = stats[repo] ?? NO_STAT;
        return (
          <div key={repo} className="ac-reporow" role="row">
            <span role="cell" className="mono ac-reponame">
              {repo}
            </span>
            <span role="cell" data-label="Previews">
              {stat.previews} {stat.previews === 1 ? "preview" : "previews"}
            </span>
            <span role="cell" data-label="This month" title={`${stat.awakeHours} awake hours this month`}>
              {rupees(stat.monthCost)} <span className="ac-meta">· {stat.awakeHours} h</span>
            </span>
            <span role="cell" className="ac-repoactions">
              {grouped ? (
                <label className="ac-pick">
                  <input
                    type="checkbox"
                    checked={picked.includes(repo)}
                    disabled={Boolean(busy)}
                    onChange={(event) =>
                      setPicked((current) => (event.target.checked ? [...current, repo] : current.filter((item) => item !== repo)))
                    }
                  />
                  <span className="visually-hidden">Select {repo}</span>
                </label>
              ) : null}
              {!grouped && onMove && targets.length > 0 ? (
                <select
                  aria-label={`Move ${repo} to another account`}
                  value=""
                  disabled={busy === repo}
                  onChange={(event) => {
                    const target = targets.find((item) => item.id === event.target.value);
                    if (target) onMove(repo, target);
                  }}
                >
                  <option value="">Move to…</option>
                  {targets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {target.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {onFree ? (
                <button
                  type="button"
                  className="secondary ac-freebtn"
                  disabled={busy === repo}
                  title="Take this repository away (it goes back to the server's plan)"
                  onClick={() => onFree(repo)}
                >
                  Take away
                </button>
              ) : null}
            </span>
          </div>
        );
      })}
      {repos.length > 1 ? (
        <div className="ac-reporow ac-repototal" role="row">
          <span role="cell">Total this month</span>
          <span role="cell" />
          <span role="cell">{rupees(Math.round(total * 100) / 100)}</span>
          <span role="cell" />
        </div>
      ) : null}
    </div>
    </>
  );
}

/** The result of a form at the bottom of the panel, shown just under it. */
function FormNote({ note }: { note: { ok: boolean; text: string } | null }) {
  if (!note) return null;
  return note.ok ? (
    <p className="notice ac-form-note" role="status">
      {note.text}
    </p>
  ) : (
    <p className="error ac-form-note" role="alert">
      {note.text}
    </p>
  );
}
