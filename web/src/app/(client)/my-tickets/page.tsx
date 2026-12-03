"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { QrBlock } from "@/components/qr-block";
import { ApiError, api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { DoorCode, TicketView } from "@/lib/types";

export default function MyTicketsPage() {
  const [upcoming, setUpcoming] = useState<TicketView[]>([]);
  const [past, setPast] = useState<TicketView[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api<{ upcoming: TicketView[]; past: TicketView[] }>("/api/wallet/tickets")
      .then((body) => {
        setUpcoming(body.upcoming);
        setPast(body.past);
        setReady(true);
      })
      .catch((caught) => {
        if (recoverAuth(caught, "/my-tickets") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setReady(true);
      });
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
      {ticket.codeState === "live" ? <TicketQr ticketId={ticket.id} /> : null}
    </article>
  );
}

function TicketQr({ ticketId }: { ticketId: string }) {
  const [code, setCode] = useState<DoorCode | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let stop = false;
    async function pull() {
      try {
        const next = await api<DoorCode>(`/api/wallet/tickets/${ticketId}/code`);
        if (!stop) {
          setCode(next);
          setMessage("");
        }
      } catch (caught) {
        if (stop) return;
        setCode(null);
        setMessage(caught instanceof ApiError ? caught.message : "The code is not available.");
      }
    }
    void pull();
    const timer = window.setInterval(() => void pull(), 5000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [ticketId]);

  if (!code) return message ? <p>{message}</p> : null;
  return (
    <div className="stack">
      <QrBlock value={code.payload} />
      <p>{code.payload}</p>
      <p>This code changes every 30 seconds. A shared picture stops working at {when(code.expiresAt)}.</p>
    </div>
  );
}
