"use client";

import { m, useAnimationFrame, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform, useVelocity } from "motion/react";
import { useRef } from "react";

const wrap = (min: number, max: number, value: number) => {
  const span = max - min;
  return ((((value - min) % span) + span) % span) + min;
};

function Row({ words, speed, tone }: { words: string[]; speed: number; tone: "solid" | "outline" | "mono" }) {
  const reduce = useReducedMotion();
  const base = useMotionValue(0);
  const { scrollY } = useScroll();
  const velocity = useSpring(useVelocity(scrollY), { damping: 50, stiffness: 400 });
  const boost = useTransform(velocity, [-1000, 0, 1000], [-4, 0, 4], { clamp: false });
  const direction = useRef(1);
  const x = useTransform(base, (value) => `${wrap(-25, -50, value)}%`);

  useAnimationFrame((_, delta) => {
    if (reduce) return;
    let move = direction.current * speed * (delta / 1000);
    const extra = boost.get();
    if (extra < 0) direction.current = -1;
    else if (extra > 0) direction.current = 1;
    move += direction.current * move * extra;
    base.set(base.get() + move);
  });

  const line = words.map((word, index) => (
    <span key={index} className="lp-mq-item">
      {word}
      <svg viewBox="0 0 24 24" aria-hidden="true" className="lp-mq-star"><path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z" fill="currentColor" /></svg>
    </span>
  ));

  return (
    <div className={`lp-mq-row tone-${tone}`}>
      <m.div className="lp-mq-track" style={{ x }}>
        {line}
        {line}
        {line}
        {line}
      </m.div>
    </div>
  );
}

/** Two bands that drift by themselves and speed up, or reverse, with the scroll. */
export function VelocityMarquee() {
  return (
    <section className="lp-mq" aria-label="What every sorak ticket includes">
      <p className="sr">Numbered tickets, a fair resale cap, payment in rupiah, a live QR every 30 seconds, and a limit per fan.</p>
      <div aria-hidden="true">
        <Row tone="solid" speed={2.2} words={["Numbered tickets", "Real fans first", "Pay in rupiah", "One scan, one entry"]} />
        <Row tone="mono" speed={-2.8} words={["SRK-1001", "Rp850,000", "110% RESALE CAP", "2 TICKETS MAX", "QR · 30s", "GATE A"]} />
      </div>
    </section>
  );
}
