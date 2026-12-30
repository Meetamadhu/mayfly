"use client";

import { STANDARD_RATE } from "@/lib/plans";
import { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/app-shell";
import {
  EnvironmentCard,
  formatLifetime,
  formatSleep,
  authorOf,
  matchesBoardAuthor,
  matchesBoardFilter,
  matchesBoardSearch,
  previewHref,
  previewPath,
  type BoardFilter,
} from "@/components/board-parts";
import {
  Popover,
  PreviewStats,
  PreviewsTable,
  PreviewTabs,
  SORT_LABELS,
  TABS,
  sortPreviews,
  type PreviewSort,
} from "@/components/previews-view";
import { NewPreviewDialog } from "@/components/new-preview-dialog";
import { PreviewDetails } from "@/components/preview-details";
import { EmptyPreviews } from "@/components/empty-previews";
import { ChipTick } from "@/components/previews-view";
import { NoMatch, OfflineBanner, PreviewsError, PreviewsOffline, PreviewsSkeleton } from "@/components/previews-states";
import { PREVIEW_SIZES, SIZE_INFO, type PreviewSize } from "@/lib/sizes";
import { SetupGuide } from "@/components/setup-guide";
import { WelcomeChecklist } from "@/components/welcome-checklist";
import { BoardFeedbackCard } from "@/components/product-feedback";
import { NEW_PREVIEW_EVENT } from "@/components/app-shell";
import { buildSetupSteps, setupComplete } from "@/lib/setup-guide";
import { usualBuildMs } from "@/lib/preview-details";
import type { Environment } from "@/lib/types";
import { usePreviewActions, usePreviewPanel } from "@/lib/use-preview-actions";
import { useOverview } from "@/lib/use-overview";
import { SignInNotice } from "@/components/sign-in-notice";
import { useResources } from "@/lib/use-resources";

const VIEW_KEY = "mayfly-previews-view";
const SORT_KEY = "mayfly-previews-sort";

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = localStorage.getItem(key) as T | null;
    if (raw && allowed.includes(raw)) return raw;
  } catch {
    // Storage can be blocked.
  }
  return fallback;
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked; the choice still applies on this page.
  }
}

/** "6 pull requests across 2 repos" */
function countLine(list: Environment[]) {
  const repos = new Set(list.map((env) => env.repository)).size;
  if (list.length === 0) return "No pull requests have a preview right now.";
  return `${list.length} pull request${list.length === 1 ? "" : "s"} across ${repos} repo${repos === 1 ? "" : "s"}.`;
}

export function Dashboard() {
  const { overview, loadError, polledAt, now, reload, retry, retrying, online } = useOverview();
  const [sizeFilter, setSizeFilter] = useState<PreviewSize | "all">("all");
  const [removedOnly, setRemovedOnly] = useState(false);
  const wantSearchFocus = useRef(false);

  useEffect(() => {
    if (!overview || !wantSearchFocus.current) return;
    wantSearchFocus.current = false;
    window.setTimeout(() => document.querySelector<HTMLInputElement>(".pv-search input")?.focus(), 50);
  }, [overview]);
  const resources = useResources(15_000);
  const [showRemoved, setShowRemoved] = useState(false);
  const [boardFilter, setBoardFilter] = useState<BoardFilter>("all");
  const [boardQuery, setBoardQuery] = useState("");
  const [boardAuthor, setBoardAuthor] = useState<string | null>(null);
  const [view, setView] = useState<"table" | "cards">("table");
  const [sort, setSort] = useState<PreviewSort>("visit");
  const { signedIn, busy, error, run } = usePreviewActions(reload);
  const panel = usePreviewPanel();
  const [newOpen, setNewOpen] = useState(false);

  useEffect(() => {
    setView(readPref(VIEW_KEY, ["table", "cards"] as const, "table"));
    setSort(readPref(SORT_KEY, ["visit", "newest", "expiring"] as const, "visit"));
    // Searches started from another page arrive as /board?q=…
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (q) setBoardQuery(q);
    if (params.get("search") === "1") wantSearchFocus.current = true;
    // /board?by=<github login> opens straight to one person's previews, so the link can be shared.
    const by = params.get("by")?.trim().toLowerCase().replace(/^@/, "");
    if (by && /^[a-z0-9-]{1,39}$/.test(by)) setBoardAuthor(by);
    // Command palette "New preview" from another page lands here as /board?new=1.
    if (params.get("new") === "1") {
      setNewOpen(true);
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("new");
        window.history.replaceState(null, "", url);
      } catch {
        // The dialog still opens.
      }
    }
  }, []);

  useEffect(() => {
    function openNew() {
      setNewOpen(true);
    }
    window.addEventListener(NEW_PREVIEW_EVENT, openNew);
    return () => window.removeEventListener(NEW_PREVIEW_EVENT, openNew);
  }, []);

  function pickAuthor(login: string | null) {
    setBoardAuthor(login);
    try {
      const url = new URL(window.location.href);
      if (login) url.searchParams.set("by", login);
      else url.searchParams.delete("by");
      window.history.replaceState(null, "", url);
    } catch {
      // The filter still applies; only the address bar isn't updated.
    }
  }


  function chooseView(next: "table" | "cards") {
    setView(next);
    writePref(VIEW_KEY, next);
  }

  function chooseSort(next: PreviewSort) {
    setSort(next);
    writePref(SORT_KEY, next);
  }

  function adminAction(env: Environment, action: "sleep" | "extend" | "destroy") {
    void run(env, action, action === "extend" ? 4 : undefined);
  }

  const config = overview?.config;
  const currency = overview?.currency ?? config?.currency ?? "₹";
  const costPerHour = overview?.costPerHour ?? STANDARD_RATE;
  const current = overview?.environments.filter((env) => env.status !== "destroyed") ?? [];
  const demoKey = config?.demo ?? null;
  const sizeOf = (env: Environment) => env.size ?? "standard";
  const matching = current.filter(
    (env) => matchesBoardSearch(env, boardQuery) && matchesBoardAuthor(env, boardAuthor) && (sizeFilter === "all" || sizeOf(env) === sizeFilter),
  );
  const visible = sortPreviews(
    matching.filter((env) => matchesBoardFilter(env, boardFilter, now, demoKey)),
    sort,
  );
  const tabCounts = Object.fromEntries(
    TABS.map(([id]) => [id, matching.filter((env) => matchesBoardFilter(env, id, now, demoKey)).length]),
  ) as Partial<Record<BoardFilter, number>>;
  // Everyone who has a preview up, with how many, for the "Opened by" filter.
  const authorCounts = new Map<string, number>();
  for (const env of current) {
    const login = authorOf(env);
    if (login) authorCounts.set(login, (authorCounts.get(login) ?? 0) + 1);
  }
  const authors = [...authorCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  // Keep a person picked from a link in the menu even when they have nothing up right now.
  if (boardAuthor && !authorCounts.has(boardAuthor)) authors.unshift([boardAuthor, 0]);
  const removed = overview?.environments.filter((env) => env.status === "destroyed") ?? [];
  const removedMatching = removed.filter(
    (env) => matchesBoardSearch(env, boardQuery) && matchesBoardAuthor(env, boardAuthor) && (sizeFilter === "all" || sizeOf(env) === sizeFilter),
  );
  const hasAny = current.length > 0 || removed.length > 0;
  const search = boardQuery.trim().toLowerCase();
  const allotted = search
    ? (overview?.repoAccounts ?? []).filter((item) => item.repository.toLowerCase().includes(search))
    : [];

  function clearFilters() {
    setBoardQuery("");
    setBoardFilter("all");
    setSizeFilter("all");
    setRemovedOnly(false);
    pickAuthor(null);
  }
  const dockerRuntime = config?.allowedRepositories != null;
  const panelEnv = panel.openId ? (overview?.environments.find((env) => env.id === panel.openId) ?? null) : null;
  const owners = [...new Set(current.map((env) => env.repository.split("/")[0]))];
  const filtersOn = (boardAuthor ? 1 : 0) + (view === "cards" ? 1 : 0) + (sizeFilter !== "all" ? 1 : 0);

  // Visitors don't see anyone's previews: ask them to sign in. When there's a demo preview, they can still try it.
  const visitor = overview?.viewer === "visitor";
  if (visitor && overview.environments.length === 0) {
    return (
      <AppShell active="dashboard">
        <SignInNotice title="Sign in to see your previews" text="Your previews, their status and what they cost show up here once you sign in. Signing in the first time creates your account." />
      </AppShell>
    );
  }

  return (
    <AppShell
      active="dashboard"
      githubConnected={Boolean(config?.githubConnected)}
      crumb={owners.length === 1 ? owners[0] : undefined}
      previewCount={overview ? current.length : undefined}
      search={{ value: boardQuery, onChange: setBoardQuery, placeholder: "Search repo, branch or person" }}
    >
      {visitor ? (
        <SignInNotice
          compact
          title="Sign in to see your previews"
          text="Below is a demo preview you can open. Your own previews show up here once you sign in; signing in the first time creates your account."
        />
      ) : null}

      {config?.deployer === "fake" ? (
        <p className="notice" role="status">
          Demo mode: previews are listed here but not actually started.
          {process.env.NEXT_PUBLIC_LIVE_DEMO_URL ? (
            <>
              {" "}
              <a href={process.env.NEXT_PUBLIC_LIVE_DEMO_URL}>Open the live demo</a>
            </>
          ) : null}
        </p>
      ) : null}

      <header className="pv-head" data-bare={!overview || !hasAny ? "1" : undefined}>
        <div className="pv-head-text">
          <h1 className="title-in-header">Previews</h1>
          <p className="pv-lede" aria-live="polite">
            {overview ? `${countLine(current)} ` : loadError || !online ? "" : "Loading previews… "}
            {config
              ? `Sleeps after ${formatSleep(config.sleepSeconds)} idle · kept up to ${formatLifetime(config.ttlHours)}.`
              : ""}
            {config?.privatePreviews ? " · Links need the team password." : ""}
          </p>
        </div>
        <div className="pv-head-actions">
          {signedIn ? (
            <button type="button" className="pv-btn pv-btn-primary" onClick={() => setNewOpen(true)}>
              <span aria-hidden="true">+</span> New preview
            </button>
          ) : null}
        </div>
      </header>

      {overview?.viewer === "user" ? <WelcomeChecklist /> : null}
      {overview?.viewer === "user" ? (
        <BoardFeedbackCard previewCount={overview.environments.filter((env) => `${env.repository}#${env.prNumber}` !== demoKey).length} />
      ) : null}

      {signedIn && config ? (
        <SetupGuide
          config={config}
          previewCount={(overview?.environments ?? []).filter((env) => `${env.repository}#${env.prNumber}` !== demoKey).length}
        />
      ) : null}

      <div className="pv-stats-wrap" data-bare={!overview || !hasAny ? "1" : undefined}>
        <PreviewStats overview={overview ?? null} current={current} now={now} />
      </div>

      {!online ? <OfflineBanner /> : null}

      {overview && hasAny ? (
        <div className="pv-toolbar2">
          <PreviewTabs
            value={boardFilter}
            counts={tabCounts}
            active={!removedOnly}
            onChange={(next) => {
              setRemovedOnly(false);
              setBoardFilter(next);
            }}
            extra={
              removed.length > 0 ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={removedOnly}
                  className="pv-tab"
                  onClick={() => setRemovedOnly((value) => !value)}
                >
                  {removedOnly ? <ChipTick /> : null}
                  Removed
                  <span className="pv-tab-count">{removedMatching.length}</span>
                </button>
              ) : null
            }
          />
          <div className="pv-toolbar-actions">
            <Popover
              label={
                <>
                  Filters{filtersOn > 0 ? <span className="pv-badge">{filtersOn}</span> : null}
                </>
              }
            >
              {() => (
                <div className="pv-filters">
                  <label className="pv-field">
                    <span>Opened by</span>
                    <select value={boardAuthor ?? ""} onChange={(event) => pickAuthor(event.target.value || null)}>
                      <option value="">Everyone</option>
                      {authors.map(([login, count]) => (
                        <option key={login} value={login}>
                          @{login} ({count})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="pv-field pv-size-pop">
                    <span>Size</span>
                    <select value={sizeFilter} onChange={(event) => setSizeFilter(event.target.value as PreviewSize | "all")}>
                      <option value="all">All sizes</option>
                      {PREVIEW_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {SIZE_INFO[size].label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <fieldset className="pv-field">
                    <legend>Show as</legend>
                    <div className="pv-seg" role="group">
                      <button type="button" aria-pressed={view === "table"} onClick={() => chooseView("table")}>
                        Table
                      </button>
                      <button type="button" aria-pressed={view === "cards"} onClick={() => chooseView("cards")}>
                        Cards
                      </button>
                    </div>
                  </fieldset>
                  {filtersOn > 0 ? (
                    <button
                      type="button"
                      className="pv-link"
                      onClick={() => {
                        pickAuthor(null);
                        chooseView("table");
                        setSizeFilter("all");
                      }}
                    >
                      Reset
                    </button>
                  ) : null}
                </div>
              )}
            </Popover>
            <Popover label={<>Sort: {SORT_LABELS[sort]}</>}>
              {(close) => (
                <div className="pv-sort" role="menu">
                  {(Object.keys(SORT_LABELS) as PreviewSort[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={sort === id}
                      onClick={() => {
                        chooseSort(id);
                        close();
                      }}
                    >
                      {SORT_LABELS[id]}
                    </button>
                  ))}
                </div>
              )}
            </Popover>
          </div>
        </div>
      ) : null}
      {boardAuthor ? (
        <p className="pv-filter-note">
          Showing @{boardAuthor}&apos;s previews.{" "}
          <button type="button" className="pv-link" onClick={() => pickAuthor(null)}>
            Show everyone&apos;s
          </button>
        </p>
      ) : null}
      {allotted.length > 0 && visible.length > 0 ? (
        <p className="pv-filter-note">
          {allotted.map((item) => `${item.repository} belongs to ${item.account}`).join(". ")}.
        </p>
      ) : null}

      {loadError && overview ? <p className="error" role="alert">{loadError}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}

      {!overview ? (
        !online ? (
          <PreviewsOffline retrying={retrying} onRetry={() => void retry()} />
        ) : loadError ? (
          <PreviewsError message={loadError} retrying={retrying} onRetry={() => void retry()} />
        ) : (
          <PreviewsSkeleton />
        )
      ) : removedOnly ? (
        removedMatching.length === 0 ? (
          <NoMatch query={boardQuery} owned={allotted} onClear={clearFilters} />
        ) : (
          <div className="stack env-card-stack" data-view="list">
            {removedMatching.map((env) => (
              <EnvironmentCard
                key={env.id}
                env={env}
                now={now}
                demo={config?.demo === `${env.repository}#${env.prNumber}`}
                signedIn={signedIn}
                busy={busy}
                onAdminAction={(item, action) => void adminAction(item, action)}
                onShowLifecycle={(item) => panel.open(item.id)}
              />
            ))}
          </div>
        )
      ) : current.length === 0 && !(boardQuery || sizeFilter !== "all" || boardAuthor) ? (
        <EmptyPreviews
          signedIn={signedIn}
          client={!signedIn && overview?.viewer === "user"}
          setupNeeded={Boolean(config && !setupComplete(buildSetupSteps({ config, previewCount: 0, origin: "" })))}
          onNewPreview={signedIn ? () => setNewOpen(true) : undefined}
        />
      ) : visible.length === 0 ? (
        <NoMatch query={boardQuery} owned={allotted} onClear={clearFilters} />
      ) : view === "table" && visible.length > 0 ? (
        <PreviewsTable
          previews={visible}
          demoKey={demoKey}
          now={now}
          signedIn={signedIn}
          client={overview?.viewer === "user"}
          busy={busy}
          currency={currency}
          costPerHour={costPerHour}
          measured={Boolean(resources?.previews)}
          resourcesFor={(env) => (env.deploymentId ? resources?.previews?.[env.deploymentId] : undefined)}
          onAdminAction={(item, action) => void adminAction(item, action)}
          onShowHistory={(item) => panel.open(item.id)}
          onPickAuthor={pickAuthor}
        />
      ) : (
        <div className="stack env-card-stack" data-view="grid">
          {visible.map((env) => (
            <EnvironmentCard
              key={env.id}
              env={env}
              now={now}
              demo={demoKey === `${env.repository}#${env.prNumber}`}
              signedIn={signedIn}
              busy={busy}
              onAdminAction={(item, action) => void adminAction(item, action)}
              onShowLifecycle={(item) => panel.open(item.id)}
              onPickAuthor={pickAuthor}
              resources={env.deploymentId ? resources?.previews?.[env.deploymentId] : undefined}
              measured={Boolean(resources?.previews)}
            />
          ))}
        </div>
      )}

      <div className="board-toolbar pv-toolbar" hidden={!overview}>
        <div className="board-toolbar-main">
          <details className="advanced">
            <summary>
              Behind the scenes
              {overview && overview.deployments.length > 0 ? (
                <span className="advanced-count">{overview.deployments.length}</span>
              ) : null}
            </summary>
            <p className="advanced-help">
              {dockerRuntime
                ? "The containers running on the server right now, one per preview."
                : "The programs running on the server right now, one per preview."}
            </p>
            <div className="stack advanced-list">
              {overview && overview.deployments.length === 0 ? (
                <p className="empty">Nothing is running. Closed and expired previews have been cleaned up.</p>
              ) : null}
              {overview?.deployments.map((deployment) => (
                <article className="deployment" key={deployment.deploymentId}>
                  <div className="deployment-main">
                    <strong>
                      {deployment.repository}
                      <span> #{deployment.prNumber}</span>
                    </strong>
                    <p className="meta">
                      <span className="chip mono">{deployment.sha.slice(0, 8)}</span>
                      {deployment.port ? <span className="chip port-chip">port {deployment.port}</span> : null}
                    </p>
                  </div>
                  {config?.deployer === "fake" ? null : (
                    <a className="open-preview secondary" href={previewHref(deployment.url) ?? previewPath(deployment.url)}>
                      Open
                    </a>
                  )}
                </article>
              ))}
            </div>
          </details>
          {polledAt != null ? (
            <p className="updated">Updated {Math.max(0, Math.floor((now - polledAt) / 1000))} s ago</p>
          ) : null}
        </div>

        {overview && removed.length > 0 ? (
          <button
            type="button"
            className="history-toggle secondary"
            aria-expanded={showRemoved}
            onClick={() => setShowRemoved((open) => !open)}
          >
            {showRemoved ? "Hide removed" : "Show removed"}
            <span>{removed.length}</span>
          </button>
        ) : null}
      </div>

      {showRemoved && removed.length > 0 ? (
        <div className="stack env-card-stack" data-view="list">
          {removed.map((env) => (
            <EnvironmentCard
              key={env.id}
              env={env}
              now={now}
              demo={config?.demo === `${env.repository}#${env.prNumber}`}
              signedIn={signedIn}
              busy={busy}
              onAdminAction={(item, action) => void adminAction(item, action)}
              onShowLifecycle={(item) => panel.open(item.id)}
            />
          ))}
        </div>
      ) : null}

      {config?.deployer === "fake" ? (
        <p className="footer">
          This site only keeps the list. The previews themselves run on the server where Mayfly is installed.
        </p>
      ) : null}

      <NewPreviewDialog
        open={newOpen}
        repositories={
          config?.allowedRepositories?.length
            ? config.allowedRepositories
            : [...new Set((overview?.environments ?? []).filter((env) => `${env.repository}#${env.prNumber}` !== demoKey).map((env) => env.repository))]
        }
        costPerHour={costPerHour}
        currency={currency}
        usualTtlHours={config?.ttlHours ?? 168}
        onClose={() => setNewOpen(false)}
        onStarted={(env) => {
          setNewOpen(false);
          void reload();
          panel.open(env.id);
        }}
      />
      <PreviewDetails
        env={panelEnv}
        demo={panelEnv ? demoKey === `${panelEnv.repository}#${panelEnv.prNumber}` : false}
        now={now}
        signedIn={signedIn}
        client={overview?.viewer === "user"}
        busy={busy}
        error={error}
        currency={currency}
        costPerHour={costPerHour}
        fallbackSleepSeconds={config?.sleepSeconds ?? 1800}
        usualBuildMs={usualBuildMs(current)}
        backLabel="Previews"
        onAction={run}
        onClose={panel.close}
      />
    </AppShell>
  );
}
