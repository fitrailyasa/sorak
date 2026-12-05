"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { Overview } from "@/lib/types";

export default function OverviewPage() {
  const params = useParams<{ eventId: string }>();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Overview>(`/api/organizer/events/${params.eventId}/overview`)
      .then(setOverview)
      .catch((caught) => {
        if (recoverAuth(caught, `/organizer/events/${params.eventId}`) || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, [params.eventId]);

  if (!overview && !error) return <ClientLoading cards={false} />;
  if (!overview) return <p className="banner">{error}</p>;

  return (
    <div className="stack">
      <h1>{overview.event.name}</h1>
      <p>
        Sale {when(overview.event.saleOpen)} – {when(overview.event.saleClose)}
      </p>
      <p>
        <Link href={`/organizer/events/${overview.event.id}/edit`}>Edit</Link>
        {" · "}
        <Link href={`/events/${overview.event.id}`}>Public page</Link>
      </p>
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Published</th>
            <th>Available</th>
            <th>Sold</th>
            <th>Held</th>
            <th>Resale</th>
            <th>Admitted</th>
          </tr>
        </thead>
        <tbody>
          {overview.classes.map((ticketClass) => (
            <tr key={ticketClass.id}>
              <td>
                {ticketClass.name}
                <br />
                {idr(ticketClass.facePrice)}
              </td>
              <td>{ticketClass.issuedCount}</td>
              <td>{ticketClass.remaining}</td>
              <td>{ticketClass.sold}</td>
              <td>{ticketClass.held}</td>
              <td>{ticketClass.listed}</td>
              <td>{ticketClass.redeemed}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Summary</h2>
      <p>{overview.risk.sentence}</p>
      <p>
        Allowed {overview.risk.allowed}, short checks {overview.risk.steppedUp}, limited {overview.risk.limited}.
      </p>
    </div>
  );
}
