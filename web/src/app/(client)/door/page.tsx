"use client";

import { useEffect, useState } from "react";

import { CatalogPager, pageOf } from "@/components/catalog-pager";
import { ClientLoading } from "@/components/client-loading";
import { EventCatalog, type CatalogEvent } from "@/components/event-catalog";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { when } from "@/lib/format";

type DoorEvent = CatalogEvent & { doorTime: string };

export default function DoorHomePage() {
  const [events, setEvents] = useState<DoorEvent[] | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ events: DoorEvent[] }>("/api/door/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => {
        if (recoverAuth(caught, "/door") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setEvents([]);
      });
  }, []);

  return (
    <div className="fan-page door">
      <header className="fan-head">
        <p className="fan-kicker"><span className="num">{String(events?.length ?? 0).padStart(2, "0")}</span> Gate crew</p>
        <h1>Door</h1>
        <p className="fan-lead">Pick one event. The scanner reads the ticket QR, which changes every 30 seconds and admits once.</p>
      </header>
      {error ? <p className="banner">{error}</p> : null}
      {events === null ? <ClientLoading title={false} /> : null}
      {events?.length === 0 && !error ? <p>No events yet.</p> : null}
      {events && events.length > 0 ? (
        <>
          <EventCatalog
            events={pageOf(events, page).items}
            hrefFor={(event) => `/door/${event.id}`}
            foot={(event) => ({ label: "Doors", value: when(event.doorTime) })}
          />
          <CatalogPager page={pageOf(events, page).page} pages={pageOf(events, page).pages} onPage={setPage} />
        </>
      ) : null}
    </div>
  );
}
