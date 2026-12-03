"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { CodeCamera } from "@/components/code-camera";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import type { PublicEvent, ScanDecision, ScanResponse } from "@/lib/types";

const labels: Record<ScanDecision, string> = {
  admit: "Admit",
  already_used: "Already used",
  expired: "Code expired",
  wrong_event: "Wrong event",
  not_valid: "Not valid",
};

export default function ScannerPage() {
  const params = useParams<{ eventId: string }>();
  const [name, setName] = useState("");
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [error, setError] = useState("");
  const [allowed, setAllowed] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    api("/api/door/events")
      .then(() => setAllowed(true))
      .catch((caught: unknown) => {
        if (recoverAuth(caught, `/door/${params.eventId}`) || denyRole(caught)) return;
        setAllowed(false);
      });
  }, [params.eventId]);

  useEffect(() => {
    api<PublicEvent>(`/api/events/${params.eventId}`)
      .then((event) => setName(event.name))
      .catch(() => setName(""));
  }, [params.eventId]);

  async function scan(next: string) {
    const trimmed = next.trim();
    if (trimmed.length < 6 || trimmed.length > 80 || busyRef.current) return;
    busyRef.current = true;
    setError("");
    try {
      const body = await api<ScanResponse>(`/api/door/events/${params.eventId}/scans`, {
        method: "POST",
        body: JSON.stringify({ code: trimmed }),
      });
      setResult(body);
    } catch (caught) {
      if (recoverAuth(caught, `/door/${params.eventId}`) || denyRole(caught)) return;
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      busyRef.current = false;
    }
  }

  if (!allowed) return <p>Loading…</p>;

  return (
    <div className="stack">
      <h1>Scanner{name ? `: ${name}` : ""}</h1>
      <p>This event is selected. Point the camera at the ticket QR.</p>
      <CodeCamera onCode={(value) => void scan(value)} />
      {error ? <p className="banner">{error}</p> : null}
      {result ? (
        <div className="stack">
          <p className="result">{labels[result.result]}</p>
          {result.result === "admit" ? (
            <p>
              {result.holderName} · {result.className}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
