"use client";

import { Fragment } from "react";
import { m, useReducedMotion, useScroll, useTransform } from "motion/react";
import { useRef } from "react";

import { ConcertCarousel } from "@/components/landing/concert-carousel";
import { ease, phaseText, rupiah, type LandingEvent } from "@/components/landing/shared";
import { PressLink } from "@/components/motion/press";

const HEADLINE = "Concert tickets for real fans.";

export function Hero({ events }: { events: LandingEvent[] }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const lift = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : -80]);
  const fade = useTransform(scrollYProgress, [0, 0.7], [1, 0]);
  const words = HEADLINE.split(" ");
  const onSale = events.find((event) => event.phase === "open" && !event.soldOut);
  const soon = events.find((event) => event.phase === "upcoming");
  const live = [onSale, soon].filter((event): event is LandingEvent => Boolean(event));

  return (
    <section className="lp-hero" ref={ref} aria-labelledby="lp-hero-title">
      <m.div className="lp-hero-art" initial={reduce ? false : { opacity: 0, scale: 1.04 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1.1, ease }}>
        <ConcertCarousel />
      </m.div>
      <div className="lp-hero-scrim" aria-hidden="true" />
      <m.div className="lp-hero-copy" style={{ y: lift, opacity: fade }}>
        <m.p className="lp-eyebrow" initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease, delay: 0.1 }}>
          <i aria-hidden="true" /> Numbered tickets · Fair resale · Paid in rupiah
        </m.p>
        <h1 id="lp-hero-title" className="lp-display" aria-label={HEADLINE}>
          {words.map((word, index) => (
            <Fragment key={`${word}-${index}`}>
              <span className="lp-word" aria-hidden="true">
                <m.span initial={reduce ? false : { y: "110%" }} animate={{ y: 0 }} transition={{ duration: 0.7, ease, delay: 0.15 + index * 0.06 }}>
                  {word.replace(/[.,!?]+$/, "")}
                  {/[.,!?]+$/.test(word) ? <span className="lp-punct lp-dot">{word.match(/[.,!?]+$/)?.[0]}</span> : null}
                </m.span>
              </span>{" "}
            </Fragment>
          ))}
        </h1>
        <m.div className="lp-hero-foot" initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease, delay: 0.5 }}>
          <PressLink className="lp-btn solid lg" href="/events">
            Browse Concerts
            <svg viewBox="0 0 16 16" aria-hidden="true" className="lp-arrow"><path d="M3 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </PressLink>
          {live.length > 0 ? (
            <ul className="lp-now" aria-label="Selling now">
              {live.map((event) => {
                const state = phaseText(event.phase, event.soldOut);
                return (
                  <li key={event.id}>
                    <PressLink href={`/events/${event.id}`} className={`lp-now-item tone-${state.tone}`}>
                      <i aria-hidden="true" />
                      <span className="lp-now-state">{state.label}</span>
                      <span className="lp-now-name">{event.name}</span>
                      <span className="lp-now-price num">{rupiah(event.lowestFacePrice)}</span>
                    </PressLink>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </m.div>
      </m.div>
      <span className="lp-hero-hint" aria-hidden="true">Drag the ring</span>
    </section>
  );
}
