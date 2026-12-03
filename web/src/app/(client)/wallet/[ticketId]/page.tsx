"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { QrBlock } from "@/components/qr-block";
import { ApiError, api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { DoorCode, TicketDetail } from "@/lib/types";

export default function TicketPage() {
  const params = useParams<{ ticketId: string }>();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [code, setCode] = useState<DoorCode | null>(null);
  const [codeMessage, setCodeMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    const detail = await api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`);
    setTicket(detail);
    return detail;
  }

  useEffect(() => {
    let cancel = false;
    api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`)
      .then((detail) => {
        if (!cancel) setTicket(detail);
      })
      .catch((caught: unknown) => {
        if (cancel) return;
        if (recoverAuth(caught, `/wallet/${params.ticketId}`) || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
    return () => {
      cancel = true;
    };
  }, [params.ticketId]);

  const codeState = ticket?.codeState;
  useEffect(() => {
    if (codeState !== "live") return;
    let stop = false;
    let timer = 0;
    async function pull() {
      let wait = 5000;
      try {
        const next = await api<DoorCode>(`/api/wallet/tickets/${params.ticketId}/code`);
        if (stop) return;
        setCode(next);
        setCodeMessage("");
        const ends = Date.parse(next.expiresAt);
        if (ends > Date.now()) wait = Math.max(1000, ends - Date.now() + 200);
      } catch (caught) {
        if (stop) return;
        if (caught instanceof ApiError && caught.code === "redeemed") {
          setCode(null);
          setCodeMessage("This ticket has already been used.");
          const detail = await api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`);
          if (!stop) setTicket(detail);
          return;
        }
        setCode(null);
        setCodeMessage(caught instanceof Error ? caught.message : "The code is not available.");
      }
      if (!stop) timer = window.setTimeout(() => void pull(), wait);
    }
    void pull();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [codeState, params.ticketId]);

  async function cancelListing() {
    await api(`/api/tickets/${params.ticketId}/listing`, { method: "DELETE" });
    await load();
  }

  async function retry() {
    if (!ticket?.holdId) return;
    await api(`/api/checkout/holds/${ticket.holdId}/retry`, { method: "POST" });
    await load();
  }

  if (!ticket && !error) return <p>Loading…</p>;
  if (!ticket) return <p className="banner">{error}</p>;

  return (
    <div className="stack">
      <p>
        <Link href="/my-tickets">My tickets</Link>
      </p>
      <h1>{ticket.eventName}</h1>
      <p>
        {ticket.className} · {ticket.ticketNumber}
      </p>
      <p>Holder {ticket.holderName}</p>
      <p>Face price {idr(ticket.facePrice)}</p>
      <p>{ticket.authenticity}</p>
      {ticket.confirming ? (
        <div className="stack">
          <p className="banner">Payment was received. Ownership is still being recorded. There is no second pay button.</p>
          <button type="button" onClick={() => void retry()}>
            Record again
          </button>
        </div>
      ) : null}
      {ticket.state === "listed" ? (
        <div className="stack">
          <p>Listed at {idr(ticket.listingPrice ?? 0)}. The door code is hidden.</p>
          <button type="button" onClick={() => void cancelListing()}>
            Cancel listing
          </button>
        </div>
      ) : null}
      {ticket.codeState === "early" ? <p>The code appears {when(ticket.doorTime)}.</p> : null}
      {ticket.codeState === "live" && code ? (
        <div className="stack">
          <QrBlock value={code.payload} />
          <p>{code.payload}</p>
          <p>This code changes every 30 seconds. A shared picture stops working at {when(code.expiresAt)}.</p>
        </div>
      ) : null}
      {codeMessage ? <p>{codeMessage}</p> : null}
      {ticket.state === "owned" && ticket.resaleAllowed && ticket.codeState !== "past" ? (
        <p>
          <Link href={`/wallet/${ticket.id}/sell`}>Sell</Link>
        </p>
      ) : null}
      <h2>History</h2>
      {ticket.history.map((item) => (
        <p key={`${item.type}-${item.time}`}>
          {when(item.time)} — {item.summary}
        </p>
      ))}
      <details>
        <summary>Check details</summary>
        <p>Reference: {ticket.mintAddress}</p>
        <p>This token account is derived by the program and frozen. This is a simulation, not a real transaction.</p>
      </details>
      {error ? <p className="banner">{error}</p> : null}
    </div>
  );
}
