"use client";

import { AnimatePresence } from "motion/react";
import { useCallback, useMemo, useState } from "react";

import { ConcertDrawer, type DrawerShow } from "@/components/landing/concert-drawer";
import { phaseText, rupiah, shortDate, type LandingEvent } from "@/components/landing/shared";
import { PressLink } from "@/components/motion/press";
import HelixRibbonHero, { type HelixProject } from "@/components/ui/helix-ribbon-hero";
import { concertFallback } from "@/lib/event-image";

type Tile = { project: HelixProject; event: LandingEvent };

/** Landing hero: published events ride the ribbon and land in the closing grid. */
export function HelixHero({ events }: { events: LandingEvent[] }) {
  const [open, setOpen] = useState<number | null>(null);

  // The ribbon holds twelve and the grid shows the first six. Live shows come before closed ones.
  const tiles = useMemo<Tile[]>(() => {
    const live = [...events].sort((a, b) => Number(a.phase === "closed") - Number(b.phase === "closed")).slice(0, 12);
    return live.map((event) => {
      const photo = concertFallback(event.id, "card");
      return {
        event,
        project: {
          src: event.hasImage ? `/api/events/${event.id}/image` : photo,
          ribbon: event.hasImage ? `/api/events/${event.id}/image` : photo,
          title: event.name,
          meta: rupiah(event.lowestFacePrice),
        },
      };
    });
  }, [events]);

  const show = useMemo<DrawerShow | null>(() => {
    if (open === null) return null;
    const tile = tiles[open];
    if (!tile) return null;
    const event = tile.event;
    const state = phaseText(event.phase, event.soldOut);
    return {
      image: tile.project.src,
      fallback: tile.project.ribbon,
      title: event.name,
      badge: state,
      facts: [
        { label: "Schedule", value: shortDate(event.start) || "To be announced" },
        { label: "Venue", value: event.venue },
        { label: "Face price from", value: rupiah(event.lowestFacePrice), mono: true, accent: true },
      ],
      note: "Numbered tickets with a live gate QR. Resale stays at or below the organizer's cap.",
      action: { label: state.tone === "on" ? "Buy tickets" : "View event", href: `/events/${event.id}` },
    };
  }, [open, tiles]);

  const onClose = useCallback(() => setOpen(null), []);

  return (
    <div className="lp-helix">
      <HelixRibbonHero
        height="calc(100svh - 4.25rem)"
        stickyTop="4.25rem"
        screens={4}
        greeting="Concert tickets"
        name="for real fans"
        projects={tiles.map((tile) => tile.project)}
        count="( Paid in rupiah )"
        bio="Numbered tickets, a fair resale cap and a gate QR that refreshes every 30 seconds."
        scrollHint="Scroll to drop in"
        footAction={<PressLink className="lp-btn solid lg" href="/events">Browse Concerts</PressLink>}
        background="#ffffff"
        foreground="#090d16"
        accent="#0055ff"
        onSelect={setOpen}
        tileLabel={(project) => `${project.title}. Open details`}
        cursorFor={(project, index) => {
          const event = tiles[index]?.event;
          return { label: "View details", sub: event ? `${project.title} · ${phaseText(event.phase, event.soldOut).label}` : project.title };
        }}
      />
      <AnimatePresence>{show ? <ConcertDrawer key={open} show={show} onClose={onClose} /> : null}</AnimatePresence>
    </div>
  );
}
