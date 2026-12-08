"use client";

import { AnimatePresence } from "motion/react";
import { useCallback, useMemo, useState } from "react";

import { ConcertDrawer, type DrawerShow } from "@/components/landing/concert-drawer";
import { phaseText, rupiah, shortDate, type LandingEvent } from "@/components/landing/shared";
import { PressLink } from "@/components/motion/press";
import HelixRibbonHero, { type HelixProject } from "@/components/ui/helix-ribbon-hero";

const PHOTO = (id: string) => `https://images.unsplash.com/photo-${id}?w=1200&q=70&auto=format&fit=crop`;

/** Stock concert photography (Unsplash) for the ribbon, and for grid tiles when fewer than six events are published. */
const STOCK: { src: string; title: string; mood: string }[] = [
  { src: PHOTO("1470229722913-7c0e2dbbafd3"), title: "Arena nights", mood: "Stadium shows" },
  { src: PHOTO("1459749411175-04bf5292ceea"), title: "Main stage", mood: "Headliners" },
  { src: PHOTO("1501386761578-eac5c94b800a"), title: "Front row", mood: "Club gigs" },
  { src: PHOTO("1493225457124-a3eb161ffa5f"), title: "Encore", mood: "Live bands" },
  { src: PHOTO("1514525253161-7a46d19cd819"), title: "Light show", mood: "Electronic" },
  { src: PHOTO("1506157786151-b8491531f063"), title: "Open air", mood: "Festivals" },
  { src: PHOTO("1540039155733-5bb30b53aa14"), title: "Hands up", mood: "Pop" },
  { src: PHOTO("1524368535928-5b5e00ddc76b"), title: "Night field", mood: "Festivals" },
  { src: PHOTO("1429962714451-bb934ecdc4ec"), title: "Sold-out room", mood: "Rock" },
  { src: PHOTO("1516450360452-9312f5e86fc7"), title: "Spotlight", mood: "Solo acts" },
  { src: PHOTO("1533174072545-7a4b6ad7a6c3"), title: "Golden hour", mood: "Outdoor" },
  { src: PHOTO("1508700115892-45ecd05ae2ad"), title: "Decks", mood: "DJ sets" },
];

type Tile = { project: HelixProject; event?: LandingEvent; mood?: string };

/** Landing hero: the helix ribbon of concert photos; its closing grid opens a detail drawer. */
export function HelixHero({ events }: { events: LandingEvent[] }) {
  const [open, setOpen] = useState<number | null>(null);

  // Up to four published events lead the grid (the home page contract), then stock photos fill the ribbon.
  const tiles = useMemo<Tile[]>(() => {
    const live = events.filter((event) => event.phase !== "closed").slice(0, 4);
    const fromEvents: Tile[] = live.map((event, index) => ({
      event,
      project: {
        src: event.hasImage ? `/api/events/${event.id}/image` : STOCK[index].src,
        title: event.name,
        meta: rupiah(event.lowestFacePrice),
      },
    }));
    const rest: Tile[] = STOCK.slice(fromEvents.length).map((item) => ({ mood: item.mood, project: { src: item.src, title: item.title, meta: item.mood } }));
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
