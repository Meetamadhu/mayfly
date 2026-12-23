"use client";

import { useEffect, useState } from "react";

const SECONDS_EACH = 4;

/**
 * Picture cards shown one at a time in the same place. They change by themselves once round and stop on the first
 * card, and the dots show any card. A pointer or keyboard focus on them pauses the change, picking a card ends it,
 * and it never starts for people who ask for reduced motion.
 */
export function CardSlides({ cards, label }: { cards: readonly { src: string; alt: string }[]; label: string }) {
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
          <img key={card.src} src={card.src} alt={card.alt} width={1080} height={1000} data-on={i === shown ? "1" : undefined} aria-hidden={i === shown ? undefined : true} />
        ))}
      </div>
      <div className="ws-slides-dots">
        {cards.map((card, i) => (
          <button
            key={card.src}
            type="button"
            aria-label={`Show card ${i + 1} of ${cards.length}`}
            aria-current={i === shown ? "true" : undefined}
            onClick={() => {
              setAuto(false);
              setShown(i);
            }}
          />
        ))}
      </div>
    </div>
  );
}
