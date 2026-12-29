"use client";

import { Fragment, useEffect, type RefObject } from "react";

/**
 * Scroll motion for the home page. Everything is added in the browser after the page loads, so without scripts, or
 * with reduced motion, the page is plain and fully visible. Styles live at the end of landing-home.css.
 */

/** A heading split into words, so they can come into focus one after another. */
export function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(" ").map((word, i) => (
        <Fragment key={i}>
          {i ? " " : null}
          <span className="lp-w">{word}</span>
        </Fragment>
      ))}
    </>
  );
}

const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";

type Kind = "words" | "rise" | "left" | "right" | "zoom" | "wipe" | "burst";

const FRAMES: Record<Exclude<Kind, "words" | "burst">, Keyframe[]> = {
  rise: [
    { opacity: 0, translate: "0 44px", filter: "blur(8px)" },
    { opacity: 1, translate: "0 0", filter: "blur(0px)" },
  ],
  left: [
    { opacity: 0, translate: "-60px 0", filter: "blur(8px)" },
    { opacity: 1, translate: "0 0", filter: "blur(0px)" },
  ],
  right: [
    { opacity: 0, translate: "60px 0", filter: "blur(8px)" },
    { opacity: 1, translate: "0 0", filter: "blur(0px)" },
  ],
  zoom: [
    { opacity: 0, scale: "0.9", translate: "0 40px", filter: "blur(10px)" },
    { opacity: 1, scale: "1", translate: "0 0", filter: "blur(0px)" },
  ],
  wipe: [
    { clipPath: "inset(0 100% 0 0)", opacity: 0.2 },
    { clipPath: "inset(0 0% 0 0)", opacity: 1 },
  ],
};

const REVEALS: [string, Kind][] = [
  [".lp-proof > .lp-kicker, .lp-services-head .lp-kicker, .lp-band .lp-kicker, .lp-clients > .lp-kicker, .lp-quotes > .lp-kicker, .lp-faq-intro .lp-kicker", "wipe"],
  ["section h2", "words"],
  [".lp-proof-lede, .lp-proof-more, .lp-early-note, .lp-clients > a, .lp-quotes-foot, .lp-faq-more", "rise"],
  [".lp-proof li, .lp-states > li, .pr-card, .lp-includes li", "rise"],
  [".lp-show-card:first-child", "left"],
  [".lp-show-card:last-child, .lp-service-cards > li", "right"],
  [".lp-life, .lp-start, .lp-access, .lp-est-col, .lp-includes-wrap, .lp-getapp, .lp-ticker, .lp-faq-list", "zoom"],
  [".lp-getapp-copy > :not(h2, .lp-kicker), .lp-faq-list details", "rise"],
  [".lp-final", "burst"],
  [".lp-final-text p, .lp-final-actions", "rise"],
];

/** Pieces inside a card that follow it in. */
const FOLLOW: [string, string][] = [[".lp-show-card", ".lp-mock-body > *"]];

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Distance from the top of the page, ignoring transforms. */
function pageTop(el: HTMLElement) {
  let top = 0;
  for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
  return top;
}

export function useLandingMotion(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let stop = () => {};
    const sync = () => {
      stop();
      stop = media.matches ? () => {} : startMotion(root);
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      stop();
    };
  }, [ref]);
}

function startMotion(root: HTMLElement) {
  root.dataset.motion = "1";
  const all = (selector: string, within: ParentNode = root) => [...within.querySelectorAll<HTMLElement>(selector)];
  const one = (selector: string) => root.querySelector<HTMLElement>(selector);
  const narrow = window.matchMedia("(max-width: 980px)").matches;
  const running = new Set<Animation>();
  const timers = new Set<number>();

  function play(el: HTMLElement, frames: Keyframe[], delay: number, duration = 900) {
    const animation = el.animate(frames, { duration, delay, easing: EASE, fill: "backwards" });
    running.add(animation);
    animation.onfinish = animation.oncancel = () => running.delete(animation);
  }

  /* ---- Things that come in once, the first time they are scrolled to ---- */
  const waiting = new Map<HTMLElement, Kind>();

  function reveal(el: HTMLElement, delay: number) {
    const kind = waiting.get(el);
    if (!kind) return;
    waiting.delete(el);
    observer.unobserve(el);
    delete el.dataset.fxWait;
    if (kind === "words") {
      const words = all(".lp-w", el);
      if (!words.length) play(el, FRAMES.rise, delay);
      words.forEach((word, i) =>
        play(
          word,
          [
            { opacity: 0, translate: "0 0.6em", filter: "blur(10px)" },
            { opacity: 1, translate: "0 0", filter: "blur(0px)" },
          ],
          delay + i * 70,
          800,
        ),
      );
      return;
    }
    if (kind === "burst") {
      play(el, FRAMES.zoom, delay);
      el.dataset.burst = "1";
      timers.add(window.setTimeout(() => delete el.dataset.burst, 3200));
      return;
    }
    const sideways = kind === "left" || kind === "right";
    play(el, FRAMES[sideways && narrow ? "rise" : kind], delay);
    for (const [parent, children] of FOLLOW) {
      if (el.matches(parent)) all(children, el).forEach((child, i) => play(child, FRAMES.rise, delay + 300 + i * 130, 700));
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)
        .forEach((entry, i) => reveal(entry.target as HTMLElement, Math.min(i, 6) * 110));
    },
    { rootMargin: "0px 0px -8% 0px" },
  );

  // On phones the client cards sit in a swipeable row, so the row comes in as one piece.
  const clients: [string, Kind] = [window.matchMedia("(max-width: 700px)").matches ? ".lp-clients .ws-logos" : ".lp-clients .ws-card", "zoom"];
  for (const [selector, kind] of [...REVEALS, clients]) {
    for (const el of all(selector)) {
      // Whatever is already on screen, or above it, stays as it is.
      if (!el.offsetParent || el.getBoundingClientRect().top < window.innerHeight) continue;
      waiting.set(el, kind);
      el.dataset.fxWait = "1";
      observer.observe(el);
    }
  }

  const onFocus = (event: FocusEvent) => {
    for (const el of [...waiting.keys()]) if (el.contains(event.target as Node)) reveal(el, 0);
  };
  root.addEventListener("focusin", onFocus);

  /* ---- Things that follow the scroll position ---- */
  type Track = { el: HTMLElement; update: (top: number, height: number, view: number) => void };
  const tracks: Track[] = [];
  const touched = new Set<HTMLElement>();
  const set = (el: HTMLElement, name: string, value: number) => {
    touched.add(el);
    el.style.setProperty(name, value.toFixed(3));
  };
  const track = (el: HTMLElement, update: Track["update"]) => tracks.push({ el, update });
  /** 0 as the element enters at the bottom, 1 once its top has climbed to `end` of the screen. */
  const enter = (top: number, view: number, end = 0.4) => clamp((view - top) / (view * (1 - end)));

  const hero = one(".lp-hero-band");
  if (hero) track(hero, (top, height) => set(hero, "--fx-out", clamp(-top / height)));

  for (const selector of [".lp-service-previews", ".lp-est-col", ".lp-life"]) {
    const el = one(selector);
    if (el) track(el, (top, _height, view) => set(el, "--fx-in", enter(top, view, selector === ".lp-life" ? 0.3 : 0.4)));
  }

  // The phone rises each time most of its spot comes into view, also when the page opens on this section.
  const phone = one(".lp-getapp-phone");
  if (phone) {
    phone.dataset.phone = "down";
    track(phone, (top, height, view) => {
      if (top > view || top + height < 0) phone.dataset.phone = "down";
      else if (top < view - Math.min(height, view) * 0.7 && phone.dataset.phone !== "up") phone.dataset.phone = "up";
    });
  }

  const faq = one(".lp-faq-list");
  if (faq) track(faq, (top, height, view) => set(faq, "--fx-pass", clamp((view * 0.75 - top) / (height + view * 0.4))));

  // The four states light up in turn while their row crosses the screen.
  const states = one(".lp-states");
  const steps = states ? all(":scope > li", states) : [];
  if (states && steps.length) {
    track(states, (top, height, view) => {
      const progress = (view * 0.85 - top) / (height + view * 0.6);
      const lit = progress > 0 && progress < 1 ? Math.floor(progress * steps.length) : -1;
      steps.forEach((step, i) => {
        if (i === lit) step.dataset.fxLit = "1";
        else delete step.dataset.fxLit;
      });
    });
  }

  let frame = 0;
  function draw() {
    frame = 0;
    const view = window.innerHeight;
    const scroll = window.scrollY;
    for (const { el, update } of tracks) {
      const top = pageTop(el) - scroll;
      const height = el.offsetHeight;
      // Far-off elements still get their end values, so a jump down the page leaves nothing half drawn.
      update(top, height, view);
    }
    // Anything jumped past (an anchor link, the End key) is shown without waiting.
    for (const el of [...waiting.keys()]) {
      if (pageTop(el) + el.offsetHeight < scroll) {
        waiting.delete(el);
        observer.unobserve(el);
        delete el.dataset.fxWait;
      }
    }
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };
  draw();
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  const resized = new ResizeObserver(schedule);
  resized.observe(root);

  return () => {
    observer.disconnect();
    if (phone) delete phone.dataset.phone;
    resized.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    root.removeEventListener("focusin", onFocus);
    timers.forEach((id) => window.clearTimeout(id));
    running.forEach((animation) => animation.cancel());
    for (const el of all("[data-fx-wait], [data-fx-lit], [data-burst]")) {
      for (const name of ["fxWait", "fxLit", "burst"]) delete el.dataset[name];
    }
    for (const el of touched) for (const name of ["--fx-out", "--fx-pass", "--fx-in"]) el.style.removeProperty(name);
    delete root.dataset.motion;
  };
}
