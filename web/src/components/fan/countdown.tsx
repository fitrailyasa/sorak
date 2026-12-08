"use client";

import { useEffect, useState } from "react";

/** Milliseconds left until `until`, ticking every 250 ms. Null before mount. */
export function useCountdown(until: string | null | undefined) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const end = until ? Date.parse(until) : NaN;
  if (now === null || !Number.isFinite(end)) return null;
  return Math.max(0, end - now);
}

export function clock(ms: number) {
  const total = Math.ceil(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Ring timer. `span` is the full window in ms (10 minutes for a hold, 30 seconds for a door code). */
export function Countdown({ left, span, label, size = "md", tone = "volt" }: { left: number | null; span: number; label: string; size?: "sm" | "md" | "lg"; tone?: "volt" | "light" }) {
  const r = 26;
  const ring = 2 * Math.PI * r;
  const ratio = left === null ? 1 : Math.max(0, Math.min(1, left / span));
  const urgent = left !== null && left <= Math.min(60_000, span * 0.2);
  const text = left === null ? "--:--" : span <= 60_000 ? String(Math.ceil(left / 1000)).padStart(2, "0") : clock(left);
  return (
    <div className={`cd cd-${size} cd-${tone}`} data-urgent={urgent || undefined} role="timer" aria-label={`${label}: ${text}`}>
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r={r} className="cd-bg" />
        <circle cx="30" cy="30" r={r} className="cd-fg" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - ratio) }} />
      </svg>
      <span className="cd-text num" aria-hidden="true">{text}</span>
    </div>
  );
}
