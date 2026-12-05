import Link from "next/link";

import { EventCatalog } from "@/components/event-catalog";
import { idr } from "@/lib/format";
import { loadPublic } from "@/lib/site";
import type { EventCard } from "@/lib/types";

async function loadEvents(): Promise<EventCard[]> {
  const api = process.env.API_URL || "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${api}/api/events`, { cache: "no-store" });
    if (!response.ok) return [];
    const body = (await response.json()) as { events?: EventCard[] };
    return Array.isArray(body.events) ? body.events : [];
  } catch {
    return [];
  }
}

export default async function HomePage() {
  const [site, events] = await Promise.all([loadPublic(), loadEvents()]);
  const preview = events.slice(0, 4);
  return (
    <div className="landing">
      <section className="hero">
        <p className="kicker">{site.title}</p>
        <h1>{site.description}</h1>
        <p>Numbered tickets, a limit on how many one person can buy, and a cap on the resale price. Payment is in rupiah.</p>
        <Link className="stamp" href="/events">See events</Link>
      </section>
      <section className="points">
        <article>
          <h2>Numbered</h2>
          <p>Each ticket has its own number. The door reads the QR.</p>
        </article>
        <article>
          <h2>A limit</h2>
          <p>A class decides how many tickets one person can hold.</p>
        </article>
        <article>
          <h2>A price cap</h2>
          <p>A listing stays at or below the cap. The price is in rupiah.</p>
        </article>
      </section>
      {preview.length > 0 ? (
        <section className="stack">
          <h2>Coming up</h2>
          <EventCatalog
            events={preview}
            hrefFor={(event) => `/events/${event.id}`}
            foot={(event) => ({ label: "From", value: idr(event.lowestFacePrice) })}
          />
          {events.length > preview.length ? <Link className="stamp" href="/events">All events</Link> : null}
        </section>
      ) : null}
    </div>
  );
}
