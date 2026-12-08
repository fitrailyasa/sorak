"use client";

import { CalendarDaysIcon, DoorOpenIcon, MapPinIcon, MinusIcon, PlusIcon, ShieldCheckIcon, TicketIcon, TimerIcon } from "lucide-react";
import { AnimatePresence, LayoutGroup, m, useReducedMotion } from "motion/react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { EventPoster } from "@/components/event-poster";
import { RollingNumber } from "@/components/motion/rolling-number";
import { tap } from "@/components/motion/press";
import { SaleBadge } from "@/components/sale-badge";
import { ApiError, api, recoverAuth } from "@/lib/api-client";
import { concertFallback, eventImageSrc } from "@/lib/event-image";
import { inRange } from "@/lib/checks";
import { idr, salePhase, when } from "@/lib/format";
import type { ClassView, ListingView, PublicEvent, ScreenResult } from "@/lib/types";

const ease = [0.22, 1, 0.36, 1] as const;

export default function EventDetailPage() {
  const reduce = useReducedMotion();
  const params = useParams<{ eventId: string }>();
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string>("");
  const [limit, setLimit] = useState<{ classId: string; allowed: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancel = false;
    api<PublicEvent>(`/api/events/${params.eventId}`)
      .then((body) => {
        if (cancel) return;
        setEvent(body);
        const first = body.classes.find((item) => item.phase === "open") ?? body.classes[0];
        setSelected((current) => current || first?.id || "");
      })
      .catch((caught: unknown) => {
        if (!cancel) setError(caught instanceof Error ? caught.message : "Could not load.");
      });
    return () => {
      cancel = true;
    };
  }, [params.eventId]);

  useEffect(() => {
    if (!event || window.location.hash !== "#tickets") return;
    window.setTimeout(() => document.getElementById("tickets")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }), 150);
  }, [event, reduce]);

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
  const active = event.classes.find((item) => item.id === selected) ?? null;
  const quantity = active ? quantities[active.id] ?? 1 : 1;
  const activeLimit = active && limit?.classId === active.id ? limit : null;
  const rise = (delay: number) => (reduce ? {} : { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, ease, delay } });

  return (
    <div className="fan-page evd">
      <section className="evd-hero">
        <m.span className="evd-hero-art" initial={reduce ? false : { scale: 1.08, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 1, ease }}>
          <EventPoster src={eventImageSrc(event.id, event.artwork.startsWith("image/"))} fallback={concertFallback(event.id)} alt="" />
        </m.span>
        <div className="evd-hero-copy">
          <m.div {...rise(0.1)}><SaleBadge phase={phase} /></m.div>
          <m.h1 {...rise(0.18)}>{event.name}</m.h1>
          <m.ul className="evd-chips" {...rise(0.28)}>
            <li><MapPinIcon aria-hidden="true" />{event.venue}</li>
            <li><CalendarDaysIcon aria-hidden="true" /><span className="num">{when(event.start)}</span></li>
            <li><DoorOpenIcon aria-hidden="true" />Doors <span className="num">{when(event.doorTime)}</span></li>
          </m.ul>
        </div>
      </section>

      <div className="evd-grid">
        <div className="evd-main">
          {event.description ? (
            <m.section className="card evd-about" {...rise(0.3)}>
              <h2>About</h2>
              <p>{event.description}</p>
            </m.section>
          ) : null}

          <m.section className="card facts evd-facts" {...rise(0.36)}>
            <dl>
              <div><dt><MapPinIcon aria-hidden="true" />Venue</dt><dd>{event.venue}</dd></div>
              <div><dt><CalendarDaysIcon aria-hidden="true" />When</dt><dd className="num">{when(event.start)} – {when(event.end)}</dd></div>
              <div><dt><DoorOpenIcon aria-hidden="true" />Doors</dt><dd className="num">{when(event.doorTime)}</dd></div>
              <div><dt><TicketIcon aria-hidden="true" />Sale</dt><dd className="num">{when(event.saleOpen)} – {when(event.saleClose)}</dd></div>
            </dl>
          </m.section>

          <section id="tickets" className="evd-classes" aria-labelledby="tickets-title">
            <h2 id="tickets-title" className="fan-h2">Choose your tickets</h2>
            <LayoutGroup>
              <div className="evd-options" role="radiogroup" aria-labelledby="tickets-title">
                {event.classes.map((ticketClass, index) => (
                  <ClassOption
                    key={ticketClass.id}
                    ticketClass={ticketClass}
                    index={index}
                    selected={ticketClass.id === selected}
                    onSelect={() => {
                      setSelected(ticketClass.id);
                      setNotice("");
                    }}
                    limit={limit?.classId === ticketClass.id ? limit : null}
                  />
                ))}
              </div>
            </LayoutGroup>
          </section>

          <section className="evd-resale" aria-labelledby="resale-title">
            <h2 id="resale-title" className="fan-h2">Resale</h2>
            <p className="fan-muted">Fan-to-fan listings, always at or below the organizer&apos;s cap.</p>
            {event.listings.length === 0 ? <p className="fan-empty">No listings.</p> : null}
            <div className="evd-listings">
              {event.listings.map((listing, index) => (
                <ListingCard key={listing.ticketId} listing={listing} index={index} busy={busy} onBuy={() => void continueToHold(listing.classId, 1, listing.ticketId)} />
              ))}
            </div>
          </section>
        </div>

        <aside className="evd-side">
          <div className="evd-summary">
            <p className="fan-kicker">Your order</p>
            <AnimatePresence mode="wait" initial={false}>
              {active ? (
                <m.div key={active.id} className="evd-sum-body" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.25 }}>
                  <Summary
                    ticketClass={active}
                    quantity={quantity}
                    limit={activeLimit}
                    busy={busy}
                    onQuantity={(value) => setQuantities((current) => ({ ...current, [active.id]: value }))}
                    onBuy={(amount) => {
                      setError("");
                      setNotice("");
                      void continueToHold(active.id, amount);
                    }}
                  />
                </m.div>
              ) : (
                <m.p key="none" className="fan-muted">This event has no ticket categories yet.</m.p>
              )}
            </AnimatePresence>
            <AnimatePresence>
              {error ? <m.p key="e" className="banner" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>{error}</m.p> : null}
              {notice ? <m.p key="n" className="banner" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>{notice}</m.p> : null}
            </AnimatePresence>
            <ul className="evd-assure">
              <li><TimerIcon aria-hidden="true" />Seats are held for <span className="num">10:00</span> while you pay.</li>
              <li><ShieldCheckIcon aria-hidden="true" />Every purchase gets a quick check. Most fans never notice it.</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}

function ClassOption({ ticketClass, index, selected, onSelect, limit }: { ticketClass: ClassView; index: number; selected: boolean; onSelect: () => void; limit: { allowed: number; message: string } | null }) {
  const reduce = useReducedMotion();
  const sold = ticketClass.quantity > 0 ? Math.min(1, (ticketClass.quantity - ticketClass.remaining) / ticketClass.quantity) : 0;
  return (
    <m.div
      role="radio"
      aria-checked={selected}
      tabIndex={0}
      className="evd-opt"
      data-selected={selected || undefined}
      onClick={onSelect}
      onKeyDown={(key) => {
        if (key.key === "Enter" || key.key === " ") {
          key.preventDefault();
          onSelect();
        }
      }}
      initial={reduce ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease, delay: 0.1 + index * 0.06 }}
      whileTap={{ scale: 0.99 }}
    >
      {selected ? <m.span layoutId="evd-opt-ring" className="evd-opt-ring" transition={{ type: "spring", bounce: 0.15, visualDuration: 0.35 }} /> : null}
      <div className="evd-opt-head">
        <span className="evd-radio" aria-hidden="true" />
        <h3>{ticketClass.name}</h3>
        <SaleBadge phase={ticketClass.phase} />
      </div>
      <p className="evd-opt-price num">{idr(ticketClass.facePrice)}</p>
      <div className="evd-bar" aria-hidden="true"><m.span style={{ scaleX: sold }} initial={{ scaleX: 0 }} animate={{ scaleX: sold }} transition={{ duration: 0.9, ease }} /></div>
      <ul className="evd-opt-facts">
        <li className="num">Left {ticketClass.remaining}</li>
        <li>Limit {ticketClass.perPersonLimit} tickets per person</li>
        <li>
          {ticketClass.resaleAllowed && ticketClass.maxResalePrice !== null
            ? `Resale maximum ${ticketClass.capPercent}% (${idr(ticketClass.maxResalePrice)})`
            : "Resale is off"}
        </li>
      </ul>
      {ticketClass.ownedByViewer !== null ? <p className="evd-opt-note">You hold {ticketClass.ownedByViewer} of the limit {ticketClass.perPersonLimit}.</p> : null}
      {limit ? <p className="evd-opt-note">{limit.message}</p> : null}
    </m.div>
  );
}

function Summary({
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
  const top = Math.max(1, Math.min(ticketClass.remaining, 20));
  const open = canBuy && !atCap && !(limit && limit.allowed === 0);
  return (
    <>
      <h3 className="evd-sum-name">{ticketClass.name}</h3>
      {open ? (
        <div className="evd-qty">
          <label htmlFor="evd-qty">Quantity</label>
          <div className="evd-stepper">
            <m.button type="button" className="evd-step" aria-label="One fewer" onClick={() => onQuantity(Math.max(1, quantity - 1))} disabled={quantity <= 1 || Boolean(limit)} {...tap}>
              <MinusIcon aria-hidden="true" />
            </m.button>
            <input id="evd-qty" type="number" min={1} max={top} value={amount} disabled={Boolean(limit)} onChange={(change) => onQuantity(Number(change.target.value))} />
            <m.button type="button" className="evd-step" aria-label="One more" onClick={() => onQuantity(Math.min(top, quantity + 1))} disabled={quantity >= top || Boolean(limit)} {...tap}>
              <PlusIcon aria-hidden="true" />
            </m.button>
          </div>
        </div>
      ) : null}
      <dl className="evd-lines">
        <div><dt>Face price</dt><dd className="num">{idr(ticketClass.facePrice)}</dd></div>
        <div><dt>Tickets</dt><dd className="num">× {open ? amount : 0}</dd></div>
      </dl>
      <p className="evd-total">
        <span>Total</span>
        <RollingNumber value={open && inRange(amount, 1, top) ? ticketClass.facePrice * amount : 0} format={idr} />
      </p>
      {open ? (
        <m.button type="button" className="evd-buy" onClick={() => onBuy(amount)} disabled={busy || !inRange(amount, 1, Math.min(ticketClass.remaining, 20))} {...tap}>
          {busy ? "Checking…" : limit && limit.allowed > 0 ? `Continue with ${limit.allowed}` : "Buy"}
        </m.button>
      ) : null}
      {canBuy && atCap ? <p className="evd-opt-note">This identity is already at the ticket limit.</p> : null}
      {!canBuy ? <p className="evd-opt-note">{ticketClass.phase === "upcoming" ? "Sale has not opened for this category yet." : ticketClass.phase === "soldout" ? "This category is sold out. Check resale below." : "Sale closed for this category. Resale listings stay open until the event ends."}</p> : null}
    </>
  );
}

function ListingCard({ listing, index, onBuy, busy }: { listing: ListingView; index: number; onBuy: () => void; busy: boolean }) {
  const reduce = useReducedMotion();
  return (
    <m.article className="mini-stub" initial={reduce ? false : { opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.45, ease, delay: index * 0.05 }}>
      <div className="mini-stub-main">
        <div className="ticket-head">
          <h3>{listing.className}</h3>
          {listing.mine ? <span className="badge soon">Your listing</span> : null}
        </div>
        <p className="mini-stub-no num">{listing.ticketNumber}</p>
        <p className="fan-muted">{listing.sellerName}</p>
      </div>
      <div className="mini-stub-side">
        <span className="mini-stub-price num">{idr(listing.price)}</span>
        {listing.mine ? <p className="fan-muted">This is your listing.</p> : (
          <m.button type="button" onClick={onBuy} disabled={busy} {...tap}>Buy</m.button>
        )}
      </div>
    </m.article>
  );
}
