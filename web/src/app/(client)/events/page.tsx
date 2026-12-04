"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { EventPoster } from "@/components/event-poster";
import { api } from "@/lib/api-client";
import { eventImageSrc } from "@/lib/event-image";
import { idr, phaseLabel, when } from "@/lib/format";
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
              <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} alt="" />
              <h2>{event.name}</h2>
              <p>{when(event.start)}</p>
              <p>{event.venue}</p>
              <p>From {idr(event.lowestFacePrice)}</p>
              <p>{event.phase === "closed" ? "Sale closed" : event.soldOut ? "Sold out" : phaseLabel(event.phase)}</p>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
