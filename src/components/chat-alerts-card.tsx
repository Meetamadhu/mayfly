"use client";

import { useEffect, useState } from "react";

type Channel = "discord" | "slack";
type ChannelView = { set: boolean; shown: string | null };
type View = { ok: boolean; channels: Record<Channel, ChannelView>; error?: string };

const CHANNELS: { id: Channel; name: string; placeholder: string; help: string }[] = [
  {
    id: "discord",
    name: "Discord",
    placeholder: "https://discord.com/api/webhooks/…",
    help: "In Discord: channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.",
  },
  {
    id: "slack",
    name: "Slack",
    placeholder: "https://hooks.slack.com/services/…",
    help: "In Slack: create an app at api.slack.com/apps → Incoming Webhooks → Add New Webhook → pick a channel → copy the URL.",
  },
];

/**
 * The account owner's Discord and Slack alerts (Billing page). The saved links are secrets: the server only ever
 * sends back a masked version, and the input is cleared after saving.
 */
export function ChatAlertsCard({ readOnly = false }: { readOnly?: boolean }) {
  const [view, setView] = useState<View | null>(null);
  const [drafts, setDrafts] = useState<Record<Channel, string>>({ discord: "", slack: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ channel: Channel; ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/chat-alerts", { credentials: "include", cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      setView((await res.json()) as View);
    })();
  }, []);

  async function call(channel: Channel, action: "save" | "remove" | "test") {
    setBusy(`${channel}:${action}`);
    setMessage(null);
    try {
      const res =
        action === "save"
          ? await fetch("/api/chat-alerts", {
              method: "PUT",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ channel, url: drafts[channel] }),
            })
          : await fetch(action === "remove" ? `/api/chat-alerts/${channel}` : `/api/chat-alerts/${channel}/test`, {
              method: action === "remove" ? "DELETE" : "POST",
              credentials: "include",
            });
      const body = (await res.json().catch(() => ({}))) as Partial<View> & { error?: string };
      if (!res.ok || body.ok === false) {
        setMessage({ channel, ok: false, text: body.error ?? "That didn't work. Try again." });
        return;
      }
      if (body.channels) setView(body as View);
      const name = channel === "discord" ? "Discord" : "Slack";
      if (action === "save") {
        setDrafts((old) => ({ ...old, [channel]: "" }));
        setMessage({ channel, ok: true, text: `${name} alerts are on. Send a test to check the channel.` });
      } else if (action === "remove") {
        setMessage({ channel, ok: true, text: `${name} alerts are off.` });
      } else {
        setMessage({ channel, ok: true, text: `Test sent. Check your ${name} channel.` });
      }
    } catch {
      setMessage({ channel, ok: false, text: "Couldn't reach Mayfly. Try again." });
    } finally {
      setBusy(null);
    }
  }

  if (!view) return null;

  return (
    <section className="board-rail-card bl-card ca-card" id="chat-alerts" aria-labelledby="ca-title">
      <div className="bl-head">
        <h2 id="ca-title">Chat alerts</h2>
      </div>
      <p>
        Get a message in your team&apos;s Discord or Slack when credit runs low, when it runs out, or when a preview fails
        to build. Paste a webhook link for each chat you use. Keep the link private: anyone with it can post to that channel.
      </p>
      <div className="ca-list">
        {CHANNELS.map((channel) => {
          const state = view.channels[channel.id];
          const note = message?.channel === channel.id ? message : null;
          return (
            <div className="ca-row" key={channel.id}>
              <div className="ca-top">
                <strong>{channel.name}</strong>
                <span className="ca-status" data-on={state.set ? "1" : undefined}>
                  {state.set ? "On" : "Off"}
                </span>
              </div>
              {state.set ? <p className="help ca-shown">Sending to {state.shown}</p> : null}
              {readOnly ? null : (
                <>
                  <form
                    className="bl-warn-row ca-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void call(channel.id, "save");
                    }}
                  >
                    <label>
                      <span>{state.set ? `New ${channel.name} webhook link` : `${channel.name} webhook link`}</span>
                      <input
                        type="url"
                        inputMode="url"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={300}
                        placeholder={channel.placeholder}
                        value={drafts[channel.id]}
                        onChange={(e) => setDrafts((old) => ({ ...old, [channel.id]: e.target.value }))}
                      />
                    </label>
                    <button type="submit" className="np-primary" disabled={busy !== null || !drafts[channel.id].trim()}>
                      {busy === `${channel.id}:save` ? "Saving…" : "Save"}
                    </button>
                  </form>
                  <p className="help">{channel.help}</p>
                  {state.set ? (
                    <div className="ca-actions">
                      <button type="button" className="np-secondary" disabled={busy !== null} onClick={() => void call(channel.id, "test")}>
                        {busy === `${channel.id}:test` ? "Sending…" : "Send test"}
                      </button>
                      <button type="button" className="np-secondary" disabled={busy !== null} onClick={() => void call(channel.id, "remove")}>
                        {busy === `${channel.id}:remove` ? "Removing…" : "Turn off"}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
              {note ? (
                <p className={note.ok ? "notice" : "error"} role={note.ok ? "status" : "alert"}>
                  {note.text}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
