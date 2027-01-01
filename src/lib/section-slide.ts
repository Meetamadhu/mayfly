import { flushSync } from "react-dom";

let last: ViewTransition | null = null;

/**
 * In the admin frame, a section picked in a page's own menu (Content, Payments) slides in beside that menu, over the one
 * before it (admin-dashboard.css). Elsewhere, and where the browser can't or the person asked for less motion, it just changes.
 */
export function slideSection(change: () => void) {
  const root = document.documentElement;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (calm || !document.querySelector(".md-app .md-sub-layout") || typeof document.startViewTransition !== "function") {
    change();
    return;
  }
  root.dataset.adminSection = "slides";
  const slide = document.startViewTransition(() => {
    flushSync(change);
    window.scrollTo(0, 0);
  });
  last = slide;
  // A quick second click skips the first slide, which rejects its `ready`.
  slide.ready.catch(() => undefined);
  void slide.finished.catch(() => undefined).then(() => {
    if (last === slide) delete root.dataset.adminSection;
  });
}
