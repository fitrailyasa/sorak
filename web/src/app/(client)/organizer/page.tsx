"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { EventPoster } from "@/components/event-poster";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { eventImageSrc } from "@/lib/event-image";
import { when } from "@/lib/format";

type Row = { id: string; name: string; status: "draft" | "published"; start: string; venue: string; hasImage?: boolean };

export default function OrganizerHomePage() {
  const [events, setEvents] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ events: Row[] }>("/api/organizer/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => {
        if (recoverAuth(caught, "/organizer") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setEvents([]);
      });
  }, []);

  return (
    <div className="stack">
      <h1>Organizer</h1>
      <p>
        <Link href="/organizer/events/new">Create event</Link>
      </p>
      {error ? <p className="banner">{error}</p> : null}
      {events === null ? <ClientLoading title={false} cards={false} /> : null}
      {events?.length === 0 && !error ? <p>No events yet.</p> : null}
      {events?.map((event) => (
        <Link key={event.id} href={event.status === "draft" ? `/organizer/events/${event.id}/edit` : `/organizer/events/${event.id}`} className="card">
          <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} alt="" />
          <h2>{event.name}</h2>
          <p>{event.status === "draft" ? "Draft" : "Published"}</p>
          <p>{when(event.start)}</p>
          <p>{event.venue}</p>
        </Link>
      ))}
    </div>
  );
}
