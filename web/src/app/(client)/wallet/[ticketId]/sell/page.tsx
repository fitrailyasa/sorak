"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { inRange } from "@/lib/checks";
import { idr } from "@/lib/format";
import type { TicketDetail } from "@/lib/types";

export default function SellPage() {
  const params = useParams<{ ticketId: string }>();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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

  async function submit() {
    setError("");
    const amount = Number(price);
    if (!Number.isInteger(amount) || amount < 1) {
      setError("The price is not valid.");
      return;
    }
    if (ticket?.maxResalePrice && amount > ticket.maxResalePrice) {
      setError(`The price is above the cap of ${idr(ticket.maxResalePrice)}.`);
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

  return (
    <div className="stack">
      <h1>Sell {ticket.ticketNumber}</h1>
      <p>
        {ticket.eventName} · {ticket.className}
      </p>
      <p>Face price {idr(ticket.facePrice)}</p>
      {ticket.maxResalePrice !== null ? <p>Maximum {idr(ticket.maxResalePrice)}</p> : <p>This category does not allow resale.</p>}
      <label>
        Asking price (Rp)
        <input type="number" min={1} max={100000000} value={price} onChange={(event) => setPrice(event.target.value)} />
      </label>
      {error ? <p className="banner">{error}</p> : null}
      <button type="button" onClick={() => void submit()} disabled={!ticket.resaleAllowed || busy || !inRange(Number(price), 1, Math.min(ticket.maxResalePrice ?? 100_000_000, 100_000_000))}>
        List
      </button>
    </div>
  );
}
