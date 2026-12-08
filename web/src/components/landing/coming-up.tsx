"use client";

import { Tight } from "@/components/landing/tight";
import Link from "next/link";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { useMemo, useState } from "react";

import { EventPoster } from "@/components/event-poster";
import { phaseText, rupiah, shortDate, type LandingEvent } from "@/components/landing/shared";
import { eventImageSrc } from "@/lib/event-image";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "on", label: "On sale" },
  { key: "soon", label: "Opens soon" },
] as const;

type Filter = (typeof FILTERS)[number]["key"];

export function ComingUp({ events }: { events: LandingEvent[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = useMemo(
    () => events.filter((event) => filter === "all" || phaseText(event.phase, event.soldOut).tone === filter).slice(0, 4),
    [events, filter],
  );

  return (
    <section className="lp-sec lp-mist" id="concerts" aria-labelledby="concerts-title">
      <div className="lp-wrap">
        <div className="lp-head row">
          <div>
            <h2 id="concerts-title" className="lp-h2"><Tight text="Coming up" /></h2>
            <p className="lp-sub">Concerts and festivals selling on sorak right now. Prices are face value in rupiah.</p>
          </div>
          <Link className="lp-btn ghost" href="/events">All concerts</Link>
        </div>
        {events.length === 0 ? (
          <p className="lp-empty">No concerts are on sale yet. New drops show up here the moment an organizer publishes.</p>
        ) : (
          <LayoutGroup>
            <div className="lp-chips" role="group" aria-label="Filter concerts">
              {FILTERS.map((item) => (
                <button key={item.key} type="button" className="lp-chip" aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>
                  {filter === item.key ? <m.span layoutId="chip-pill" className="lp-chip-pill" transition={{ type: "spring", bounce: 0.15, visualDuration: 0.28 }} /> : null}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
            <m.ul className="lp-cards" layout>
              <AnimatePresence mode="popLayout" initial={false}>
                {shown.map((event) => {
                  const state = phaseText(event.phase, event.soldOut);
                  return (
                    <m.li key={event.id} layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ type: "spring", bounce: 0.1, visualDuration: 0.35 }}>
                      <Link href={`/events/${event.id}`} className="lp-card">
                        <span className="lp-card-cover">
                          <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} alt="" />
                          <span className={`lp-badge tone-${state.tone}`}>{state.label}</span>
                        </span>
                        <span className="lp-card-body">
                          <span className="lp-card-name">{event.name}</span>
                          <span className="lp-card-meta">{shortDate(event.start)}</span>
                          <span className="lp-card-meta">{event.venue}</span>
                        </span>
                        <span className="lp-card-price">
                          <small>From</small>
                          <span className="num">{rupiah(event.lowestFacePrice)}</span>
                        </span>
                      </Link>
                    </m.li>
                  );
                })}
              </AnimatePresence>
              {shown.length === 0 ? <li className="lp-empty">Nothing in this filter right now.</li> : null}
            </m.ul>
          </LayoutGroup>
        )}
      </div>
    </section>
  );
}
