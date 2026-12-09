"use client";

import { DoorOpenIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { notify } from "@/lib/alert";
import { CodeCamera } from "@/components/code-camera";
import { tap } from "@/components/motion/press";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { when } from "@/lib/format";
import type { PublicEvent, ScanDecision, ScanResponse } from "@/lib/types";

const labels: Record<ScanDecision, string> = {
  admit: "Admit",
  already_used: "Already used",
  expired: "Code expired",
  wrong_event: "Wrong event",
  not_valid: "Not valid",
};

const tone: Record<ScanDecision, "ok" | "warn" | "bad"> = {
  admit: "ok",
  already_used: "warn",
  expired: "bad",
  wrong_event: "bad",
  not_valid: "bad",
};

export default function ScannerPage() {
  const params = useParams<{ eventId: string }>();
  const [name, setName] = useState("");
  const [doorTime, setDoorTime] = useState("");
  const [ended, setEnded] = useState(false);
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [allowed, setAllowed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [manual, setManual] = useState("");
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
    if (trimmed.length < 6 || trimmed.length > 600 || busyRef.current) return;
    busyRef.current = true;
    setError("");
    try {
      const body = await api<ScanResponse>(`/api/door/events/${params.eventId}/scans`, {
        method: "POST",
        body: JSON.stringify({ code: trimmed }),
      });
      setResult(body);
      setCount((current) => current + 1);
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
    <div className="fan-page door scanner-page">
      <Link className="fan-back" href="/door">All events</Link>
      <header className="fan-head">
        <p className="fan-kicker"><span className={`door-live${waiting && !ended ? " wait" : ""}`} aria-hidden="true" />{ended ? "Event ended" : waiting ? "Doors not open" : "Doors open"}</p>
        <h1>Scanner{name ? `: ${name}` : ""}</h1>
        <p className="fan-lead">This event is selected. Point the camera at the ticket QR, or type the 6-digit backup code.</p>
      </header>
      {error ? <p className="banner">{error}</p> : null}

      <div className="door-grid">
        <div className="door-cam">
          {waiting && !ended ? (
            <div className="door-wait">
              <DoorOpenIcon aria-hidden="true" />
              <p>Doors are not open yet. The ticket QR stays locked until they are.</p>
              {doorTime ? <p className="fan-muted">Scheduled <span className="num">{when(doorTime)}</span></p> : null}
              <m.button type="button" onClick={() => void openDoors()} disabled={opening} {...tap}>
                Open doors now
              </m.button>
            </div>
          ) : null}
          <CodeCamera onCode={(value) => void scan(value)} />
          {waiting && !ended ? null : (
            <form
              className="door-manual"
              onSubmit={(event) => {
                event.preventDefault();
                const next = manual.trim();
                if (next.length === 6) void scan(next);
              }}
            >
              <label>
                Backup code
                <input className="otp" value={manual} onChange={(event) => setManual(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" />
              </label>
              <m.button type="submit" disabled={manual.length !== 6} {...tap}>Check code</m.button>
            </form>
          )}
        </div>

        <aside className="door-side" aria-live="polite">
          <div className="door-result" data-tone={result ? tone[result.result] : undefined}>
            <AnimatePresence mode="wait" initial={false}>
              {result ? (
                <m.div key={`${result.result}-${count}`} initial={{ opacity: 0, scale: 0.92, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 1.04 }} transition={{ type: "spring", bounce: 0.3, visualDuration: 0.35 }}>
                  <p className="result">{labels[result.result]}</p>
                  {result.result === "admit" ? (
                    <p className="door-who">
                      {[result.eventName, result.holderName, result.className].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                </m.div>
              ) : (
                <m.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <p className="door-ready">Ready</p>
                  <p className="fan-muted">Each result shows here: Admit, Already used, Code expired, Wrong event, or Not valid.</p>
                </m.div>
              )}
            </AnimatePresence>
          </div>
          <p className="door-count">Scans this session <span className="num">{String(count).padStart(3, "0")}</span></p>
        </aside>
      </div>
    </div>
  );
}
