"use client";

import QRCode from "qrcode";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { Tight } from "@/components/landing/tight";
import { tap } from "@/components/motion/press";
import { fallbackCode, timeSlice } from "@/lib/format";

const SLICE_MS = 30_000;
const NUMBER = "SRK-1001";
const RING = 2 * Math.PI * 26;

type Result = "admit" | "used" | "expired" | "invalid";

const RESULTS: Record<Result, { word: string; why: string; tone: "ok" | "warn" | "bad" }> = {
  admit: { word: "Admit", why: "Live code, ticket owned, first scan, inside the door window. Gate staff see the registered name and class.", tone: "ok" },
  used: { word: "Already used", why: "This ticket was admitted before. Even with a fresh code, a second scan never lets anyone in.", tone: "warn" },
  expired: { word: "Code expired", why: "The code is from an earlier 30-second window. A screenshot passed around the group chat stops working within seconds.", tone: "bad" },
  invalid: { word: "Not valid", why: "Tickets listed for resale have no live code, so the seller cannot walk in with them.", tone: "bad" },
};

const ACTIONS: { key: "live" | "shot" | "listed"; label: string }[] = [
  { key: "live", label: "Scan the live code" },
  { key: "shot", label: "Scan a screenshot" },
  { key: "listed", label: "Scan a listed ticket" },
];

function useNow() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** An interactive gate: a phone with the live 30-second QR, and a scanner that returns one of the four results. */
export function ScanSim() {
  const reduce = useReducedMotion();
  const now = useNow();
  const slice = now === null ? null : timeSlice(now);
  const left = now === null ? SLICE_MS : SLICE_MS - (now % SLICE_MS);
  const [qr, setQr] = useState("");
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const admitted = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (slice === null) return;
    let cancel = false;
    QRCode.toDataURL(`DEMO.${NUMBER}.${slice}`, { margin: 0, width: 360, errorCorrectionLevel: "M", color: { dark: "#090D16", light: "#ffffff" } })
      .then((url) => {
        if (!cancel) setQr(url);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [slice]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function scan(kind: "live" | "shot" | "listed") {
    if (scanning) return;
    setScanning(true);
    setResult(null);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      let next: Result;
      if (kind === "shot") next = "expired";
      else if (kind === "listed") next = "invalid";
      else if (admitted.current) next = "used";
      else {
        next = "admit";
        admitted.current = true;
      }
      setResult(next);
      setScanning(false);
    }, reduce ? 150 : 1100);
  }

  function reset() {
    admitted.current = false;
    setResult(null);
  }

  const code = slice === null ? "------" : fallbackCode(NUMBER, slice);
  const seconds = Math.ceil(left / 1000);
  const current = result ? RESULTS[result] : null;

  return (
    <section className="lp-sec lp-dark" id="gate" aria-labelledby="gate-title">
      <div className="lp-wrap">
        <div className="lp-head">
          <p className="lp-kicker"><span className="num">04</span> At the gate</p>
          <h2 id="gate-title" className="lp-h2"><Tight text="Try the 30-second QR." /></h2>
          <p className="lp-sub">The code on a fan&apos;s phone appears when the doors open and changes every 30 seconds. Scan it, then try to cheat it.</p>
        </div>
        <div className="lp-scan">
          <div className="lp-phone" aria-label={`Sample ticket ${NUMBER} with a live code`}>
            <span className="lp-phone-island" aria-hidden="true" />
            <div className="lp-phone-screen">
              <div className="lp-phone-top">
                <span>Jakarta Soundfest</span>
                <span className="lp-live"><i aria-hidden="true" />Doors open</span>
              </div>
              <div className="lp-phone-qr" data-scan={scanning || undefined} data-used={result === "admit" || result === "used" || undefined}>
                <AnimatePresence mode="popLayout" initial={false}>
                  {qr ? <m.img key={slice ?? "qr"} src={qr} alt="" initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.04 }} transition={{ duration: 0.3 }} /> : null}
                </AnimatePresence>
                <AnimatePresence>
                  {scanning ? (
                    <m.span key="laser" className="lp-laser" aria-hidden="true" initial={{ top: "0%" }} animate={{ top: ["0%", "100%", "0%"] }} exit={{ opacity: 0 }} transition={{ duration: 1.1, ease: "easeInOut" }} />
                  ) : null}
                </AnimatePresence>
                <span className="lp-corners" aria-hidden="true" />
              </div>
              <div className="lp-phone-row">
                <div>
                  <span className="lp-phone-label">Ticket</span>
                  <span className="num lp-phone-val">{NUMBER}</span>
                </div>
                <div className="lp-phone-ring">
                  <svg viewBox="0 0 60 60" aria-hidden="true">
                    <circle cx="30" cy="30" r="26" className="lp-ring-bg" />
                    <circle cx="30" cy="30" r="26" className="lp-ring" style={{ strokeDasharray: RING, strokeDashoffset: RING * (1 - left / SLICE_MS) }} />
                  </svg>
                  <span className="num" aria-label={`New code in ${seconds} seconds`}>{String(seconds).padStart(2, "0")}</span>
                </div>
              </div>
              <div className="lp-phone-code">
                <span className="lp-phone-label">Backup code</span>
                <span className="num lp-phone-digits" aria-live="off">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <m.span key={code} initial={{ y: "70%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-70%", opacity: 0 }} transition={{ duration: 0.3 }}>
                      {code.slice(0, 3)} {code.slice(3)}
                    </m.span>
                  </AnimatePresence>
                </span>
              </div>
            </div>
          </div>

          <div className="lp-scanner">
            <div className="lp-scanner-actions">
              {ACTIONS.map((action) => (
                <m.button key={action.key} type="button" className="lp-scan-btn" onClick={() => scan(action.key)} disabled={scanning} {...tap}>
                  {action.label}
                </m.button>
              ))}
              <m.button type="button" className="lp-scan-btn ghost" onClick={reset} {...tap}>Reset</m.button>
            </div>
            <div className="lp-result" data-tone={current?.tone} role="status" aria-live="polite">
              <AnimatePresence mode="wait" initial={false}>
                {scanning ? (
                  <m.div key="busy" className="lp-result-in" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <p className="lp-result-word muted">Scanning…</p>
                  </m.div>
                ) : current ? (
                  <m.div key={result} className="lp-result-in" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ type: "spring", bounce: 0.25, visualDuration: 0.35 }}>
                    <p className="lp-result-word">{current.word}</p>
                    <p className="lp-result-why">{current.why}</p>
                  </m.div>
                ) : (
                  <m.div key="idle" className="lp-result-in" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <p className="lp-result-word muted">Ready</p>
                    <p className="lp-result-why">Pick a scan. Then scan the live code twice to see what a second entry gets.</p>
                  </m.div>
                )}
              </AnimatePresence>
            </div>
            <ul className="lp-legend" aria-label="The four results">
              {(Object.keys(RESULTS) as Result[]).map((key) => (
                <li key={key} data-active={result === key || undefined}>{RESULTS[key].word}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
