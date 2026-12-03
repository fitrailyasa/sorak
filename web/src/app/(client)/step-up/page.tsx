"use client";

import { useEffect, useState } from "react";

import { api, denyRole, recoverAuth } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";

export default function StepUpPage() {
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState({ eventId: "", classId: "", ticketId: "", quantity: "1" });

  useEffect(() => {
    api<{ person: PersonView | null; permissions?: { key: string }[] }>("/api/me")
      .then((body) => {
        if (!body.person) {
          window.location.href = `/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`;
          return;
        }
        if (!body.permissions?.some((item) => item.key === "tickets.buy")) window.location.replace("/");
      })
      .catch(() => {
        window.location.href = "/login?next=/step-up";
      });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const keep = (value: string | null) => (value && /^[A-Za-z0-9-]{1,80}$/.test(value) ? value : "");
    const quantity = params.get("quantity") ?? "1";
    setQuery({
      eventId: keep(params.get("eventId")),
      classId: keep(params.get("classId")),
      ticketId: keep(params.get("ticketId")),
      quantity: /^\d{1,2}$/.test(quantity) ? quantity : "1",
    });
  }, []);

  async function finish(pass: boolean) {
    setMessage("");
    try {
      const result = await api<{ passed: boolean }>("/api/step-up", { method: "POST", body: JSON.stringify({ pass }) });
      if (!result.passed) {
        setMessage("The check did not pass. Nothing was charged.");
        return;
      }
      const hold = await api<{ hold: { id: string } }>("/api/checkout/holds", {
        method: "POST",
        body: JSON.stringify(query.ticketId ? { ticketId: query.ticketId } : { classId: query.classId, quantity: Number(query.quantity) }),
      });
      window.location.href = `/checkout?hold=${hold.hold.id}`;
    } catch (caught) {
      if (recoverAuth(caught, `/events/${query.eventId}`) || denyRole(caught)) return;
      setMessage(caught instanceof Error ? caught.message : "Failed.");
    }
  }

  return (
    <div className="stack">
      <h1>Short check</h1>
      <p>We need a short check before payment.</p>
      <div className="row">
        <button type="button" onClick={() => void finish(true)}>
          Continue the check
        </button>
        <button type="button" onClick={() => void finish(false)}>
          Cancel
        </button>
      </div>
      {message ? <p className="banner">{message}</p> : null}
    </div>
  );
}
