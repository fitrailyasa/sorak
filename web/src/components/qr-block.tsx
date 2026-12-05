"use client";

import { LockIcon, XIcon } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

import { when } from "@/lib/format";

export function QrBlock({ value }: { value: string }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    let cancel = false;
    QRCode.toDataURL(value, { margin: 1, width: 512, errorCorrectionLevel: "M" })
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

  if (!src) return <p>Preparing the code…</p>;
  return <img className="qr" src={src} alt="" />;
}

export function TicketCode({
  state,
  value,
  doorTime,
  expiresAt,
  compact = false,
}: {
  state: "early" | "hidden" | "live" | "redeemed" | "past";
  value?: string | null;
  doorTime?: string;
  expiresAt?: string | null;
  compact?: boolean;
}) {
  if (state === "hidden") return null;
  if (state === "live") {
    if (!value) return <p>Preparing the code…</p>;
    return (
      <div className="qr-frame">
        <QrBlock value={value} />
        {compact ? null : (
          <>
            <p>{value}</p>
            <p>This code changes every 30 seconds. A shared picture stops working at {when(expiresAt ?? "")}.</p>
          </>
        )}
      </div>
    );
  }
  if (state === "early") {
    return (
      <div className="qr-frame locked">
        <QrBlock value="LOCKED" />
        <span className="qr-mark" aria-hidden="true"><LockIcon /></span>
        <p>Locked until the doors open{doorTime ? ` at ${when(doorTime)}` : ""}.</p>
      </div>
    );
  }
  return (
    <div className="qr-frame dead">
      <QrBlock value="CLOSED" />
      <span className="qr-mark" aria-hidden="true"><XIcon /></span>
      <p>{state === "redeemed" ? "Already used." : "This event has ended."}</p>
    </div>
  );
}
