"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { QrBlock } from "@/components/qr-block";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { TicketView } from "@/lib/types";

export default function MyTicketsPage() {
  const [upcoming, setUpcoming] = useState<TicketView[]>([]);
  const [past, setPast] = useState<TicketView[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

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

  return (
    <div className="stack">
      <h1>My tickets</h1>
      {error ? <p className="banner">{error}</p> : null}
      {!ready ? <p>Loading…</p> : null}
      <h2>Upcoming</h2>
      {ready && upcoming.length === 0 ? (
        <p>
          You have no tickets yet. <Link href="/events">See events</Link>
        </p>
      ) : null}
      {upcoming.map((ticket) => (
        <TicketLink key={ticket.id} ticket={ticket} />
      ))}
      <h2>Past</h2>
      {ready && past.length === 0 ? <p>None yet.</p> : null}
      {past.map((ticket) => (
        <TicketLink key={ticket.id} ticket={ticket} />
      ))}
    </div>
  );
}

function TicketLink({ ticket }: { ticket: TicketView }) {
  return (
    <article className="card">
      <Link href={`/wallet/${ticket.id}`}>
        <h2>{ticket.eventName}</h2>
        <p>
          {ticket.className} · {ticket.ticketNumber}
        </p>
        <p>{when(ticket.eventStart)}</p>
        <p>{idr(ticket.facePrice)}</p>
        <p>{ticket.confirming ? "Payment received. Ownership is still being recorded." : ticket.state === "listed" ? `Listed ${idr(ticket.listingPrice ?? 0)}` : ticket.state === "redeemed" ? "Already used" : "Yours"}</p>
      </Link>
      {ticket.codeState === "early" ? <p>The code appears {when(ticket.doorTime)}.</p> : null}
      {ticket.codePayload ? (
        <div className="stack">
          <QrBlock value={ticket.codePayload} />
          <p>{ticket.codePayload}</p>
          <p>This code changes every 30 seconds. A shared picture stops working at {when(ticket.codeExpiresAt ?? "")}.</p>
        </div>
      ) : null}
    </article>
  );
}
