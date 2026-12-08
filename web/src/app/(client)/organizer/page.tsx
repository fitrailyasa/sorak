"use client";

import { CalendarDaysIcon, MapPinIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { EventPoster } from "@/components/event-poster";
import { Segmented } from "@/components/motion/segmented";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { concertFallback, eventImageSrc } from "@/lib/event-image";
import { when } from "@/lib/format";

type Row = { id: string; name: string; status: "draft" | "published"; start: string; venue: string; hasImage?: boolean };
type Filter = "all" | "draft" | "published";

export default function OrganizerHomePage() {
  const reduce = useReducedMotion();
  const [events, setEvents] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    api<{ events: Row[] }>("/api/organizer/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => {
        if (recoverAuth(caught, "/organizer") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setEvents([]);
      });
  }, []);

  const counts = useMemo(() => {
    const list = events ?? [];
    return { all: list.length, draft: list.filter((item) => item.status === "draft").length, published: list.filter((item) => item.status === "published").length };
  }, [events]);
  const shown = (events ?? []).filter((item) => filter === "all" || item.status === filter);

  return (
    <div className="fan-page org">
      <header className="org-head">
        <div className="fan-head">
          <p className="fan-kicker"><span className="num">{String(counts.all).padStart(2, "0")}</span> Organizer studio</p>
          <h1>Organizer</h1>
          <p className="fan-lead">Draft a show, set the face price, the limit per fan and the resale cap, then publish a fixed set of numbered tickets.</p>
        </div>
        <Link className="stamp org-create" href="/organizer/events/new"><PlusIcon aria-hidden="true" />Create event</Link>
      </header>

      {error ? <p className="banner">{error}</p> : null}
      {events === null ? <ClientLoading title={false} cards={3} /> : null}
      {events?.length === 0 && !error ? (
        <div className="fan-empty org-empty">
          <p className="fan-h2">No events yet.</p>
          <p>Your first draft stays private until you publish it.</p>
          <Link className="stamp" href="/organizer/events/new">Create event</Link>
        </div>
      ) : null}

      {events && events.length > 0 ? (
        <>
          <Segmented
            id="org-filter"
            label="Filter events"
            value={filter}
            onChange={setFilter}
            items={[
              { key: "all", label: "All", count: counts.all },
              { key: "published", label: "Published", count: counts.published },
              { key: "draft", label: "Drafts", count: counts.draft },
            ]}
          />
          <ul className="org-grid">
            {shown.map((event, index) => (
              <m.li key={event.id} initial={reduce ? false : { opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: index * 0.05 }}>
                <Link
                  href={event.status === "draft" ? `/organizer/events/${event.id}/edit` : `/organizer/events/${event.id}`}
                  className="org-card"
                  data-cursor={event.status === "draft" ? "Edit draft" : "Open overview"}
                  data-cursor-sub={event.name}
                >
                  <span className="org-cover">
                    <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} fallback={concertFallback(event.id)} alt="" />
                    <span className={`pill tone-${event.status === "draft" ? "soon" : "on"}`}>{event.status === "draft" ? "Draft" : "Published"}</span>
                  </span>
                  <span className="org-card-body">
                    <h2>{event.name}</h2>
                    <span className="org-meta"><CalendarDaysIcon aria-hidden="true" /><span className="num">{when(event.start)}</span></span>
                    <span className="org-meta"><MapPinIcon aria-hidden="true" />{event.venue}</span>
                  </span>
                </Link>
              </m.li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
