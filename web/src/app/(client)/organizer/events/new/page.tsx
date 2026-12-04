"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { EventForm } from "@/components/event-form";
import { ApiError, api, denyRole } from "@/lib/api-client";
import { uploadEventImage } from "@/lib/event-image";
import { fromLocalInput } from "@/lib/format";
import type { EventInput, OrganizerEvent } from "@/lib/types";

export default function NewEventPage() {
  const router = useRouter();

  useEffect(() => {
    api("/api/organizer/events").catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        window.location.href = "/login?next=/organizer/events/new";
        return;
      }
      denyRole(error);
    });
  }, []);

  async function onSubmit(body: EventInput, publish: boolean, image: File | null) {
    const payload = {
      ...body,
      start: fromLocalInput(body.start),
      end: fromLocalInput(body.end),
      doorTime: fromLocalInput(body.doorTime),
      saleOpen: fromLocalInput(body.saleOpen),
      saleClose: fromLocalInput(body.saleClose),
    };
    try {
      const created = await api<OrganizerEvent>("/api/organizer/events", { method: "POST", body: JSON.stringify(payload) });
      if (image) await uploadEventImage(`/api/organizer/events/${created.id}/image`, image);
      if (publish) {
        await api(`/api/organizer/events/${created.id}/publish`, { method: "POST" });
        router.push(`/organizer/events/${created.id}`);
        return;
      }
      router.push(`/organizer/events/${created.id}/edit`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        window.location.href = "/login?next=/organizer/events/new";
        return;
      }
      if (denyRole(error)) return;
      throw error;
    }
  }

  return (
    <div className="stack">
      <h1>Create event</h1>
      <EventForm onSubmit={onSubmit} />
    </div>
  );
}
