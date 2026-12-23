"use client";

import { useEffect, useState } from "react";

const SECONDS_EACH = 4;

/** Where a card sits in the stack, counted from the one in front. */
const PLACES = ["front", "mid", "back"] as const;

/**
 * Three picture cards in a loose, tilted stack. They come to the front one after another, once round, and stop on
 * the first card. Clicking a card or its dot brings it to the front. A pointer or keyboard focus on them pauses the
 * change, picking a card ends it, and it never starts for people who ask for reduced motion.
 */
export function CardStack({ cards, label }: { cards: readonly { src: string; alt: string }[]; label: string }) {
  const [shown, setShown] = useState(0);
  const [auto, setAuto] = useState(false);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    setAuto(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useEffect(() => {
    if (!auto || held) return;
    const timer = window.setTimeout(() => {
      const next = (shown + 1) % cards.length;
      setShown(next);
      if (next === 0) setAuto(false);
    }, SECONDS_EACH * 1000);
    return () => window.clearTimeout(timer);
  }, [auto, held, shown, cards.length]);

  function pick(i: number) {
    setAuto(false);
    setShown(i);
  }

  return (
    <div
      className="ws-slides"
      role="group"
      aria-label={label}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div className="ws-slides-stage">
        {cards.map((card, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={card.src}
            src={card.src}
            alt={card.alt}
            width={1080}
            height={1000}
            data-place={PLACES[Math.min((i - shown + cards.length) % cards.length, PLACES.length - 1)]}
            onClick={() => pick(i)}
          />
        ))}
      </div>
      <div className="ws-slides-dots">
        {cards.map((card, i) => (
          <button
            key={card.src}
            type="button"
            aria-label={`Show card ${i + 1} of ${cards.length}`}
            aria-current={i === shown ? "true" : undefined}
            onClick={() => pick(i)}
          />
        ))}
      </div>
    </div>
  );
}
