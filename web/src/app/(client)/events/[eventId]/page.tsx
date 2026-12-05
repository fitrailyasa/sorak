"use client";

import { CalendarDaysIcon, DoorOpenIcon, MapPinIcon, TicketIcon } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { EventPoster } from "@/components/event-poster";
import { SaleBadge } from "@/components/sale-badge";
import { ApiError, api, recoverAuth } from "@/lib/api-client";
import { eventImageSrc } from "@/lib/event-image";
import { inRange } from "@/lib/checks";
import { idr, salePhase, when } from "@/lib/format";
import type { ClassView, ListingView, PublicEvent, ScreenResult } from "@/lib/types";

export default function EventDetailPage() {
  const params = useParams<{ eventId: string }>();
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [limit, setLimit] = useState<{ classId: string; allowed: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancel = false;
    api<PublicEvent>(`/api/events/${params.eventId}`)
      .then((body) => {
        if (!cancel) setEvent(body);
      })
      .catch((caught: unknown) => {
        if (!cancel) setError(caught instanceof Error ? caught.message : "Could not load.");
      });
    return () => {
      cancel = true;
    };
  }, [params.eventId]);

  async function continueToHold(classId: string | null, quantity: number, ticketId?: string) {
    if (busy) return;
    setBusy(true);
    const here = `/events/${params.eventId}`;
    try {
      const screen = await api<ScreenResult>("/api/checkout/screen", {
        method: "POST",
        body: JSON.stringify(ticketId ? { ticketId } : { classId, quantity }),
      });
      if (screen.outcome === "step-up") {
        const query = new URLSearchParams({ eventId: params.eventId, quantity: String(screen.allowedQuantity) });
        if (classId) query.set("classId", classId);
        if (ticketId) query.set("ticketId", ticketId);
        window.location.href = `/step-up?${query.toString()}`;
        return;
      }
      if (screen.outcome === "limit") {
        setLimit({ classId: classId ?? "", allowed: screen.allowedQuantity, message: screen.message });
        setNotice(screen.message);
        return;
      }
      const hold = await api<{ hold: { id: string } }>("/api/checkout/holds", {
        method: "POST",
        body: JSON.stringify(ticketId ? { ticketId } : { classId, quantity: screen.allowedQuantity }),
      });
      window.location.href = `/checkout?hold=${hold.hold.id}`;
    } catch (caught) {
      if (recoverAuth(caught, here)) return;
      if (caught instanceof ApiError && caught.code === "step-up") {
        window.location.href = `/step-up?eventId=${params.eventId}&classId=${classId ?? ""}&quantity=${quantity}`;
        return;
      }
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!event && !error) return <ClientLoading cards={false} />;
  if (!event) return <p className="banner">{error}</p>;

  const remaining = event.classes.reduce((sum, ticketClass) => sum + ticketClass.remaining, 0);
  const phase = salePhase(Date.now(), event.saleOpen, event.saleClose, remaining);

  return (
    <div className="stack">
      <h1>{event.name}</h1>
      <section className="card facts">
        <span className="cover">
          <EventPoster src={eventImageSrc(event.id, event.artwork.startsWith("image/"))} alt="" />
          <SaleBadge phase={phase} />
        </span>
        <dl>
          {event.description ? (
            <div>
              <dt>About</dt>
              <dd>{event.description}</dd>
            </div>
          ) : null}
          <div>
            <dt><MapPinIcon aria-hidden="true" />Venue</dt>
            <dd>{event.venue}</dd>
          </div>
          <div>
            <dt><CalendarDaysIcon aria-hidden="true" />When</dt>
            <dd>{when(event.start)} – {when(event.end)}</dd>
          </div>
          <div>
            <dt><DoorOpenIcon aria-hidden="true" />Doors</dt>
            <dd>{when(event.doorTime)}</dd>
          </div>
          <div>
            <dt><TicketIcon aria-hidden="true" />Sale</dt>
            <dd>{when(event.saleOpen)} – {when(event.saleClose)}</dd>
          </div>
        </dl>
      </section>
      {error ? <p className="banner">{error}</p> : null}
      {notice ? <p className="banner">{notice}</p> : null}
      {event.classes.map((ticketClass) => (
        <ClassCard
          key={ticketClass.id}
          ticketClass={ticketClass}
          quantity={quantities[ticketClass.id] ?? 1}
          onQuantity={(value) => setQuantities((current) => ({ ...current, [ticketClass.id]: value }))}
          limit={limit?.classId === ticketClass.id ? limit : null}
          onBuy={(quantity) => {
            setError("");
            setNotice("");
            void continueToHold(ticketClass.id, quantity);
          }}
          busy={busy}
        />
      ))}
      <h2>Resale</h2>
      {event.listings.length === 0 ? <p>No listings.</p> : null}
      {event.listings.map((listing) => (
        <ListingCard key={listing.ticketId} listing={listing} busy={busy} onBuy={() => void continueToHold(listing.classId, 1, listing.ticketId)} />
      ))}
    </div>
  );
}

function ClassCard({
  ticketClass,
  quantity,
  onQuantity,
  onBuy,
  limit,
  busy,
}: {
  ticketClass: ClassView;
  quantity: number;
  onQuantity: (value: number) => void;
  onBuy: (quantity: number) => void;
  limit: { allowed: number; message: string } | null;
  busy: boolean;
}) {
  const canBuy = ticketClass.phase === "open";
  const amount = limit && limit.allowed > 0 ? limit.allowed : quantity;
  const atCap = ticketClass.ownedByViewer !== null && ticketClass.ownedByViewer >= ticketClass.perPersonLimit;
  return (
    <section className="card">
      <div className="ticket-head">
        <h2>{ticketClass.name}</h2>
        <SaleBadge phase={ticketClass.phase} />
      </div>
      <p className="face"><span>Face price</span><strong>{idr(ticketClass.facePrice)}</strong></p>
      <p>Left {ticketClass.remaining}</p>
      <p>Limit {ticketClass.perPersonLimit} tickets per person</p>
      <p>
        {ticketClass.resaleAllowed && ticketClass.maxResalePrice !== null
          ? `Resale maximum ${ticketClass.capPercent}% (${idr(ticketClass.maxResalePrice)})`
          : "Resale is off"}
      </p>
      {ticketClass.ownedByViewer !== null ? (
        <p>
          You hold {ticketClass.ownedByViewer} of the limit {ticketClass.perPersonLimit}.
        </p>
      ) : null}
      {limit ? <p>{limit.message}</p> : null}
      {canBuy && !atCap && !(limit && limit.allowed === 0) ? (
        <div className="row">
          <label>
            Quantity
            <input type="number" min={1} max={Math.min(ticketClass.remaining, 20)} value={quantity} onChange={(event) => onQuantity(Number(event.target.value))} />
          </label>
          <button type="button" onClick={() => onBuy(amount)} disabled={busy || !inRange(amount, 1, Math.min(ticketClass.remaining, 20))}>
            {limit && limit.allowed > 0 ? `Continue with ${limit.allowed}` : "Buy"}
          </button>
        </div>
      ) : null}
      {canBuy && atCap ? <p>This identity is already at the ticket limit.</p> : null}
    </section>
  );
}

function ListingCard({ listing, onBuy, busy }: { listing: ListingView; onBuy: () => void; busy: boolean }) {
  return (
    <section className="card">
      <div className="ticket-head">
        <h2>{listing.className}</h2>
        {listing.mine ? <span className="badge soon">Your listing</span> : null}
      </div>
      <p className="face"><span>{listing.ticketNumber}</span><strong>{idr(listing.price)}</strong></p>
      <p>{listing.sellerName}</p>
      {listing.mine ? <p>This is your listing.</p> : <button type="button" onClick={onBuy} disabled={busy}>Buy</button>}
    </section>
  );
}
