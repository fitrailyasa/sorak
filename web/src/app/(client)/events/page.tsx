"use client";

import Link from "next/link";
import { CalendarDaysIcon, MapPinIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { EventPoster } from "@/components/event-poster";
import { SaleBadge } from "@/components/sale-badge";
import { api } from "@/lib/api-client";
import { eventImageSrc } from "@/lib/event-image";
import { idr, when } from "@/lib/format";
import type { EventCard } from "@/lib/types";

export default function EventsPage() {
  const [events, setEvents] = useState<EventCard[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ events: EventCard[] }>("/api/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Could not load."));
  }, []);

  return (
    <div className="stack">
      <h1>Events</h1>
      {error ? <p className="banner">{error}</p> : null}
      {events === null ? <p>Loading…</p> : null}
      {events?.length === 0 ? <p>No events yet.</p> : null}
      {events && events.length > 0 ? (
        <div className="catalog">
          {events.map((event) => (
            <Link key={event.id} href={`/events/${event.id}`} className="card">
              <span className="cover">
                <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} alt="" />
                <SaleBadge phase={event.phase} soldOut={event.soldOut} />
              </span>
              <span className="ticket-copy">
                <h2>{event.name}</h2>
                <span className="meta"><CalendarDaysIcon aria-hidden="true" />{when(event.start)}</span>
                <span className="meta"><MapPinIcon aria-hidden="true" />{event.venue}</span>
              </span>
              <span className="price"><small>From</small><strong>{idr(event.lowestFacePrice)}</strong></span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
