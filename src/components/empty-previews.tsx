"use client";

import { SHOW_INTRO_EVENT } from "@/components/app-onboarding";
import { GridIcon } from "@/components/previews-states";

/**
 * What to do when the board has no previews yet: open a PR, finish setup, or start one by hand.
 */
export function EmptyPreviews({
  signedIn,
  client = false,
  setupNeeded,
  onNewPreview,
}: {
  signedIn: boolean;
  /** A signed-in client (not the admin): their next step is to ask for a repository. */
  client?: boolean;
  setupNeeded: boolean;
  onNewPreview?: () => void;
}) {
  if (client) {
    return (
      <section className="pv-state pv-empty-card" aria-labelledby="pv-empty-title">
        <span className="pv-state-icon" data-tone="brand" aria-hidden="true">
          <GridIcon />
        </span>
        <h2 id="pv-empty-title">Welcome to Mayfly</h2>
        <p>Your previews show up here. Three steps to the first one:</p>
        <ol className="pv-empty-steps">
          <li>Add your GitHub repository on the Repositories page</li>
          <li>Mayfly connects it, usually the same day</li>
          <li>Open a pull request: its preview link is posted on the pull request and listed here</li>
        </ol>
        <div className="pv-state-actions pv-state-inline">
          <a className="pv-state-btn pv-state-primary" href="/repositories">
            Add a repository
          </a>
          <button type="button" className="pv-state-btn" onClick={() => window.dispatchEvent(new Event(SHOW_INTRO_EVENT))}>
            Open the intro
          </button>
        </div>
        <p className="pv-empty-foot">
          Questions? See the <a href="/docs">docs</a> or <a href="/contact">contact us</a>.
        </p>
      </section>
    );
  }
  return (
    <section className="pv-state pv-empty-card" aria-labelledby="pv-empty-title">
      <span className="pv-state-icon" data-tone="brand" aria-hidden="true">
        <GridIcon />
      </span>
      <h2 id="pv-empty-title">No previews yet</h2>
      <p>Open a pull request and Mayfly builds a preview, lists it here, and puts it to sleep when nobody is looking.</p>
      <ol className="pv-empty-steps">
        <li>Open a pull request on a repository Mayfly is allowed to build</li>
        <li>Mayfly builds its preview, usually within a few minutes</li>
        <li>Open the link on the pull request</li>
      </ol>
      <div className="pv-state-actions pv-state-inline">
        {signedIn && onNewPreview ? (
          <button type="button" className="pv-state-btn pv-state-primary" onClick={onNewPreview}>
            New preview
          </button>
        ) : null}
        <button type="button" className="pv-state-btn" onClick={() => window.dispatchEvent(new Event(SHOW_INTRO_EVENT))}>
          Open the intro
        </button>
      </div>
      {signedIn ? (
        <p className="pv-empty-foot">
          You can also try a practice pull request on the <a href="/admin?tab=previews#simulator">Admin page</a>.
          {setupNeeded ? " Finish setup using the checklist above: Docker previews, allowed repositories, and the GitHub webhook." : ""}
        </p>
      ) : (
        <p className="pv-empty-foot">
          Running this Mayfly? <a href="/signin?tab=admin">Sign in</a> to finish setup and open a practice pull request.
        </p>
      )}
      <p className="pv-empty-foot pv-empty-kbd">
        Tip: press <kbd>Ctrl</kbd>+<kbd>K</kbd> (or <kbd>⌘</kbd>+<kbd>K</kbd>) for the command palette.
      </p>
    </section>
  );
}
