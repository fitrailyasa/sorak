"use client";

import QRCode from "qrcode";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

import { Tight } from "@/components/landing/tight";
import { ElasticGallery, type ElasticItem } from "@/components/ui/elastic-gallery";
import { fallbackCode, idr, maxResale, timeSlice } from "@/lib/format";

/* Sample data, the same ticket the rest of the landing uses. */
const TICKET = { number: "SRK-1001", event: "Jakarta Soundfest", cls: "VIP Festival", face: 850_000, cap: 110 };
const HOLD_MS = 10 * 60_000;
const SLICE_MS = 30_000;

/** Ticks every second while `on`; returns ms since the panel opened. */
function useElapsed(on: boolean) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!on) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => setElapsed(Date.now() - start), 250);
    return () => window.clearInterval(id);
  }, [on]);
  return elapsed;
}

function useNow() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Shared frame: the sim sits centred in the upper part of the panel, dimmed and blurred while the panel is closed. */
function Stage({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <div className="hw-stage" data-active={active || undefined}>
      <div className="hw-glow" aria-hidden="true" />
      <div className="hw-sim">{children}</div>
    </div>
  );
}

/* 01 · Log in */
function LoginSim({ active }: { active: boolean }) {
  const t = useElapsed(active);
  const checks = [
    { label: "Email verified", at: 400 },
    { label: "Phone verified", at: 900 },
    { label: "One account per fan", at: 1400 },
  ];
  return (
    <Stage active={active}>
      <div className="hw-card">
        <div className="hw-card-top">
          <span className="hw-avatar" aria-hidden="true">PF</span>
          <div>
            <p className="hw-strong">Play Fan</p>
            <p className="hw-mono hw-dim">p•••@mail.com</p>
          </div>
          <span className="hw-live"><i />Active</span>
        </div>
        <div className="hw-perf" aria-hidden="true" />
        <p className="hw-badge">VERIFIED FAN · 1 ACCOUNT</p>
        <ul className="hw-checks">
          {checks.map((item) => {
            const done = !active || t >= item.at;
            return (
              <li key={item.label} data-done={done || undefined}>
                <span className="hw-tick" aria-hidden="true" />
                {item.label}
              </li>
            );
          })}
        </ul>
      </div>
    </Stage>
  );
}

/* 02 · Quick check: allow, step-up, or limit. The check still runs. */
function CheckSim({ active }: { active: boolean }) {
  const t = useElapsed(active);
  const lanes = [
    { key: "ALLOW", share: 92, note: "Straight to checkout" },
    { key: "STEP-UP", share: 6, note: "One quick extra check" },
    { key: "LIMIT", share: 2, note: "A smaller quantity" },
  ];
  const pulse = Math.floor(t / 1400) % 6;
  const lit = pulse === 4 ? 1 : pulse === 5 ? 2 : 0;
  return (
    <Stage active={active}>
      <div className="hw-card">
        <p className="hw-mono hw-dim">CHECK BEFORE PAYMENT · AUTOMATIC</p>
        <div className="hw-attempt">
          <span className="hw-mono">Attempt #{String(1042 + Math.floor(t / 1400)).padStart(4, "0")}</span>
          <span className="hw-scan" aria-hidden="true" />
        </div>
        <ul className="hw-lanes">
          {lanes.map((lane, index) => (
            <li key={lane.key} data-lit={(active && lit === index) || undefined}>
              <div className="hw-lane-head">
                <span className="hw-mono hw-strong">{lane.key}</span>
                <span className="hw-mono hw-dim">{lane.share}%</span>
              </div>
              <span className="hw-bar"><m.i initial={{ width: 0 }} animate={{ width: active ? `${Math.max(lane.share, 4)}%` : "0%" }} transition={{ duration: 0.9, delay: 0.2 + index * 0.12, ease: [0.22, 1, 0.36, 1] }} /></span>
              <span className="hw-dim hw-small">{lane.note}</span>
            </li>
          ))}
        </ul>
        <p className="hw-note">A check is never an accusation.</p>
      </div>
    </Stage>
  );
}

/* 03 · Pay in rupiah: the seat is held for 10:00 */
function HoldSim({ active }: { active: boolean }) {
  const t = useElapsed(active);
  const left = HOLD_MS - (t % HOLD_MS);
  const total = Math.ceil(left / 1000);
  const text = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  const ring = 2 * Math.PI * 34;
  return (
    <Stage active={active}>
      <div className="hw-card hw-card-row">
        <div className="hw-hold">
          <svg viewBox="0 0 80 80" aria-hidden="true">
            <circle cx="40" cy="40" r="34" className="hw-ring-bg" />
            <circle cx="40" cy="40" r="34" className="hw-ring" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - left / HOLD_MS) }} />
          </svg>
          <span className="hw-mono hw-clock" role="timer" aria-label={`Seat held for ${text}`}>{text}</span>
        </div>
        <div className="hw-bill">
          <p className="hw-mono hw-dim">SEATS HELD FOR YOU</p>
          <p className="hw-strong">{TICKET.cls} × 1</p>
          <div className="hw-perf" aria-hidden="true" />
          <p className="hw-mono hw-dim">TOTAL</p>
          <p className="hw-mono hw-total">{idr(TICKET.face)}</p>
          <span className="hw-pay">Pay in rupiah</span>
        </div>
      </div>
    </Stage>
  );
}

/* 04 · Ticket in wallet: the stub and its resale cap */
function WalletSim({ active }: { active: boolean }) {
  const cap = maxResale(TICKET.face, TICKET.cap);
  return (
    <Stage active={active}>
      <div className="hw-stub">
        <div className="hw-stub-main">
          <p className="hw-mono hw-volt">sorak · ADMIT ONE</p>
          <p className="hw-event">{TICKET.event}</p>
          <p className="hw-dim hw-small">{TICKET.cls} · Gate A</p>
          <div className="hw-stub-facts">
            <div><span className="hw-mono hw-dim">TICKET</span><b className="hw-mono hw-volt">{TICKET.number}</b></div>
            <div><span className="hw-mono hw-dim">FACE</span><b className="hw-mono">{idr(TICKET.face)}</b></div>
          </div>
        </div>
        <div className="hw-stub-tear" aria-hidden="true" />
        <div className="hw-stub-cap">
          <p className="hw-mono hw-dim">110% RESALE CAP</p>
          <span className="hw-meter">
            <m.i initial={{ width: 0 }} animate={{ width: active ? `${100 / 1.1}%` : "0%" }} transition={{ duration: 1, ease: [0.22, 1, 0.36, 1], delay: 0.25 }} />
            <span className="hw-meter-cap" aria-hidden="true" />
          </span>
          <p className="hw-small"><span className="hw-dim">Highest resale</span> <b className="hw-mono">{idr(cap)}</b></p>
        </div>
      </div>
    </Stage>
  );
}

/* 05 · Live 30s QR at the gate */
function QrSim({ active }: { active: boolean }) {
  const now = useNow();
  const slice = now === null ? null : timeSlice(now);
  const left = now === null ? SLICE_MS : SLICE_MS - (now % SLICE_MS);
  const [qr, setQr] = useState("");
  const ring = 2 * Math.PI * 20;

  useEffect(() => {
    if (slice === null) return;
    let cancel = false;
    QRCode.toDataURL(`DEMO.${TICKET.number}.${slice}`, { margin: 0, width: 300, errorCorrectionLevel: "M", color: { dark: "#090d16", light: "#ffffff" } })
      .then((url) => {
        if (!cancel) setQr(url);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [slice]);

  const code = slice === null ? "------" : fallbackCode(TICKET.number, slice);
  return (
    <Stage active={active}>
      <div className="hw-card hw-card-row">
        <div className="hw-qr">
          <AnimatePresence mode="popLayout" initial={false}>
            {qr ? <m.img key={slice ?? "qr"} src={qr} alt="" initial={{ opacity: 0, rotateY: -90 }} animate={{ opacity: 1, rotateY: 0 }} exit={{ opacity: 0, rotateY: 90 }} transition={{ duration: 0.45 }} /> : null}
          </AnimatePresence>
          <span className="hw-qr-scan" aria-hidden="true" />
        </div>
        <div className="hw-qr-side">
          <p className="hw-mono hw-dim">DOORS OPEN</p>
          <p className="hw-mono hw-code">{code.slice(0, 3)} {code.slice(3)}</p>
          <div className="hw-timer">
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <circle cx="24" cy="24" r="20" className="hw-ring-bg" />
              <circle cx="24" cy="24" r="20" className="hw-ring" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - left / SLICE_MS) }} />
            </svg>
            <span className="hw-small">New code in <b className="hw-mono">{String(Math.ceil(left / 1000)).padStart(2, "0")}s</b></span>
          </div>
          <p className="hw-small hw-dim">One scan admits. A screenshot expires.</p>
        </div>
      </div>
    </Stage>
  );
}

const STEPS: ElasticItem[] = [
  {
    id: "01",
    title: "Log in",
    category: "Account",
    body: "Register with your email and verify it once. The name you register is the name gate staff read when you walk in.",
    render: (active) => <LoginSim active={active} />,
  },
  {
    id: "02",
    title: "Quick check",
    category: "Before payment",
    body: "Every purchase attempt is checked before payment. Most fans go straight through. Some get one extra check or a smaller quantity. The score never closes the account.",
    render: (active) => <CheckSim active={active} />,
  },
  {
    id: "03",
    title: "Pay in Rupiah",
    category: "Checkout",
    tone: "volt",
    body: "Your seats are held for 10 minutes while you pay. If payment fails, nothing is assigned and you can try again.",
    render: (active) => <HoldSim active={active} />,
  },
  {
    id: "04",
    title: "Ticket in wallet",
    category: "My tickets",
    body: "The ticket lands in My tickets with its own number and history. Can't go? Resell on sorak, never above the cap.",
    render: (active) => <WalletSim active={active} />,
  },
  {
    id: "05",
    title: "Live 30s QR",
    category: "At the gate",
    body: "When the doors open, your QR and a 6-digit backup code change every 30 seconds. One scan admits you.",
    render: (active) => <QrSim active={active} />,
  },
];

export function HowItWorks() {
  const reduce = useReducedMotion();
  return (
    <section className="lp-sec lp-how-sec" id="how-it-works" aria-labelledby="how-title">
      <div className="lp-wrap">
        <div className="lp-head row">
          <div>
            <p className="lp-kicker"><span className="num">02</span> How it works</p>
            <h2 id="how-title" className="lp-h2"><Tight text="From drop to gate in five steps" /></h2>
          </div>
          <p className="lp-sub">Hover a panel (or tap it on a phone) to open that step. Each one is a live sample of the screen a fan sees.</p>
        </div>
        <m.div initial={reduce ? false : { opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>
          <ElasticGallery items={STEPS} defaultId="03" label="Five steps from drop to gate" />
        </m.div>
      </div>
    </section>
  );
}
