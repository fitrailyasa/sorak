"use client";

import { AnimatePresence, LayoutGroup, m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { CatalogPager, pageOf } from "@/components/catalog-pager";
import { ClientLoading } from "@/components/client-loading";
import { EventPoster } from "@/components/event-poster";
import { ConcertDrawer, type DrawerShow } from "@/components/landing/concert-drawer";
import { phaseText } from "@/components/landing/shared";
import { Segmented } from "@/components/motion/segmented";
import { api } from "@/lib/api-client";
import { concertFallback, eventImageSrc } from "@/lib/event-image";
import { idr, when } from "@/lib/format";
import type { EventCard } from "@/lib/types";

const VIEWS = [
  { key: "grid", label: "Grid" },
  { key: "list", label: "List" },
] as const;

type View = (typeof VIEWS)[number]["key"];
type Filter = "all" | "on" | "soon" | "past";

const spring = { type: "spring" as const, bounce: 0.15, visualDuration: 0.45 };

function tone(event: EventCard) {
  return phaseText(event.phase, event.soldOut).tone;
}

/** Concert catalog in the K95 works style: a clean photo grid or a typographic list, both opening a detail drawer. */
export default function EventsPage() {
  const reduce = useReducedMotion();
  const [events, setEvents] = useState<EventCard[] | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("grid");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    api<{ events: EventCard[] }>("/api/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Could not load."));
  }, []);

  const counts = useMemo(() => {
    const list = events ?? [];
    return {
      all: list.length,
      on: list.filter((event) => tone(event) === "on").length,
      soon: list.filter((event) => tone(event) === "soon").length,
      past: list.filter((event) => tone(event) === "out" || tone(event) === "closed").length,
    };
  }, [events]);

  const filtered = useMemo(
    () => (events ?? []).filter((event) => filter === "all" || (filter === "past" ? tone(event) === "out" || tone(event) === "closed" : tone(event) === filter)),
    [events, filter],
  );
  const current = pageOf(filtered, page);
  const open = (events ?? []).find((event) => event.id === openId) ?? null;
  const onClose = useCallback(() => setOpenId(null), []);

  const show = useMemo<DrawerShow | null>(() => {
    if (!open) return null;
    const state = phaseText(open.phase, open.soldOut);
    return {
      image: eventImageSrc(open.id, Boolean(open.hasImage), "card"),
      fallback: concertFallback(open.id, "card"),
      title: open.name,
      badge: state,
      facts: [
        { label: "Schedule", value: when(open.start) },
        { label: "Venue", value: open.venue },
        { label: "Face price from", value: idr(open.lowestFacePrice), mono: true, accent: true },
      ],
      note: "Each ticket is numbered, capped on resale, and admits once with a gate code that refreshes every 30 seconds.",
      action: { label: state.tone === "on" ? "Choose tickets" : "See the event", href: `/events/${open.id}#tickets` },
      secondary: { label: "Full event page", href: `/events/${open.id}` },
    };
  }, [open]);

  const filters = [
    { key: "all" as const, label: "All", count: counts.all },
    { key: "on" as const, label: "On sale", count: counts.on },
    { key: "soon" as const, label: "Opens soon", count: counts.soon },
    { key: "past" as const, label: "Sold out & closed", count: counts.past },
  ];

  return (
    <div className="fan-page ev">
      <header className="fan-head">
        <p className="fan-kicker"><span className="num">{String(counts.all).padStart(2, "0")}</span> Concerts &amp; festivals</p>
        <h1>Events</h1>
        <p className="fan-lead">Pick a show, open it for the schedule and price, then choose your seats. Prices are face value in rupiah.</p>
      </header>

      {error ? <p className="banner">{error}</p> : null}
      {events === null && !error ? <ClientLoading title={false} /> : null}
      {events?.length === 0 ? <p className="fan-empty">No events yet. New drops show up here the moment an organizer publishes.</p> : null}

      {events && events.length > 0 ? (
        <LayoutGroup>
          <div className="ev-tools">
            <Segmented id="ev-filter" label="Filter events" items={filters} value={filter} onChange={(key) => { setFilter(key); setPage(1); }} />
            <Segmented id="ev-view" label="Layout" items={VIEWS} value={view} onChange={setView} tone="volt" />
          </div>

          {filtered.length === 0 ? <p className="fan-empty">Nothing in this filter right now.</p> : null}

          <AnimatePresence mode="wait" initial={false}>
            {view === "grid" ? (
              <m.ul key={`grid-${filter}-${current.page}`} className="ev-grid" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                {current.items.map((event, index) => {
                  const state = phaseText(event.phase, event.soldOut);
                  return (
                    <m.li key={event.id} initial={reduce ? false : { opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: index * 0.06 }}>
                      <button
                        type="button"
                        className="ev-tile"
                        onClick={() => setOpenId(event.id)}
                        data-cursor="View details"
                        data-cursor-sub={`${event.name} · ${state.label}`}
                        aria-label={`${event.name}, ${state.label}. Open details`}
                      >
                        {openId === event.id ? (
                          <span className="ev-frame ghost" />
                        ) : (
                          <m.span layoutId={`ev-poster-${event.id}`} className="ev-frame" transition={spring}>
                            <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage), "poster")} fallback={concertFallback(event.id, "poster")} alt="" />
                            <span className={`ev-dot tone-${state.tone}`} aria-hidden="true" />
                          </m.span>
                        )}
                        <span className="ev-cap">
                          <span className="ev-cap-name">{event.name}</span>
                          <span className="ev-cap-row">
                            <span className="ev-cap-date num">{when(event.start)}</span>
                            <span className="ev-cap-price num">{idr(event.lowestFacePrice)}</span>
                          </span>
                        </span>
                      </button>
                    </m.li>
                  );
                })}
              </m.ul>
            ) : (
              <m.ol key={`list-${filter}-${current.page}`} className="ev-list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                {current.items.map((event, index) => {
                  const state = phaseText(event.phase, event.soldOut);
                  return (
                    <m.li key={event.id} initial={reduce ? false : { opacity: 0, x: -18 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring, delay: index * 0.05 }}>
                      <button type="button" className="ev-row" onClick={() => setOpenId(event.id)} data-cursor="View details" data-cursor-sub={state.label}>
                        <span className="ev-row-n num">{String((current.page - 1) * 4 + index + 1).padStart(2, "0")}</span>
                        <span className="ev-row-thumb">
                          {openId === event.id ? null : (
                            <m.span layoutId={`ev-poster-${event.id}`} className="ev-frame mini" transition={spring}>
                              <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage), "poster")} fallback={concertFallback(event.id, "poster")} alt="" />
                            </m.span>
                          )}
                        </span>
                        <span className="ev-row-name">{event.name}</span>
                        <span className="ev-row-meta">{event.venue}</span>
                        <span className="ev-row-meta num">{when(event.start)}</span>
                        <span className={`pill tone-${state.tone}`}>{state.label}</span>
                        <span className="ev-row-price num">{idr(event.lowestFacePrice)}</span>
                      </button>
                    </m.li>
                  );
                })}
              </m.ol>
            )}
          </AnimatePresence>

          <CatalogPager page={current.page} pages={current.pages} onPage={setPage} />
          <AnimatePresence>{show && open ? <ConcertDrawer key={open.id} show={show} onClose={onClose} layoutId={`ev-poster-${open.id}`} /> : null}</AnimatePresence>
        </LayoutGroup>
      ) : null}
    </div>
  );
}
