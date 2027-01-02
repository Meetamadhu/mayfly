"use client";

import { useState, type FormEvent } from "react";
import { AdminIcon, type AdminIconName } from "@/components/admin-frame";
import { APPLICATION_STATUSES, INTERVIEW_OUTCOMES, type ApplicationStatus, type Interview, type Item, type JobApplication } from "@/lib/site-content";

/** Hiring in Admin → Content: the overview, and the interviews on an application (site-admin.tsx). */

export type ApplicationsShown = { id?: string; job?: string; status?: ApplicationStatus };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const labelOf = (status: ApplicationStatus) => APPLICATION_STATUSES.find((item) => item.value === status)?.label ?? status;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** An hour, so one going on right now still shows. */
const LASTS_MS = 60 * 60 * 1000;
const isAhead = (interview: Interview) => !interview.outcome && Date.parse(interview.at) + LASTS_MS > Date.now();
const waitsForOutcome = (interview: Interview) => !interview.outcome && !isAhead(interview);
const isLink = (where: string) => /^https:\/\/\S+$/.test(where);

const takesApplications = (job: Item) =>
  job.published === true && job.open === true && job.sample !== true && !(typeof job.closes === "string" && job.closes && Date.parse(`${job.closes}T23:59:59+05:30`) < Date.now());

function Figure({ icon, n, label, note, onClick }: { icon: AdminIconName; n: number; label: string; note: string; onClick?: () => void }) {
  const inner = (
    <>
      <span className="md-tile"><AdminIcon name={icon} /></span>
      <span>
        <span className="hr-label">{label}</span>
        <strong>{n}</strong>
        <small>{note}</small>
      </span>
    </>
  );
  return onClick ? <button type="button" className="md-card hr-number" onClick={onClick}>{inner}</button> : <div className="md-card hr-number">{inner}</div>;
}

export function HiringOverview({ jobs, applications, onOpen }: { jobs: Item[]; applications: JobApplication[]; onOpen: (show: ApplicationsShown) => void }) {
  const open = jobs.filter(takesApplications);
  const all = applications.flatMap((application) => (application.interviews ?? []).map((interview) => ({ application, interview })));
  const ahead = all.filter((item) => isAhead(item.interview)).sort((a, b) => a.interview.at.localeCompare(b.interview.at));
  const unsaid = all.filter((item) => waitsForOutcome(item.interview)).sort((a, b) => b.interview.at.localeCompare(a.interview.at));
  const count = (...statuses: ApplicationStatus[]) => applications.filter((a) => statuses.includes(a.status)).length;
  const most = Math.max(1, ...APPLICATION_STATUSES.map((status) => count(status.value)));
  // Jobs people applied for and have since been taken down still count.
  const perJob = [
    ...new Map([...jobs.filter((job) => job.sample !== true).map((job) => [job.id, String(job.title ?? "")] as const), ...applications.map((a) => [a.jobId, a.jobTitle] as const)]),
  ]
    .map(([id, title]) => ({ id, title, n: applications.filter((a) => a.jobId === id).length, fresh: applications.filter((a) => a.jobId === id && a.status === "new").length, open: open.some((job) => job.id === id) }))
    .filter((job) => job.n || job.open)
    .sort((a, b) => Number(b.open) - Number(a.open) || b.n - a.n);

  const Row = ({ application, interview }: { application: JobApplication; interview: Interview }) => (
    <li>
      <button type="button" onClick={() => onOpen({ id: application.id })}>
        <span>
          <b>{application.name}</b>
          <small>{interview.round} · {application.jobTitle}</small>
        </span>
        <span>
          <b>{day(interview.at)}</b>
          <small>{time(interview.at)}</small>
        </span>
      </button>
    </li>
  );

  return (
    <div className="md-ui md-dash hr">
      <div className="md-head hr-head">
        <div>
          <h2>Hiring</h2>
          <p className="md-muted">Where every application stands, and who you&apos;re meeting next.</p>
        </div>
        <a className="md-btn" href="/careers">See the Careers page</a>
      </div>
      <div className="md-grid hr-numbers">
        <Figure icon="case" n={open.length} label="Open jobs" note="Taking applications" />
        <Figure icon="inbox" n={applications.length} label="Applications" note={`${count("new")} new`} onClick={() => onOpen(count("new") ? { status: "new" } : {})} />
        <Figure icon="clock" n={ahead.length} label="Interviews ahead" note={ahead[0] ? `Next: ${day(ahead[0].interview.at)}` : "None arranged"} />
        <Figure icon="ok" n={count("hired")} label="Hired" note={plural(count("offer"), "offer") + " waiting"} />
      </div>
      <div className="md-grid md-two">
        <section className="md-card md-stack">
          <div className="md-head"><h2>Interviews ahead</h2></div>
          {ahead.length ? <ul className="hr-rows">{ahead.slice(0, 8).map((item) => <Row key={item.interview.id} {...item} />)}</ul> : <p className="md-empty">Nothing arranged. Open an application to arrange an interview.</p>}
          {unsaid.length ? (
            <>
              <h3 className="hr-sub">How did these go?</h3>
              <ul className="hr-rows">{unsaid.slice(0, 5).map((item) => <Row key={item.interview.id} {...item} />)}</ul>
            </>
          ) : null}
        </section>
        <section className="md-card md-stack">
          <div className="md-head"><h2>Applications by stage</h2></div>
          {applications.length ? (
            <ol className="an-bars">
              {APPLICATION_STATUSES.map((status) => {
                const n = count(status.value);
                return (
                  <li key={status.value}>
                    {n ? <button type="button" className="hr-stage" onClick={() => onOpen({ status: status.value })}>{status.label}</button> : <span>{status.label}</span>}
                    <b>{n}</b>
                    <div className="md-bar" aria-hidden="true"><i style={{ width: `${(n / most) * 100}%` }} /></div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="md-empty">No applications yet.</p>
          )}
        </section>
      </div>
      <section className="md-card md-stack">
        <div className="md-head"><h2>Jobs</h2></div>
        {perJob.length ? (
          <ul className="hr-rows">
            {perJob.map((job) => (
              <li key={job.id}>
                <button type="button" disabled={!job.n} onClick={() => onOpen({ job: job.id })}>
                  <span>
                    <b>{job.title}</b>
                    <small>{job.open ? "Taking applications" : "Closed"}</small>
                  </span>
                  <span>
                    <b>{plural(job.n, "application")}</b>
                    <small>{job.fresh} new</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="md-empty">No jobs yet. Add one under Careers.</p>
        )}
      </section>
    </div>
  );
}

/** "2027-01-05T15:30" in this browser's own time, for a date and time box. */
function inputTime(ms: number) {
  const at = new Date(ms);
  return new Date(ms - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The interviews on one application: arrange, say how it went, cancel. */
export function Interviews({ application, onView }: { application: JobApplication; onView: (view: unknown) => void }) {
  const interviews = application.interviews ?? [];
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState("");
  const [at, setAt] = useState("");
  const [who, setWho] = useState("");
  const [where, setWhere] = useState("");
  const [email, setEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(method: string, path: string, body: unknown) {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`/api/site/admin/applications/${application.id}/interviews${path}`, {
        method,
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string; mailProblem?: string };
      if (!json.ok) throw new Error(json.error ?? "That didn't save. Try again.");
      onView(json);
      if (json.mailProblem) setProblem(`The interview is off, but ${application.name} wasn't emailed: ${json.mailProblem}`);
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn't save. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function arrange(event: FormEvent) {
    event.preventDefault();
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) return setProblem("Pick a date and time.");
    if (!(await send("POST", "", { round, at: when.toISOString(), with: who, where, email }))) return;
    setOpen(false);
    setRound("");
    setAt("");
  }

  async function cancel(interview: Interview) {
    const tell = isAhead(interview);
    if (!window.confirm(tell ? `Cancel this interview and email ${application.name} that it's off?` : "Remove this interview from the list?")) return;
    await send("DELETE", `/${interview.id}`, { email: tell });
  }

  return (
    <div className="wa-person-line hr-interviews">
      <div className="wa-person-row">
        <b>Interviews</b>
        {open ? null : (
          <button
            type="button"
            className="lp-btn-ghost"
            onClick={() => {
              setRound(`Round ${interviews.length + 1}`);
              setOpen(true);
            }}
          >
            Arrange an interview
          </button>
        )}
      </div>
      {interviews.length ? (
        <ul>
          {interviews.map((interview) => (
            <li key={interview.id}>
              <div>
                <b>{interview.round}</b>
                <p>
                  {day(interview.at)}, {time(interview.at)}
                  {interview.with ? ` with ${interview.with}` : ""}
                  {interview.where ? <> · {isLink(interview.where) ? <a href={interview.where} target="_blank" rel="noopener noreferrer">Meeting link ↗</a> : interview.where}</> : null}
                </p>
                {interview.emailed ? <p data-failed={interview.emailed.error ? "1" : undefined}>{interview.emailed.error ? `Not emailed: ${interview.emailed.error}` : "Emailed the details."}</p> : null}
              </div>
              {isAhead(interview) ? null : (
                <select
                  aria-label={`How ${interview.round} went`}
                  value={interview.outcome ?? ""}
                  disabled={busy}
                  onChange={(event) => void send("PATCH", `/${interview.id}`, { outcome: event.target.value || null })}
                >
                  <option value="">How did it go?</option>
                  {INTERVIEW_OUTCOMES.map((outcome) => <option key={outcome.value} value={outcome.value}>{outcome.label}</option>)}
                </select>
              )}
              <button type="button" className="wa-delete" disabled={busy} onClick={() => void cancel(interview)}>
                {isAhead(interview) ? "Cancel" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      ) : open ? null : (
        <p>None yet. {application.status === "new" ? "Arranging one moves this application to Interview." : `This application is at: ${labelOf(application.status)}.`}</p>
      )}
      {problem ? <p role="alert" data-failed="1">{problem}</p> : null}
      {open ? (
        <form onSubmit={(event) => void arrange(event)}>
          <label className="wa-field">
            <span>Name</span>
            <input value={round} onChange={(event) => setRound(event.target.value)} required maxLength={80} placeholder="Round 1: technical" />
          </label>
          <label className="wa-field">
            <span>Date and time</span>
            <input type="datetime-local" value={at} min={inputTime(Date.now())} onChange={(event) => setAt(event.target.value)} required />
          </label>
          <label className="wa-field">
            <span>With (optional)</span>
            <input value={who} onChange={(event) => setWho(event.target.value)} maxLength={120} placeholder="Who they will meet" />
          </label>
          <label className="wa-field">
            <span>Where (optional)</span>
            <input value={where} onChange={(event) => setWhere(event.target.value)} maxLength={300} placeholder="Meeting link or address" />
          </label>
          <label className="hr-check">
            <input type="checkbox" checked={email} onChange={(event) => setEmail(event.target.checked)} />
            Email {application.name} the details, with the time in India time
          </label>
          <div className="wa-person-row">
            <button type="submit" className="lp-btn" disabled={busy}>{busy ? "Saving…" : email ? "Arrange and email" : "Arrange"}</button>
            <button type="button" className="lp-btn-ghost" disabled={busy} onClick={() => setOpen(false)}>Close</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
