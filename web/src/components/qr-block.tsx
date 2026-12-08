"use client";

import { LockIcon, XIcon } from "lucide-react";
import QRCode from "qrcode";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";

import { Countdown, useCountdown } from "@/components/fan/countdown";
import { when } from "@/lib/format";

const SLICE_MS = 30_000;

/** The live door QR. Only this renders img.qr; locked and used states draw a ghost instead. */
export function QrBlock({ value }: { value: string }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    let cancel = false;
    QRCode.toDataURL(value, { margin: 1, width: 512, errorCorrectionLevel: "M", color: { dark: "#090d16", light: "#ffffff" } })
      .then((url) => {
        if (!cancel) setSrc(url);
      })
      .catch(() => {
        if (!cancel) setSrc("");
      });
    return () => {
      cancel = true;
    };
  }, [value]);

  if (!src) return <span className="qr-wait">Preparing the code…</span>;
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <m.img
        key={src}
        className="qr"
        src={src}
        alt=""
        draggable={false}
        onContextMenu={(event) => event.preventDefault()}
        initial={{ opacity: 0, scale: 0.94, filter: "blur(4px)" }}
        animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 1.03 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      />
    </AnimatePresence>
  );
}

/** A static, unscannable stand-in for locked and closed codes. */
function QrGhost() {
  return (
    <span className="qr-ghost" aria-hidden="true">
      {Array.from({ length: 49 }, (_, index) => (
        <i key={index} data-on={[0, 1, 2, 5, 6, 7, 8, 12, 13, 14, 17, 20, 22, 24, 25, 28, 30, 33, 35, 36, 40, 41, 42, 43, 46, 48].includes(index) || undefined} />
      ))}
    </span>
  );
}

/** Blurs the code while the page is hidden or not focused, so a background preview or a casual capture carries no live code. */
function useShielded() {
  const [shield, setShield] = useState(false);
  useEffect(() => {
    const sync = () => setShield(document.visibilityState !== "visible" || !document.hasFocus());
    sync();
    window.addEventListener("blur", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("blur", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return shield;
}

export function TicketCode({
  state,
  value,
  doorTime,
  expiresAt,
  compact = false,
  holder,
  fallback,
}: {
  state: "early" | "hidden" | "live" | "redeemed" | "past";
  value?: string | null;
  doorTime?: string;
  expiresAt?: string | null;
  compact?: boolean;
  /** Registered holder, printed in the moving watermark. */
  holder?: string;
  /** Six-digit backup code. */
  fallback?: string | null;
}) {
  const left = useCountdown(state === "live" ? expiresAt : null);
  const shield = useShielded();

  if (state === "hidden") return null;

  if (state === "live") {
    if (!value) return <div className={`qr-frame${compact ? " compact" : ""}`}><span className="qr-wait">Preparing the code…</span></div>;
    return (
      <div className={`qr-frame live${compact ? " compact" : ""}`} data-shield={shield || undefined}>
        <div className="qr-holo">
          <div className="qr-face">
            <QrBlock value={value} />
            <span className="qr-scanline" aria-hidden="true" />
            {shield ? <span className="qr-shield">Return to this tab to show the code</span> : null}
          </div>
          {holder ? (
            <span className="qr-watermark" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => (
                <span key={index}>{holder} · LIVE · </span>
              ))}
            </span>
          ) : null}
        </div>
        {compact ? null : (
          <div className="qr-meta">
            <Countdown left={left} span={SLICE_MS} label="New code in" size="sm" />
            <div>
              <p className="qr-meta-title">New code every 30 seconds</p>
              <p>A shared picture stops working at {when(expiresAt ?? "")}.</p>
              {fallback ? <p className="qr-fallback">Backup code <span className="num">{fallback.slice(0, 3)} {fallback.slice(3)}</span></p> : null}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (state === "early") {
    return (
      <div className={`qr-frame locked${compact ? " compact" : ""}`}>
        <div className="qr-face">
          <QrGhost />
          <span className="qr-mark" aria-hidden="true"><LockIcon /></span>
        </div>
        <p>The code appears at door time{doorTime ? `: ${when(doorTime)}` : ""}.</p>
      </div>
    );
  }

  return (
    <div className={`qr-frame dead${compact ? " compact" : ""}`}>
      <div className="qr-face">
        <QrGhost />
        <span className="qr-mark" aria-hidden="true"><XIcon /></span>
      </div>
      <p>{state === "redeemed" ? "Already used." : "This event has ended."}</p>
    </div>
  );
}
