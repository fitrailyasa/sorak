"use client";

import { Tight } from "@/components/landing/tight";
import { AnimatePresence, m, useAnimationControls, useMotionValueEvent, useSpring } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";

import { rupiah } from "@/components/landing/shared";

const RULES = [
  { title: "Numbered tickets", body: "Every seat is issued once, with its own ticket number. Copying a QR, a number or a screenshot never creates a second entry." },
  { title: "A limit per fan", body: "The organizer sets how many tickets one account may hold in each class. Opening a second account does not reset it." },
  { title: "A resale cap", body: "Can't go? Resell on sorak at or below the cap the organizer set. A higher price is refused here and again by the ticket contract." },
];

function Count({ value }: { value: number }) {
  const spring = useSpring(value, { stiffness: 160, damping: 26 });
  const [shown, setShown] = useState(value);
  useEffect(() => {
    spring.set(value);
  }, [spring, value]);
  useMotionValueEvent(spring, "change", (latest) => setShown(latest));
  return <span className="num">{rupiah(shown)}</span>;
}

export function Rules() {
  const id = useId();
  const [face, setFace] = useState(500_000);
  const [cap, setCap] = useState(110);
  const [price, setPrice] = useState(550_000);
  const max = Math.floor((face * cap) / 100);
  const over = price > max;
  const shake = useAnimationControls();
  const wasOver = useRef(over);

  useEffect(() => {
    if (over && !wasOver.current) void shake.start({ x: [0, -6, 6, -4, 4, 0], transition: { duration: 0.3 } });
    wasOver.current = over;
  }, [over, shake]);

  const num = (value: string) => Math.max(0, Math.min(100_000_000, Math.floor(Number(value) || 0)));

  return (
    <section className="lp-sec lp-mist" id="resale-rules" aria-labelledby="rules-title">
      <div className="lp-wrap">
        <div className="lp-head">
          <p className="lp-kicker"><span className="num">03</span> Resale rules</p>
          <h2 id="rules-title" className="lp-h2"><Tight text="Three rules every ticket follows" /></h2>
          <p className="lp-sub">They are written into the ticket itself, so no one can switch them off at checkout.</p>
        </div>
        <div className="lp-rules">
          {RULES.map((rule) => (
            <article key={rule.title} className="lp-rule">
              <h3>{rule.title}</h3>
              <p>{rule.body}</p>
            </article>
          ))}
        </div>
        <div className="lp-calc" aria-labelledby={`${id}-t`}>
          <div className="lp-calc-form">
            <h3 id={`${id}-t`}>Try the resale cap</h3>
            <label className="lp-field">
              <span>Face price (Rp)</span>
              <input type="number" inputMode="numeric" min={1} step={1000} value={face} onChange={(event) => setFace(num(event.target.value))} />
            </label>
            <label className="lp-field">
              <span>Organizer's cap: <b className="num">{cap}%</b></span>
              <input type="range" min={100} max={200} step={5} value={cap} onChange={(event) => setCap(Number(event.target.value))} />
            </label>
            <label className="lp-field">
              <span>Your listing price (Rp)</span>
              <input type="number" inputMode="numeric" min={1} step={1000} value={price} onChange={(event) => setPrice(num(event.target.value))} aria-describedby={`${id}-r`} />
              <input type="range" min={Math.round(face * 0.5)} max={Math.max(Math.round(face * 2.2), price)} step={5000} value={price} onChange={(event) => setPrice(num(event.target.value))} aria-label="Listing price slider" />
            </label>
          </div>
          <m.div className="lp-calc-out" animate={shake} data-over={over || undefined}>
            <span className="lp-calc-label">Highest resale price allowed</span>
            <span className="lp-calc-max"><Count value={max} /></span>
            <span className="lp-calc-note num">{rupiah(face)} × {cap}%</span>
            <span className="lp-meter" aria-hidden="true">
              <m.span className="lp-meter-fill" animate={{ scaleX: Math.min(1, price / Math.max(1, Math.max(price, max) * 1.15)) }} transition={{ type: "spring", bounce: 0.1, visualDuration: 0.35 }} />
              <m.span className="lp-meter-cap" animate={{ left: `${Math.min(100, (max / Math.max(1, Math.max(price, max) * 1.15)) * 100)}%` }} transition={{ type: "spring", bounce: 0.1, visualDuration: 0.35 }} />
            </span>
            <span className="lp-meter-legend num"><span>Listing {rupiah(price)}</span><span>Cap {rupiah(max)}</span></span>
            <span id={`${id}-r`} className="lp-calc-result" role="status">
              <AnimatePresence mode="wait" initial={false}>
                <m.span key={over ? "over" : "ok"} className={`lp-badge tone-${over ? "out" : "on"}`} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.18 }}>
                  {over ? "Over the cap. This listing is refused." : "Within the cap. This listing is accepted."}
                </m.span>
              </AnimatePresence>
            </span>
          </m.div>
        </div>
      </div>
    </section>
  );
}
