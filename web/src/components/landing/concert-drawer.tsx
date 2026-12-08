"use client";

import { m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { EventPoster } from "@/components/event-poster";
import { PressLink, tap } from "@/components/motion/press";

export type DrawerFact = { label: string; value: string; mono?: boolean; accent?: boolean };

export type DrawerShow = {
  image: string;
  /** Concert photo used if `image` fails to load. */
  fallback?: string;
  title: string;
  badge?: { label: string; tone: "on" | "soon" | "out" | "closed" };
  facts: DrawerFact[];
  note?: string;
  action: { label: string; href: string };
  /** Optional quieter link, for example the full event page. */
  secondary?: { label: string; href: string };
};

/** Side drawer (bottom sheet on phones) for a concert. Portaled into .site so the skin still applies. */
export function ConcertDrawer({ show, onClose, layoutId }: { show: DrawerShow; onClose: () => void; layoutId?: string }) {
  const reduce = useReducedMotion();
  const close = useRef<HTMLButtonElement>(null);
  const [host, setHost] = useState<Element | null>(null);

  useEffect(() => {
    setHost(document.querySelector(".site") ?? document.body);
    const back = document.activeElement as HTMLElement | null;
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
      back?.focus?.({ preventScroll: true });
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
        initial={reduce ? { opacity: 0 } : { x: "14%", opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={reduce ? { opacity: 0 } : { x: "14%", opacity: 0 }}
        transition={{ type: "spring", bounce: 0.1, visualDuration: 0.45 }}
      >
        <m.button ref={close} type="button" className="lp-drawer-close" onClick={onClose} aria-label="Close" {...tap}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </m.button>
        <m.div layoutId={layoutId} className="lp-drawer-poster" initial={layoutId ? false : { opacity: 0, scale: 1.06 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
          <EventPoster src={show.image} alt="" fallback={show.fallback} />
        </m.div>
        <m.div className="lp-drawer-body" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12, duration: 0.4 }}>
          {show.badge ? <span className={`lp-badge tone-${show.badge.tone}`}>{show.badge.label}</span> : null}
          <h3 id="lp-drawer-title" className="lp-drawer-title">{show.title}</h3>
          {show.facts.length > 0 ? (
            <dl className="lp-drawer-facts">
              {show.facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd className={`${fact.mono ? "num" : ""}${fact.accent ? " lp-drawer-price" : ""}`}>{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {show.note ? <p className="lp-drawer-note">{show.note}</p> : null}
          <div className="lp-drawer-cta">
            <PressLink className="lp-btn solid lg" href={show.action.href}>{show.action.label}</PressLink>
            {show.secondary ? <PressLink className="lp-btn ghost lg" href={show.secondary.href}>{show.secondary.label}</PressLink> : null}
          </div>
        </m.div>
      </m.aside>
    </div>,
    host,
  );
}
