"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { EventForm, formValuesFromEvent } from "@/components/event-form";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { uploadEventImage } from "@/lib/event-image";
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

  async function onSubmit(body: EventInput & { classes: (EventInput["classes"][number] & { id?: string })[] }, publish: boolean, image: File | null) {
    const payload = {
      ...body,
      start: fromLocalInput(body.start),
      end: fromLocalInput(body.end),
      doorTime: fromLocalInput(body.doorTime),
      saleOpen: fromLocalInput(body.saleOpen),
      saleClose: fromLocalInput(body.saleClose),
    };
    await api(`/api/organizer/events/${params.eventId}`, { method: "PATCH", body: JSON.stringify(payload) });
    if (image) await uploadEventImage(`/api/organizer/events/${params.eventId}/image`, image);
    if (publish) {
      await api(`/api/organizer/events/${params.eventId}/publish`, { method: "POST" });
      router.push(`/organizer/events/${params.eventId}`);
      return;
    }
    router.push(event?.status === "published" ? `/organizer/events/${params.eventId}` : `/organizer/events/${params.eventId}/edit`);
    router.refresh();
  }

  if (!event && !error) return <ClientLoading cards={false} />;
  if (!event) return <p className="banner">{error}</p>;

  return (
    <div className="fan-page org">
      <Link className="fan-back" href={event.status === "published" ? `/organizer/events/${event.id}` : "/organizer"}>Back</Link>
      <header className="fan-head">
        <p className="fan-kicker">Organizer studio · {event.status === "published" ? "Published" : "Draft"}</p>
        <h1>{event.status === "published" ? "Edit event" : "Edit draft"}</h1>
        {event.status === "published" ? <p className="fan-lead">Name, schedule, quantity, and face price stay fixed. Description, the cover image, turning resale off, and a lower cap can still change.</p> : <p className="fan-lead">A draft can still change its categories. At least one category stays.</p>}
      </header>
      <EventForm eventId={event.id} initial={formValuesFromEvent(event)} published={event.status === "published"} onSubmit={onSubmit} />
    </div>
  );
}
