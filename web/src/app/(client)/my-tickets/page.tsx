"use client";

import Link from "next/link";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { Segmented } from "@/components/motion/segmented";
import { TicketCode } from "@/components/qr-block";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { TicketView } from "@/lib/types";

type Tab = "upcoming" | "past";

export default function MyTicketsPage() {
  const [upcoming, setUpcoming] = useState<TicketView[]>([]);
  const [past, setPast] = useState<TicketView[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("upcoming");

  useEffect(() => {
    let stop = false;
    let timer = 0;
    async function pull() {
      try {
        const body = await api<{ upcoming: TicketView[]; past: TicketView[] }>("/api/wallet/tickets");
        if (stop) return;
        setUpcoming(body.upcoming);
        setPast(body.past);
        setError("");
        setReady(true);
        const soon = [...body.upcoming, ...body.past]
          .map((ticket) => Date.parse(ticket.codeExpiresAt ?? ""))
          .filter((time) => Number.isFinite(time) && time > Date.now());
        const wait = soon.length > 0 ? Math.max(300, Math.min(...soon) - Date.now() + 200) : 5000;
        timer = window.setTimeout(() => void pull(), wait);
      } catch (caught) {
        if (stop) return;
        if (recoverAuth(caught, "/my-tickets") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setReady(true);
      }
    }
    void pull();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, []);

  const list = tab === "upcoming" ? upcoming : past;

  return (
    <div className="fan-page mt">
      <header className="fan-head">
        <p className="fan-kicker"><span className="num">{String(upcoming.length).padStart(2, "0")}</span> Ticket wallet</p>
        <h1>My tickets</h1>
        <p className="fan-lead">Each ticket has its own number. The QR stays locked until the doors open, then changes every 30 seconds.</p>
      </header>
      {error ? <p className="banner">{error}</p> : null}
      {!ready ? <ClientLoading title={false} cards={2} /> : null}
      {ready ? (
        <>
          <Segmented
            id="mt-tab"
            label="Tickets"
            items={[
              { key: "upcoming", label: "Upcoming", count: upcoming.length },
              { key: "past", label: "Past", count: past.length },
            ]}
            value={tab}
            onChange={setTab}
          />
          <h2 className="sr">{tab === "upcoming" ? "Upcoming" : "Past"}</h2>
          <AnimatePresence mode="wait" initial={false}>
            <m.div key={tab} className="mt-list" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.25 }}>
              {list.length === 0 ? (
                tab === "upcoming" ? (
                  <div className="fan-empty mt-empty">
                    <p>You have no tickets yet.</p>
                    <Link className="stamp" href="/events">See events</Link>
                  </div>
                ) : (
                  <p className="fan-empty">None yet.</p>
                )
              ) : null}
              {list.map((ticket, index) => (
                <TicketStub key={ticket.id} ticket={ticket} index={index} />
              ))}
            </m.div>
          </AnimatePresence>
        </>
      ) : null}
    </div>
  );
}

function stateLine(ticket: TicketView) {
  if (ticket.state === "sold") {
    const amount = idr(ticket.payoutAmount ?? 0);
    if (ticket.payoutStatus === "sent") return { text: `Sold · transferred ${amount}`, tone: "on" };
    return { text: `Sold · owed ${amount}`, tone: "soon" };
  }
  if (ticket.confirming) return { text: "Payment received. Ownership is still being recorded.", tone: "soon" };
  if (ticket.state === "listed") return { text: `Listed ${idr(ticket.listingPrice ?? 0)}`, tone: "soon" };
  if (ticket.state === "redeemed") return { text: "Already used", tone: "closed" };
  if (ticket.codeState === "past") return { text: "Event ended", tone: "closed" };
  return { text: "Yours", tone: "on" };
}

function TicketStub({ ticket, index }: { ticket: TicketView; index: number }) {
  const reduce = useReducedMotion();
  const state = stateLine(ticket);
  return (
    <m.article
      className="card ticket stub"
      data-state={ticket.codeState}
      initial={reduce ? false : { opacity: 0, y: 22, rotate: index % 2 ? 0.6 : -0.6 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: index * 0.07 }}
      whileHover={reduce ? undefined : { y: -4 }}
    >
      <Link href={`/wallet/${ticket.id}`} className="stub-main">
        <span className={`pill tone-${state.tone}`}>{state.text}</span>
        <h2 className="stub-title">{ticket.eventName}</h2>
        <p className="fan-muted">
          {ticket.className} · <span className="num stub-no">{ticket.ticketNumber}</span>
        </p>
        <dl className="stub-facts">
          <div><dt>Date</dt><dd className="num">{when(ticket.eventStart)}</dd></div>
          <div><dt>Face price</dt><dd className="num">{idr(ticket.facePrice)}</dd></div>
        </dl>
        <span className="stub-open">Open ticket</span>
      </Link>
      <div className="stub-tear" aria-hidden="true" />
      <div className="stub-side">
        <TicketCode compact state={ticket.codeState} value={ticket.codePayload} doorTime={ticket.doorTime} expiresAt={ticket.codeExpiresAt} holder={ticket.holderName} />
      </div>
    </m.article>
  );
}
