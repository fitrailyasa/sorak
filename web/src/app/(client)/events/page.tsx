"use client";

import { useEffect, useState } from "react";

import { CatalogPager, pageOf } from "@/components/catalog-pager";
import { ClientLoading } from "@/components/client-loading";
import { EventCatalog } from "@/components/event-catalog";
import { api } from "@/lib/api-client";
import { idr } from "@/lib/format";
import type { EventCard } from "@/lib/types";

export default function EventsPage() {
  const [events, setEvents] = useState<EventCard[] | null>(null);
  const [page, setPage] = useState(1);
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
      {events === null ? <ClientLoading title={false} /> : null}
      {events?.length === 0 ? <p>No events yet.</p> : null}
      {events && events.length > 0 ? (
        <>
          <EventCatalog
            events={pageOf(events, page).items}
            hrefFor={(event) => `/events/${event.id}`}
            foot={(event) => ({ label: "From", value: idr(event.lowestFacePrice) })}
          />
          <CatalogPager page={pageOf(events, page).page} pages={pageOf(events, page).pages} onPage={setPage} />
        </>
      ) : null}
    </div>
  );
}
