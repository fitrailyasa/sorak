"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { when } from "@/lib/format";

type Row = { id: string; name: string; venue: string; doorTime: string; end: string };

export default function DoorHomePage() {
  const [events, setEvents] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ events: Row[] }>("/api/door/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => {
        if (recoverAuth(caught, "/door") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setEvents([]);
      });
  }, []);

  return (
    <div className="stack">
      <h1>Door</h1>
      <p>Pick one event. The scanner can read the ticket QR or take the backup code.</p>
      {error ? <p className="banner">{error}</p> : null}
      {events === null ? <p>Loading…</p> : null}
      {events?.map((event) => (
        <Link key={event.id} href={`/door/${event.id}`} className="card">
          <h2>{event.name}</h2>
          <p>{event.venue}</p>
          <p>Doors {when(event.doorTime)}</p>
        </Link>
      ))}
    </div>
  );
}
