"use client";

import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { notify } from "@/lib/alert";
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
  const [doorTime, setDoorTime] = useState("");
  const [ended, setEnded] = useState(false);
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [error, setError] = useState("");
  const [allowed, setAllowed] = useState(false);
  const [opening, setOpening] = useState(false);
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
      .then((event) => {
        setName(event.name);
        setDoorTime(event.doorTime);
        setEnded(Date.parse(event.end) < Date.now());
      })
      .catch(() => setName(""));
  }, [params.eventId]);

  const waiting = doorTime.length > 0 && Date.parse(doorTime) > Date.now();

  async function openDoors() {
    setOpening(true);
    setError("");
    try {
      const body = await api<{ doorTime: string }>(`/api/door/events/${params.eventId}/open`, { method: "POST" });
      setDoorTime(body.doorTime);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setOpening(false);
    }
  }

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
      if (body.result === "admit") {
        const who = [body.eventName, body.holderName, body.className].filter(Boolean).join(" · ");
        await notify(who ? `Scan succeeded. ${who}` : "Scan succeeded.", "ok");
      } else {
        await notify(`Scan failed. ${labels[body.result]}`);
      }
    } catch (caught) {
      if (recoverAuth(caught, `/door/${params.eventId}`) || denyRole(caught)) return;
      const message = caught instanceof Error ? caught.message : "Failed.";
      setError(message);
      await notify(`Scan failed. ${message}`);
    } finally {
      busyRef.current = false;
    }
  }

  if (!allowed) return <ClientLoading cards={false} />;

  return (
    <div className="stack">
      <h1>Scanner{name ? `: ${name}` : ""}</h1>
      <p>This event is selected. Point the camera at the ticket QR.</p>
      {error ? <p className="banner">{error}</p> : null}
      {result ? (
        <div className="stack">
          <p className="result">{labels[result.result]}</p>
          {result.result === "admit" ? (
            <p>
              {[result.eventName, result.holderName, result.className].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>
      ) : null}
      {waiting && !ended ? (
        <div className="stack">
          <p>Doors are not open yet. The ticket QR stays locked until they are.</p>
          <button type="button" onClick={() => void openDoors()} disabled={opening}>
            Open doors now
          </button>
        </div>
      ) : null}
      <CodeCamera onCode={(value) => void scan(value)} />
    </div>
  );
}
