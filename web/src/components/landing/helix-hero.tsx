"use client";

import { AnimatePresence } from "motion/react";
import { useCallback, useMemo, useState } from "react";

import { ConcertDrawer, type DrawerShow } from "@/components/landing/concert-drawer";
import { phaseText, rupiah, shortDate, type LandingEvent } from "@/components/landing/shared";
import { PressLink } from "@/components/motion/press";
import HelixRibbonHero, { type HelixProject } from "@/components/ui/helix-ribbon-hero";
import { CONCERT_PHOTOS, concertPhoto, photoIndex } from "@/lib/event-image";

/** Captions for the concert photos in lib/event-image (same order). Used when fewer than twelve events are published. */
const LABELS: { title: string; mood: string }[] = [
  { title: "Neon night", mood: "Pop" },
  { title: "Blue hour set", mood: "Live bands" },
  { title: "Open-air stage", mood: "Festivals" },
  { title: "Guitar in blue", mood: "Rock" },
  { title: "Laser crowd", mood: "Electronic" },
  { title: "Full house", mood: "Arena shows" },
  { title: "Confetti drop", mood: "Pop" },
  { title: "Hands up", mood: "Club gigs" },
  { title: "Main stage", mood: "Festivals" },
  { title: "Amber beams", mood: "Headliners" },
  { title: "Spotlight", mood: "Solo acts" },
  { title: "Final chorus", mood: "Encores" },
  { title: "Smoke & light", mood: "Live vocals" },
  { title: "From above", mood: "Stadium shows" },
];

type Tile = { project: HelixProject; event?: LandingEvent; mood?: string };

/** Landing hero: the helix ribbon of concert photos; its closing grid opens a detail drawer. */
export function HelixHero({ events }: { events: LandingEvent[] }) {
  const [open, setOpen] = useState<number | null>(null);

  // Up to four published events lead the grid (the home page contract), then stock photos fill the ribbon.
  const tiles = useMemo<Tile[]>(() => {
    const live = events.filter((event) => event.phase !== "closed").slice(0, 4);
    const used = new Set<number>();
    const fromEvents: Tile[] = live.map((event) => {
      let index = photoIndex(event.id);
      while (used.has(index)) index = (index + 1) % CONCERT_PHOTOS.length;
      used.add(index);
      const photo = concertPhoto(index, "card");
      return {
        event,
        project: {
          src: event.hasImage ? `/api/events/${event.id}/image` : photo,
          ribbon: photo,
          title: event.name,
          meta: rupiah(event.lowestFacePrice),
        },
      };
    });
    const rest: Tile[] = CONCERT_PHOTOS.map((_, index) => index)
      .filter((index) => !used.has(index))
      .map((index) => ({ mood: LABELS[index].mood, project: { src: concertPhoto(index, "card"), title: LABELS[index].title, meta: LABELS[index].mood } }));
    return [...fromEvents, ...rest].slice(0, 12);
  }, [events]);

  const show = useMemo<DrawerShow | null>(() => {
    if (open === null) return null;
    const tile = tiles[open];
    if (!tile) return null;
    if (tile.event) {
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
    }
    return {
      image: tile.project.src,
      title: tile.project.title,
      badge: { label: tile.mood ?? "Concerts", tone: "closed" },
      facts: [],
      note: "Shows like this land on sorak the moment an organizer publishes them. Every ticket is numbered, capped on resale and paid in rupiah.",
      action: { label: "Browse Concerts", href: "/events" },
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
