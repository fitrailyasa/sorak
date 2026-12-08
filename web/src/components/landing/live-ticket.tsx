"use client";

import QRCode from "qrcode";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

import { rupiah } from "@/components/landing/shared";
import { fallbackCode, maxResale, timeSlice } from "@/lib/format";

export type TicketStage = "issued" | "checking" | "held" | "owned" | "live" | "used";

const SLICE_MS = 30_000;
const HOLD_MS = 10 * 60_000;
const RING = 2 * Math.PI * 20;
const TICKET = { number: "SRK-1001", event: "Jakarta Soundfest", when: "Sat, 19:00", venue: "GBK Madya Stadium, Jakarta", cls: "VIP Festival", seat: "Gate A", face: 850_000, cap: 110 };

const STATUS: Record<TicketStage, { label: string; tone: "on" | "soon" | "idle" | "out" }> = {
  issued: { label: "Seat available", tone: "idle" },
  checking: { label: "Quick check", tone: "soon" },
  held: { label: "Held for you", tone: "soon" },
  owned: { label: "In your wallet", tone: "on" },
  live: { label: "Doors open", tone: "on" },
  used: { label: "Admitted", tone: "idle" },
};

function useClock() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

const fade = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.22, ease: "easeOut" as const } };

export function LiveTicket({ stage = "live" }: { stage?: TicketStage }) {
  const reduce = useReducedMotion();
  const now = useClock();
  const [heldAt, setHeldAt] = useState<number | null>(null);
  const slice = now === null ? null : timeSlice(now);
  const left = now === null ? SLICE_MS : SLICE_MS - (now % SLICE_MS);
  const [qr, setQr] = useState("");
  const status = STATUS[stage];

  useEffect(() => {
    setHeldAt(stage === "held" ? Date.now() : null);
  }, [stage]);

  useEffect(() => {
    if (slice === null) return;
    let cancel = false;
    const payload = stage === "live" ? `DEMO.${TICKET.number}.${slice}` : `DEMO.${TICKET.number}.LOCKED`;
    QRCode.toDataURL(payload, { margin: 0, width: 320, errorCorrectionLevel: "M", color: { dark: "#0f172a", light: "#ffffff" } })
      .then((url) => {
        if (!cancel) setQr(url);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [slice, stage]);

  const code = slice === null ? "------" : fallbackCode(TICKET.number, slice);
  const holdLeft = heldAt === null || now === null ? HOLD_MS : Math.max(0, HOLD_MS - (now - heldAt));
  const holdText = `${Math.floor(holdLeft / 60_000)}:${String(Math.floor((holdLeft % 60_000) / 1000)).padStart(2, "0")}`;
  const owned = stage === "owned" || stage === "live" || stage === "used";

  return (
    <m.figure className="lt" data-stage={stage} whileHover={reduce ? undefined : { y: -4, rotate: -0.6 }} aria-label={`Sample ticket ${TICKET.number}: ${status.label}.`}>
      <div className="lt-main">
        <div className="lt-row">
          <span className="lt-sample">Sample ticket</span>
          <AnimatePresence mode="popLayout" initial={false}>
            <m.span key={stage} className={`lt-status tone-${status.tone}`} {...fade}>
              <i aria-hidden="true" />
              {status.label}
            </m.span>
          </AnimatePresence>
        </div>
        <p className="lt-event">{TICKET.event}</p>
        <p className="lt-meta">{TICKET.when} · {TICKET.venue}</p>
        <dl className="lt-facts">
          <div><dt>Class</dt><dd>{TICKET.cls}</dd></div>
          <div><dt>Entry</dt><dd>{TICKET.seat}</dd></div>
          <div><dt>Face price</dt><dd className="num">{rupiah(TICKET.face)}</dd></div>
          <div><dt>Resale cap</dt><dd className="num">{rupiah(maxResale(TICKET.face, TICKET.cap))}</dd></div>
        </dl>
      </div>
      <div className="lt-tear" aria-hidden="true" />
      <div className="lt-stub">
        <div className={`lt-qr${stage === "owned" ? " locked" : ""}${stage === "used" ? " dead" : ""}`}>
          <AnimatePresence mode="popLayout" initial={false}>
            {owned && qr ? (
              <m.img key={stage === "live" ? slice ?? "live" : stage} src={qr} alt="" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: "easeOut" }} />
            ) : (
              <m.span key={`wait-${stage}`} className="lt-qr-wait" {...fade}>
                {stage === "held" ? <b className="num">{holdText}</b> : null}
                <small>{stage === "held" ? "Pay before the hold ends" : stage === "checking" ? "Most fans never see this step" : "Your code appears at the doors"}</small>
              </m.span>
            )}
          </AnimatePresence>
          {stage === "owned" ? <span className="lt-qr-note">Locked until doors open</span> : null}
        </div>
        <div className="lt-code">
          <span className="lt-label">Ticket number</span>
          <span className="lt-number num">{owned ? TICKET.number : "SRK-····"}</span>
          {stage === "live" ? (
            <>
              <span className="lt-label">Door code</span>
              <span className="lt-fallback num" aria-live="off">
                <AnimatePresence mode="popLayout" initial={false}>
                  <m.span key={code} initial={{ y: "60%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-60%", opacity: 0 }} transition={{ duration: 0.25, ease: "easeOut" }}>
                    {code.slice(0, 3)} {code.slice(3)}
                  </m.span>
                </AnimatePresence>
              </span>
              <span className="lt-timer">
                <svg viewBox="0 0 48 48" aria-hidden="true">
                  <circle cx="24" cy="24" r="20" className="lt-ring-bg" />
                  <circle cx="24" cy="24" r="20" className="lt-ring" style={{ strokeDasharray: RING, strokeDashoffset: RING * (1 - left / SLICE_MS) }} />
                </svg>
                <span>New code in <span className="num">{Math.ceil(left / 1000)}s</span></span>
              </span>
            </>
          ) : (
            <span className="lt-hint">
              {stage === "issued" && "One number per seat, issued once when the event is published."}
              {stage === "checking" && "A quick look for bots before any money moves."}
              {stage === "held" && "This seat is yours for 10 minutes while you pay in rupiah."}
              {stage === "owned" && "Holder: you. The live code unlocks at door time."}
              {stage === "used" && "Scanned once. A second scan shows Already used."}
            </span>
          )}
        </div>
      </div>
    </m.figure>
  );
}
