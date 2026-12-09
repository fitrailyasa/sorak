"use client";

import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";

export function CodeCamera({ onCode }: { onCode: (code: string) => void | Promise<void> }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  const [on, setOn] = useState(false);
  const [holding, setHolding] = useState(false);
  const holdingRef = useRef(false);
  const [message, setMessage] = useState("");
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!on) return;
    let stop = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    let missing = 0;
    let last = "";
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMessage("This browser has no camera.");
        setOn(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
      } catch {
        if (!stop) {
          setMessage("Camera is blocked.");
          setOn(false);
        }
        return;
      }
      const video = videoRef.current;
      if (stop || !video) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      video.srcObject = stream;
      await video.play();
      timer = window.setInterval(() => {
        if (holdingRef.current || !context || video.readyState < 2) return;
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (!width || !height) return;
        canvas.width = width;
        canvas.height = height;
        context.drawImage(video, 0, 0, width, height);
        const frame = context.getImageData(0, 0, width, height);
        const found = jsQR(frame.data, width, height, { inversionAttempts: "dontInvert" });
        const text = found?.data.trim() ?? "";
        if (text.length < 6 || text.length > 600) {
          missing += 1;
          if (missing > 3) last = "";
          return;
        }
        missing = 0;
        if (text === last) return;
        last = text;
        const pending = onCodeRef.current(text);
        if (pending && typeof pending.then === "function") {
          holdingRef.current = true;
          setHolding(true);
          void pending.finally(() => {
            holdingRef.current = false;
            setHolding(false);
          });
        }
      }, 300);
    }

    void start();
    return () => {
      stop = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [on]);

  return (
    <div className="stack">
      <button type="button" className={on ? "ghost scan-toggle" : "scan-toggle"} onClick={() => { setMessage(""); setOn((current) => !current); }}>
        {on ? "Stop camera" : "Start camera"}
      </button>
      {on ? (
        <div className="scan-view" data-held={holding || undefined}>
          <video ref={videoRef} className={holding ? "scanner held" : "scanner"} muted playsInline autoPlay />
          <span className="scan-corners" aria-hidden="true" />
          <span className="scan-laser" aria-hidden="true" />
          <span className="scan-tag" aria-hidden="true">{holding ? "Reading…" : "Point at the ticket QR"}</span>
        </div>
      ) : null}
      {message ? <p className="banner">{message}</p> : null}
    </div>
  );
}
