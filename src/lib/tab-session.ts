/**
 * Sign out when the last Mayfly tab is closed, not only when the whole browser closes.
 *
 * Each signed-in tab has an id (kept in sessionStorage, so it survives reloads in that tab but not closing it)
 * and writes "still open" with the time into a shared list in localStorage every few seconds. Closing a tab
 * takes it off the list. A signed-in page that loads in a new tab while no other Mayfly tab is open means every
 * tab was closed and Mayfly was opened again: the caller signs out. Reloading, moving between pages in the same
 * tab and opening a second tab keep the sign-in. Sign-in pages leave a note so the first page after signing in
 * (including the trip to GitHub and back, which opens a fresh page) isn't mistaken for a reopened tab.
 */

const TABS_KEY = "mayfly-open-tabs";
const SIGNIN_KEY = "mayfly-signin-started-at";
const TAB_ID_KEY = "mayfly-tab-id";

/** Tabs write every 10 s; hidden tabs can be slowed to once a minute, so a tab counts as open for 90 s. */
export const TAB_GAP_MS = 90_000;
/** How long after opening a sign-in page the first signed-in page counts as "just signed in". */
export const SIGNIN_GRACE_MS = 15 * 60_000;
export const TAB_PING_MS = 10_000;

type Tabs = Record<string, number>;

function readTabs(): Tabs {
  try {
    const raw = JSON.parse(localStorage.getItem(TABS_KEY) ?? "{}") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const tabs: Tabs = {};
    for (const [id, at] of Object.entries(raw as Record<string, unknown>)) if (typeof at === "number") tabs[id] = at;
    return tabs;
  } catch {
    return {};
  }
}

function writeTabs(tabs: Tabs) {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
  } catch {
    // Storage can be blocked; then this check never signs anyone out.
  }
}

function storageWorks() {
  try {
    const probe = "mayfly-probe";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    sessionStorage.setItem(probe, "1");
    sessionStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function tabId(): { id: string; known: boolean } {
  try {
    const known = sessionStorage.getItem(TAB_ID_KEY);
    if (known) return { id: known, known: true };
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem(TAB_ID_KEY, id);
    return { id, known: false };
  } catch {
    return { id: "tab", known: true };
  }
}

/** Call on sign-in pages (sign in, admin sign-in, join, reset). */
export function noteSignInPage(now = Date.now()) {
  try {
    localStorage.setItem(SIGNIN_KEY, String(now));
  } catch {
    // ignore
  }
}

/**
 * Pure rule, for tests. `sameTab`: this tab was already open (a reload or a move to another page in it).
 * `others`: when each other tab last wrote. `signInAt`: when a sign-in page was last opened.
 */
export function wasClosed(now: number, sameTab: boolean, others: number[], signInAt: number, storage = true) {
  if (!storage || sameTab) return false;
  if (signInAt && now - signInAt < SIGNIN_GRACE_MS) return false;
  return !others.some((at) => now - at < TAB_GAP_MS);
}

let decided: boolean | null = null;
let myId = "";
// Set while the page is going away, so the "hidden" event that follows doesn't add the tab back.
let leaving = false;

/**
 * True once per page load when this signed-in page was opened after every Mayfly tab had been closed.
 * Later calls in the same page (client-side navigation) return false.
 */
export function reopenedAfterClose(now = Date.now()) {
  if (decided !== null) return false;
  const works = storageWorks();
  const { id, known } = tabId();
  myId = id;
  const tabs = readTabs();
  delete tabs[id];
  let signInAt = 0;
  try {
    signInAt = Number(localStorage.getItem(SIGNIN_KEY)) || 0;
  } catch {
    signInAt = 0;
  }
  const closed = wasClosed(now, known, Object.values(tabs), signInAt, works);
  decided = closed;
  if (closed) {
    try {
      sessionStorage.removeItem(TAB_ID_KEY);
    } catch {
      // ignore
    }
  } else {
    noteSignInPage(0);
    noteTabOpen(now);
  }
  return closed;
}

/** This tab is still open: call every few seconds and when the tab shows again. */
export function noteTabOpen(now = Date.now()) {
  if (!myId || leaving) return;
  const tabs = readTabs();
  tabs[myId] = now;
  for (const [id, at] of Object.entries(tabs)) if (now - at > 24 * 3600_000) delete tabs[id];
  writeTabs(tabs);
}

/** The page came back from the browser's back/forward cache. */
export function noteTabBack(now = Date.now()) {
  leaving = false;
  noteTabOpen(now);
}

/** This tab is going away (closed, reloaded or navigated). A reload re-adds it on load. */
export function noteTabLeaving() {
  if (!myId) return;
  leaving = true;
  const tabs = readTabs();
  delete tabs[myId];
  writeTabs(tabs);
}
