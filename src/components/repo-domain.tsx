"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type DomainView = {
  domain: string;
  verified: boolean;
  verifiedAt: string | null;
  checkedAt: string | null;
  problem: string | null;
  txtName: string;
  txtValue: string;
  wildcard: string;
  example: string;
};
type Listing = { ok: boolean; repository: string; enabled: boolean; mayflyHost: string; domain: DomainView | null; pointsHere: boolean | null };

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ps-link"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * A custom domain for one of the client's repositories (Repositories page, owner and team admins): previews open at
 * pr-<number>.<domain> with HTTPS once a DNS TXT record proves the domain is theirs.
 */
export function RepoDomain({ repository, onClose }: { repository: string; onClose: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [owner, name] = repository.split("/");
  const url = `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/domain`;
  const id = repository.replace(/[^\w-]/g, "-");

  const call = useCallback(
    async (method: string, path = "", body?: unknown) => {
      const res = await fetch(url + path, {
        method,
        credentials: "include",
        cache: "no-store",
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
      const json = (await res.json().catch(() => null)) as (Listing & { error?: string }) | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "That didn't work. Try again.");
      setListing(json);
      return json;
    },
    [url],
  );

  useEffect(() => {
    call("GET").catch((problem: Error) => setError(problem.message));
  }, [call]);

  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void run("save", async () => {
      const next = await call("PUT", "", { domain: value });
      setValue("");
      setNotice(`Added ${next.domain?.domain}. Add the two DNS records below, then press Check now.`);
    });
  }

  const current = listing?.domain ?? null;

  return (
    <section className="rv-panel" aria-labelledby={`rd-${id}`}>
      <div className="rv-head">
        <h3 id={`rd-${id}`}>Custom domain</h3>
        <button type="button" className="ps-link" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="help">
        Open {repository}&apos;s previews on your own domain, such as <code>pr-12.preview.yourcompany.com</code>, with HTTPS. Who can open a
        preview stays the same: your team, the Mayfly team and people with its share link.
      </p>
      {listing && !listing.enabled ? (
        <p className="ps-banner ps-banner-key" role="status">
          Custom domains aren&apos;t turned on for this server yet. You can add and verify a domain now; previews keep Mayfly&apos;s address until the
          Mayfly team turns them on.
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

      {current ? (
        <div className="rd-current">
          <p>
            <strong className="mono">{current.domain}</strong>{" "}
            <span className="adm-chip">{current.verified ? "Verified" : "Not verified yet"}</span>
          </p>
          {current.verified ? (
            <p className="help">
              Pull request 12 opens at <code>https://{current.example}</code>. Links on the board and in pull requests still start at Mayfly and take
              people there.
              {current.verifiedAt ? ` Verified ${when(current.verifiedAt)}.` : ""}
            </p>
          ) : (
            <p className="help">Add these two records at your DNS provider, then press Check now. DNS changes can take a few minutes to show.</p>
          )}
          <table className="rd-records">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Name</th>
                <th scope="col">Value</th>
                <th scope="col">
                  <span className="visually-hidden">Copy</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>TXT</td>
                <td className="mono">{current.txtName}</td>
                <td className="mono">{current.txtValue}</td>
                <td>
                  <Copy text={current.txtValue} />
                </td>
              </tr>
              <tr>
                <td>CNAME</td>
                <td className="mono">{current.wildcard}</td>
                <td className="mono">{listing?.mayflyHost || "your Mayfly address"}</td>
                <td>{listing?.mayflyHost ? <Copy text={listing.mayflyHost} /> : null}</td>
              </tr>
            </tbody>
          </table>
          <p className="help">
            The TXT record proves the domain is yours: keep it while you use the domain. The CNAME sends every <code>pr-…</code> name to Mayfly.
          </p>
          {current.problem && !current.verified ? <p className="help">Last check{current.checkedAt ? ` (${when(current.checkedAt)})` : ""}: {current.problem}</p> : null}
          {listing?.pointsHere === false ? (
            <p className="help">The CNAME isn&apos;t pointing at Mayfly yet, so previews won&apos;t open there until it does.</p>
          ) : null}
          {listing?.pointsHere === true ? <p className="help">The CNAME points at Mayfly.</p> : null}
          <div className="ps-add">
            <button
              type="button"
              className="np-secondary"
              disabled={busy !== null}
              onClick={() =>
                void run("check", async () => {
                  const next = await call("POST", "/verify");
                  if (next.domain?.verified) setNotice(`${next.domain.domain} is verified.`);
                })
              }
            >
              {busy === "check" ? "Checking…" : "Check now"}
            </button>
            <button
              type="button"
              className="ps-link ps-remove"
              disabled={busy !== null}
              onClick={() => {
                if (!window.confirm(`Stop using ${current.domain}? Previews go back to Mayfly's own address.`)) return;
                void run("remove", async () => {
                  await call("DELETE");
                  setNotice("Removed. Previews open at Mayfly's own address again.");
                });
              }}
            >
              Remove domain
            </button>
          </div>
        </div>
      ) : null}

      {listing ? (
        <form className="tm-invite" onSubmit={save}>
          <label htmlFor={`rd-input-${id}`}>{current ? "Use a different domain" : "Domain"}</label>
          <div className="tm-row">
            <input
              id={`rd-input-${id}`}
              className="mono"
              value={value}
              placeholder="preview.yourcompany.com"
              spellCheck={false}
              autoComplete="off"
              maxLength={230}
              onChange={(event) => setValue(event.target.value)}
            />
            <button type="submit" disabled={!value.trim() || busy !== null}>
              {busy === "save" ? "Saving…" : current ? "Change" : "Add domain"}
            </button>
          </div>
          <p className="help">A name just for previews, like preview.yourcompany.com, keeps them apart from your live site.</p>
        </form>
      ) : null}
    </section>
  );
}
