"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { EventForm, formValuesFromEvent } from "@/components/event-form";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { fromLocalInput } from "@/lib/format";
import type { EventInput, OrganizerEvent } from "@/lib/types";

export default function EditEventPage() {
  const params = useParams<{ eventId: string }>();
  const router = useRouter();
  const [event, setEvent] = useState<OrganizerEvent | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<OrganizerEvent>(`/api/organizer/events/${params.eventId}`)
      .then(setEvent)
      .catch((caught) => {
        if (recoverAuth(caught, `/organizer/events/${params.eventId}/edit`) || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, [params.eventId]);

  async function onSubmit(body: EventInput & { classes: (EventInput["classes"][number] & { id?: string })[] }, publish: boolean) {
    const payload = {
      ...body,
      start: fromLocalInput(body.start),
      end: fromLocalInput(body.end),
      doorTime: fromLocalInput(body.doorTime),
      saleOpen: fromLocalInput(body.saleOpen),
      saleClose: fromLocalInput(body.saleClose),
    };
    await api(`/api/organizer/events/${params.eventId}`, { method: "PATCH", body: JSON.stringify(payload) });
    if (publish) {
      await api(`/api/organizer/events/${params.eventId}/publish`, { method: "POST" });
      router.push(`/organizer/events/${params.eventId}`);
      return;
    }
    router.push(event?.status === "published" ? `/organizer/events/${params.eventId}` : `/organizer/events/${params.eventId}/edit`);
    router.refresh();
  }

  if (!event && !error) return <p>Loading…</p>;
  if (!event) return <p className="banner">{error}</p>;

  return (
    <div className="stack">
      <h1>{event.status === "published" ? "Edit event" : "Edit draft"}</h1>
      {event.status === "published" ? <p>Quantity, face price, and a cap that is already loose cannot be changed.</p> : null}
      <EventForm initial={formValuesFromEvent(event)} published={event.status === "published"} onSubmit={onSubmit} />
    </div>
  );
}
