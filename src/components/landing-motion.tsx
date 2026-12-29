"use client";

import { useEffect, type RefObject } from "react";

/**
 * Scroll motion for the home page: one short fade as each block first comes into view. The hero never moves. It is
 * added in the browser after the page loads, so without scripts, or with reduced motion, the page is fully visible.
 */

const REVEALS = [
  ".lp-section > h2",
  ".lp-states",
  ".lp-life",
  ".lp-try",
  ".lp-start",
  ".lp-proof-head",
  ".lp-service-cards",
  ".lp-stacks",
  ".lp-show-card",
  ".lp-access",
  ".lp-cost",
  ".lp-band-plans .pr-grid",
  ".lp-includes-wrap",
  ".lp-getapp",
  ".lp-clients .ws-logos",
  ".lp-ticker",
  ".lp-faq-intro",
  ".lp-faq-list",
  ".lp-final",
].join(", ");

const FRAMES: Keyframe[] = [
  { opacity: 0, translate: "0 8px" },
  { opacity: 1, translate: "0 0" },
];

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
  const waiting = new Set<HTMLElement>();
  const running = new Set<Animation>();

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const el = entry.target as HTMLElement;
      observer.unobserve(el);
      waiting.delete(el);
      delete el.dataset.fxWait;
      const animation = el.animate(FRAMES, { duration: 250, easing: "ease-out" });
      running.add(animation);
      animation.onfinish = animation.oncancel = () => running.delete(animation);
    }
  });

  for (const el of root.querySelectorAll<HTMLElement>(REVEALS)) {
    // Whatever is already on screen, or above it, stays as it is.
    if (el.getBoundingClientRect().top < window.innerHeight) continue;
    waiting.add(el);
    el.dataset.fxWait = "1";
    observer.observe(el);
  }

  return () => {
    observer.disconnect();
    running.forEach((animation) => animation.cancel());
    for (const el of waiting) delete el.dataset.fxWait;
  };
}
