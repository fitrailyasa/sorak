"use client";

import { AnimatePresence, LayoutGroup, m, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { EventPoster } from "@/components/event-poster";
import { phaseText, rupiah, shortDate, type LandingEvent } from "@/components/landing/shared";
import { Tight } from "@/components/landing/tight";
import { PressLink, tap } from "@/components/motion/press";
import { Tilt } from "@/components/motion/tilt";
import { eventImageSrc } from "@/lib/event-image";

const VIEWS = [
  { key: "grid", label: "Grid" },
  { key: "list", label: "List" },
] as const;

const FILTERS = [
  { key: "all", label: "All" },
  { key: "on", label: "On sale" },
  { key: "soon", label: "Opens soon" },
] as const;

type View = (typeof VIEWS)[number]["key"];
type Filter = (typeof FILTERS)[number]["key"];

const spring = { type: "spring" as const, bounce: 0.15, visualDuration: 0.4 };

/** A cursor bubble that trails the pointer inside its parent. */
function useFollower() {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 380, damping: 32, mass: 0.5 });
  const sy = useSpring(y, { stiffness: 380, damping: 32, mass: 0.5 });
  const [on, setOn] = useState(false);
  const bind = {
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType === "touch") return;
      const box = event.currentTarget.getBoundingClientRect();
      x.set(event.clientX - box.left);
      y.set(event.clientY - box.top);
      setOn(true);
    },
    onPointerLeave: () => setOn(false),
  };
  return { sx, sy, on, bind };
}

function Segmented<T extends string>({ items, value, onChange, id, label }: { items: readonly { key: T; label: string }[]; value: T; onChange: (key: T) => void; id: string; label: string }) {
  return (
    <div className="lp-seg" role="group" aria-label={label}>
      {items.map((item) => (
        <m.button key={item.key} type="button" className="lp-seg-btn" aria-pressed={value === item.key} onClick={() => onChange(item.key)} {...tap}>
          {value === item.key ? <m.span layoutId={id} className="lp-seg-pill" transition={spring} /> : null}
          <span>{item.label}</span>
        </m.button>
      ))}
    </div>
  );
}

function Drawer({ event, onClose }: { event: LandingEvent; onClose: () => void }) {
  const reduce = useReducedMotion();
  const close = useRef<HTMLButtonElement>(null);
  const state = phaseText(event.phase, event.soldOut);
  const [host, setHost] = useState<Element | null>(null);

  useEffect(() => {
    setHost(document.querySelector(".site") ?? document.body);
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    const onKey = (key: KeyboardEvent) => {
      if (key.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      html.style.overflow = before;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    if (host) close.current?.focus({ preventScroll: true });
  }, [host]);

  if (!host) return null;
  return createPortal(
    <div className="lp-drawer-root">
      <m.div className="lp-drawer-back" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} />
      <m.aside
        className="lp-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lp-drawer-title"
        initial={reduce ? { opacity: 0 } : { x: "12%", opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={reduce ? { opacity: 0 } : { x: "12%", opacity: 0 }}
        transition={{ type: "spring", bounce: 0.1, visualDuration: 0.45 }}
      >
        <m.button ref={close} type="button" className="lp-drawer-close" onClick={onClose} aria-label="Close" {...tap}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </m.button>
        <m.div layoutId={`poster-${event.id}`} className="lp-drawer-poster" transition={spring}>
          <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} alt="" />
        </m.div>
        <m.div className="lp-drawer-body" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15, duration: 0.4 }}>
          <span className={`lp-badge tone-${state.tone}`}>{state.label}</span>
          <h3 id="lp-drawer-title" className="lp-drawer-title">{event.name}</h3>
          <dl className="lp-drawer-facts">
            <div><dt>Schedule</dt><dd>{shortDate(event.start) || "To be announced"}</dd></div>
            <div><dt>Venue</dt><dd>{event.venue}</dd></div>
            <div><dt>Face price from</dt><dd className="num lp-drawer-price">{rupiah(event.lowestFacePrice)}</dd></div>
          </dl>
          <p className="lp-drawer-note">Numbered tickets with a live gate QR. Resale stays at or below the organizer&apos;s cap.</p>
          <div className="lp-drawer-cta">
            <PressLink className="lp-btn solid lg" href={`/events/${event.id}`}>
              {state.tone === "on" ? "Buy tickets" : "View event"}
            </PressLink>
          </div>
        </m.div>
      </m.aside>
    </div>,
    host,
  );
}

/** Concert gallery in the K95 works style: clean posters in a grid, or a typographic list. Either opens a detail drawer. */
export function ConcertGallery({ events }: { events: LandingEvent[] }) {
  const reduce = useReducedMotion();
  const [view, setView] = useState<View>("grid");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const follow = useFollower();
  const shown = useMemo(
    () => events.filter((event) => filter === "all" || phaseText(event.phase, event.soldOut).tone === filter).slice(0, 4),
    [events, filter],
  );
  const open = events.find((event) => event.id === openId) ?? null;
  const hover = shown.find((event) => event.id === hoverId) ?? null;
  const onClose = useCallback(() => setOpenId(null), []);

  return (
    <section className="lp-sec" id="concerts" aria-labelledby="concerts-title">
      <div className="lp-wrap">
        <div className="lp-gal-head">
          <div>
            <p className="lp-kicker"><span className="num">01</span> Concerts</p>
            <h2 id="concerts-title" className="lp-h2"><Tight text="On stage soon." /></h2>
          </div>
          {events.length > 0 ? (
            <div className="lp-gal-tools">
              <Segmented id="gal-filter" label="Filter concerts" items={FILTERS} value={filter} onChange={setFilter} />
              <Segmented id="gal-view" label="Layout" items={VIEWS} value={view} onChange={setView} />
            </div>
          ) : null}
        </div>

        {events.length === 0 ? (
          <p className="lp-empty">No concerts are on sale yet. New drops show up here the moment an organizer publishes.</p>
        ) : (
          <LayoutGroup>
            <div className="lp-gal" data-view={view} {...follow.bind}>
              <AnimatePresence mode="popLayout" initial={false}>
                {view === "grid" ? (
                  <m.ul key="grid" className="lp-gal-grid" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <AnimatePresence mode="popLayout" initial={false}>
                      {shown.map((event, index) => (
                        <m.li key={event.id} layout initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.94 }} transition={{ ...spring, delay: reduce ? 0 : index * 0.05 }}>
                          <Tilt max={7} className="lp-gal-tile">
                            <button type="button" className="lp-gal-hit" onClick={() => setOpenId(event.id)} aria-label={`${event.name}, ${event.venue}. Open details`}>
                              {openId === event.id ? <span className="lp-gal-frame ghost" /> : (
                                <m.span layoutId={`poster-${event.id}`} className="lp-gal-frame" transition={spring}>
                                  <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} alt="" />
                                </m.span>
                              )}
                            </button>
                          </Tilt>
                        </m.li>
                      ))}
                    </AnimatePresence>
                  </m.ul>
                ) : (
                  <m.ol key="list" className="lp-gal-list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    {shown.map((event, index) => {
                      const state = phaseText(event.phase, event.soldOut);
                      return (
                        <m.li key={event.id} layout initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ ...spring, delay: reduce ? 0 : index * 0.05 }}>
                          <button type="button" className="lp-gal-row" onClick={() => setOpenId(event.id)} onPointerEnter={() => setHoverId(event.id)} onPointerLeave={() => setHoverId(null)} onFocus={() => setHoverId(event.id)} onBlur={() => setHoverId(null)}>
                            <span className="lp-gal-n num">{String(index + 1).padStart(2, "0")}</span>
                            <span className="lp-gal-name">{event.name}</span>
                            <span className="lp-gal-meta">{event.venue}</span>
                            <span className="lp-gal-meta num">{shortDate(event.start)}</span>
                            <span className={`lp-badge tone-${state.tone}`}>{state.label}</span>
                            <span className="lp-gal-price num">{rupiah(event.lowestFacePrice)}</span>
                            <svg viewBox="0 0 16 16" aria-hidden="true" className="lp-gal-arrow"><path d="M3 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          </button>
                        </m.li>
                      );
                    })}
                  </m.ol>
                )}
              </AnimatePresence>
              {shown.length === 0 ? <p className="lp-empty">Nothing in this filter right now.</p> : null}

              <m.span className="lp-gal-cursor" aria-hidden="true" style={{ x: follow.sx, y: follow.sy }} animate={{ scale: follow.on && view === "grid" && !open ? 1 : 0 }} transition={{ type: "spring", stiffness: 400, damping: 28 }}>
                View
              </m.span>
              <AnimatePresence>
                {view === "list" && hover && !open ? (
                  <m.span key={hover.id} className="lp-gal-peek" aria-hidden="true" style={{ x: follow.sx, y: follow.sy }} initial={{ opacity: 0, scale: 0.8, rotate: -4 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.8 }} transition={{ type: "spring", stiffness: 380, damping: 26 }}>
                    <EventPoster src={eventImageSrc(hover.id, Boolean(hover.hasImage))} alt="" />
                  </m.span>
                ) : null}
              </AnimatePresence>
            </div>
            <AnimatePresence>{open ? <Drawer key={open.id} event={open} onClose={onClose} /> : null}</AnimatePresence>
          </LayoutGroup>
          
        )}
        <div className="lp-gal-more">
          <PressLink className="lp-btn ghost" href="/events">All concerts</PressLink>
        </div>
      </div>
    </section>
  );
}
