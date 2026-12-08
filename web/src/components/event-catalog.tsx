import Link from "next/link";
import { CalendarDaysIcon, MapPinIcon } from "lucide-react";

import { EventPoster } from "@/components/event-poster";
import { SaleBadge } from "@/components/sale-badge";
import { concertFallback, eventImageSrc } from "@/lib/event-image";
import { when } from "@/lib/format";
import type { SalePhase } from "@/lib/types";

export type CatalogEvent = {
  id: string;
  name: string;
  venue: string;
  start: string;
  phase: SalePhase;
  soldOut?: boolean;
  hasImage?: boolean;
};

export function EventCatalog<T extends CatalogEvent>({
  events,
  hrefFor,
  foot,
}: {
  events: T[];
  hrefFor: (event: T) => string;
  foot: (event: T) => { label: string; value: string };
}) {
  return (
    <div className="catalog">
      {events.map((event) => {
        const line = foot(event);
        return (
          <Link key={event.id} href={hrefFor(event)} className="card">
            <span className="cover">
              <EventPoster src={eventImageSrc(event.id, Boolean(event.hasImage))} fallback={concertFallback(event.id)} alt="" />
              <SaleBadge phase={event.phase} soldOut={event.soldOut} />
            </span>
            <span className="ticket-copy">
              <h2>{event.name}</h2>
              <span className="meta num"><CalendarDaysIcon aria-hidden="true" />{when(event.start)}</span>
              <span className="meta"><MapPinIcon aria-hidden="true" />{event.venue}</span>
            </span>
            <span className="price"><small>{line.label}</small><strong>{line.value}</strong></span>
          </Link>
        );
      })}
    </div>
  );
}
