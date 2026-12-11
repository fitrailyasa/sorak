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
import { idr, when } from "@/lib/format";

type Row = { id: string; name: string; status: "draft" | "published"; start: string; venue: string; hasImage?: boolean };
type Filter = "all" | "draft" | "published";
type Dash = {
  events: { draft: number; published: number };
  tickets: { issued: number; held: number; owned: number; listed: number; redeemed: number };
  risk: { allowed: number; steppedUp: number; limited: number; sentence: string };
  revenue: { sandbox: number; production: number; activeMode: string };
  nextDoor: { id: string; name: string; doorTime: string } | null;
};

function Stage({ label, hint, value, href, onClick }: { label: string; hint: string; value: number; href?: string; onClick?: () => void }) {
  const body = (
    <>
      <span>{label}</span>
      <b><span className="num">{value.toLocaleString("en-US")}</span></b>
      <em>{hint}</em>
    </>
  );
  if (href) return <Link className="org-stat" href={href}>{body}</Link>;
  if (onClick) return <button type="button" className="org-stat" onClick={onClick}>{body}</button>;
  return <div className="org-stat">{body}</div>;
}

export default function OrganizerHomePage() {
  const reduce = useReducedMotion();
  const [events, setEvents] = useState<Row[] | null>(null);
  const [dash, setDash] = useState<Dash | null>(null);
  const [error, setError] = useState("");
  const [dashError, setDashError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    api<{ events: Row[] }>("/api/organizer/events")
      .then((body) => setEvents(body.events))
      .catch((caught) => {
        if (recoverAuth(caught, "/organizer") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setEvents([]);
      });
    api<Dash>("/api/organizer/dashboard")
      .then(setDash)
      .catch((caught) => {
        if (recoverAuth(caught, "/organizer") || denyRole(caught)) return;
        setDashError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, []);

  const counts = useMemo(() => {
    const list = events ?? [];
    return { all: list.length, draft: list.filter((item) => item.status === "draft").length, published: list.filter((item) => item.status === "published").length };
  }, [events]);
  const shown = (events ?? []).filter((item) => filter === "all" || item.status === filter);
  const published = (events ?? []).filter((item) => item.status === "published");
  const focusId = published.length === 1 ? published[0].id : dash?.nextDoor?.id;
  const overviewHref = focusId ? `/organizer/events/${focusId}` : undefined;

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
      {dashError ? <p className="banner">{dashError}</p> : null}
      {events && events.length > 0 && dash ? (
        <section className="org-section">
          <h2 className="fan-h2">Sale path</h2>
          <div className="org-path">
            <Stage label="Drafts" hint="Nothing issued" value={dash.events.draft} onClick={() => setFilter("draft")} />
            <Stage label="Published" hint="Allotment can exist" value={dash.events.published} onClick={() => setFilter("published")} />
            <Stage label="Available" hint="Still at face price" value={dash.tickets.issued} onClick={() => setFilter("published")} />
            <Stage label="In checkout" hint="Held for 10 minutes" value={dash.tickets.held} onClick={() => setFilter("published")} />
            <Stage label="Sold" hint="Paid, not listed" value={dash.tickets.owned} href={overviewHref} onClick={overviewHref ? undefined : () => setFilter("published")} />
            <Stage label="On resale" hint="At or below the cap" value={dash.tickets.listed} href={overviewHref} onClick={overviewHref ? undefined : () => setFilter("published")} />
            <Stage label="Admitted" hint="Scanned at the door" value={dash.tickets.redeemed} href={overviewHref} onClick={overviewHref ? undefined : () => setFilter("published")} />
          </div>
          <div className="org-money">
            <div className="org-stat">
              <span>Collected</span>
              <b><span className="num">{idr(dash.revenue.activeMode === "production" ? dash.revenue.production : dash.revenue.sandbox)}</span></b>
              <em>{dash.revenue.activeMode === "production" ? "Production" : "Sandbox"}, ticket prices. The platform fee is separate.</em>
            </div>
          </div>
          {dash.nextDoor ? (
            <p className="org-next">Next door: <Link href={`/organizer/events/${dash.nextDoor.id}`}>{dash.nextDoor.name}</Link> <span className="num">{when(dash.nextDoor.doorTime)}</span></p>
          ) : null}
          <section className="org-risk">
            <p className="org-sentence">{dash.risk.sentence}</p>
            <p>Allowed {dash.risk.allowed.toLocaleString("en-US")}, short checks {dash.risk.steppedUp.toLocaleString("en-US")}, limited {dash.risk.limited.toLocaleString("en-US")}.</p>
            <p className="fan-muted">Counts only. No phone numbers, no biometrics, and no list of people.</p>
          </section>
        </section>
      ) : null}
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
