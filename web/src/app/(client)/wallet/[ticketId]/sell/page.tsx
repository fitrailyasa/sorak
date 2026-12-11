"use client";

import { ArrowLeftIcon, CheckIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { AnimatePresence, m, useAnimationControls, useReducedMotion } from "motion/react";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { tap } from "@/components/motion/press";
import { RollingNumber } from "@/components/motion/rolling-number";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { inRange } from "@/lib/checks";
import { idr } from "@/lib/format";
import type { TicketDetail } from "@/lib/types";

export default function SellPage() {
  const reduce = useReducedMotion();
  const params = useParams<{ ticketId: string }>();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const shake = useAnimationControls();
  const wasOver = useRef(false);

  useEffect(() => {
    api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`)
      .then((detail) => {
        setTicket(detail);
        if (detail.maxResalePrice) setPrice(String(detail.maxResalePrice));
      })
      .catch((caught) => {
        if (recoverAuth(caught, `/wallet/${params.ticketId}/sell`) || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, [params.ticketId]);

  const amount = Number(price);
  const cap = ticket?.maxResalePrice ?? null;
  const valid = Number.isInteger(amount) && amount >= 1;
  const over = cap !== null && valid && amount > cap;

  useEffect(() => {
    if (over && !wasOver.current && !reduce) void shake.start({ x: [0, -7, 7, -4, 4, 0], transition: { duration: 0.32 } });
    wasOver.current = over;
  }, [over, reduce, shake]);

  async function submit() {
    setError("");
    if (!valid) {
      setError("The price is not valid.");
      return;
    }
    if (cap && amount > cap) {
      setError(`The price is above the cap of ${idr(cap)}.`);
      return;
    }
    setBusy(true);
    try {
      await api(`/api/tickets/${params.ticketId}/listing`, { method: "POST", body: JSON.stringify({ price: amount }) });
      window.location.href = `/wallet/${params.ticketId}`;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  if (!ticket && !error) return <ClientLoading cards={false} />;
  if (!ticket) return <p className="banner">{error}</p>;

  const face = ticket.facePrice;
  const top = Math.max(cap ?? face, face);
  const scaleMax = Math.max(top * 1.3, valid ? amount : 0, 1);
  const pct = (value: number) => `${Math.min(100, (value / scaleMax) * 100)}%`;

  return (
    <div className="fan-page sell">
      <Link className="fan-back" href={`/wallet/${ticket.id}`}><ArrowLeftIcon aria-hidden="true" />Back to the ticket</Link>
      <header className="fan-head">
        <p className="fan-kicker">Fan-to-fan resale</p>
        <h1>Sell <span className="num">{ticket.ticketNumber}</span></h1>
        <p className="fan-lead">
          {ticket.eventName} · {ticket.className}
        </p>
      </header>

      <div className="sell-grid">
        <section className="card sell-form">
          <dl className="sell-ref">
            <div><dt>Face price</dt><dd className="num">{idr(face)}</dd></div>
            <div><dt>Resale cap</dt><dd className="num">{cap !== null ? `Maximum ${idr(cap)}` : "This category does not allow resale."}</dd></div>
          </dl>

          <label>
            Asking price (Rp)
            <input type="number" inputMode="numeric" min={1} max={100000000} value={price} onChange={(event) => setPrice(event.target.value)} aria-invalid={over || undefined} aria-describedby="sell-verdict" />
          </label>
          {cap !== null ? (
            <>
              <input
                type="range"
                className="sell-range"
                min={Math.max(1, Math.round(face * 0.5))}
                max={Math.round(scaleMax)}
                step={1000}
                value={valid ? amount : face}
                onChange={(event) => setPrice(event.target.value)}
                aria-label="Asking price slider"
              />
              <div className="sell-quick">
                <m.button type="button" className="chip" onClick={() => setPrice(String(face))} {...tap}>Face price</m.button>
                <m.button type="button" className="chip" onClick={() => setPrice(String(cap))} {...tap}>Cap</m.button>
              </div>
            </>
          ) : null}

          <AnimatePresence>{error ? <m.p key="err" className="banner" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{error}</m.p> : null}</AnimatePresence>
          <m.button type="button" className="sell-list" onClick={() => void submit()} disabled={!ticket.resaleAllowed || busy || !inRange(amount, 1, Math.min(cap ?? 100_000_000, 100_000_000))} {...tap}>
            {busy ? "Listing…" : "List"}
          </m.button>
        </section>

        <m.section className="sell-out" animate={shake} data-over={over || undefined} aria-live="polite" id="sell-verdict">
          <span className="sell-out-label">You receive if it sells</span>
          <span className="sell-out-value"><RollingNumber value={valid ? amount : 0} format={idr} /></span>
          {cap !== null ? (
            <>
              <div className="sell-meter" aria-hidden="true">
                <m.span className="sell-meter-fill" animate={{ width: valid ? pct(amount) : "0%" }} transition={{ type: "spring", bounce: 0.1, visualDuration: 0.35 }} />
                <span className="sell-mark face" style={{ left: pct(face) }}><i />Face</span>
                <span className="sell-mark cap" style={{ left: pct(cap) }}><i />Cap</span>
              </div>
              <AnimatePresence mode="wait" initial={false}>
                <m.p key={over ? "over" : "ok"} className={`sell-verdict ${over ? "bad" : "ok"}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
                  {over ? <XIcon aria-hidden="true" /> : <CheckIcon aria-hidden="true" />}
                  {over ? `Above the cap of ${idr(cap)}. Lower the price to list it.` : "Within the cap. This listing can go live."}
                </m.p>
              </AnimatePresence>
            </>
          ) : (
            <p className="sell-verdict bad"><XIcon aria-hidden="true" />This category does not allow resale.</p>
          )}
          <p className="sell-foot">The ticket&apos;s door code is hidden while it is listed. You can cancel the listing from the ticket page.</p>
          <p className="sell-foot">After a buyer pays, this price is owed to you. Add a bank account on <Link href="/payouts">Payouts</Link> so it can be transferred.</p>
        </m.section>
      </div>
    </div>
  );
}
