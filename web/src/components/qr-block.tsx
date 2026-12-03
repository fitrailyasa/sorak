"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function QrBlock({ value }: { value: string }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    let cancel = false;
    QRCode.toDataURL(value, { margin: 1, width: 220, errorCorrectionLevel: "M" })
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
  return <img className="qr" src={src} alt="" width={220} height={220} />;
}
