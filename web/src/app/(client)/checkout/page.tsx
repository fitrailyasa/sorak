"use client";

import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { Countdown, useCountdown } from "@/components/fan/countdown";
import { tap } from "@/components/motion/press";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { HoldView } from "@/lib/types";

export default function CheckoutPage() {
  const [hold, setHold] = useState<HoldView | null>(null);
  const [error, setError] = useState("");
  const [holdId, setHoldId] = useState("");
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<"midtrans" | "paymenku" | "">("");
  const [ready, setReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [instructions, setInstructions] = useState<PayInstructions | null>(null);
  const watching = useRef(false);
  const left = useCountdown(hold?.expiresAt);
  const expired = hold?.status === "open" && left === 0;

  useEffect(() => {
    api<{ paymentProvider?: string; paymentReady?: boolean }>("/api/settings/public")
      .then((body) => {
        setReady(Boolean(body.paymentReady));
        setProvider(body.paymentProvider === "paymenku" ? "paymenku" : "midtrans");
      })
      .catch(() => setReady(false));
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("hold") ?? "";
    setHoldId(id);
    if (!id) {
      setError("Checkout not found.");
      return;
    }
    api<{ hold: HoldView }>(`/api/checkout/holds/${id}`)
      .then((body) => {
        if (body.hold.status === "paid" || body.hold.status === "confirming") {
          window.location.replace("/my-tickets");
          return;
        }
        setHold(body.hold);
        setInstructions(readInstructions(id));
      })
      .catch((caught) => {
        if (recoverAuth(caught, "/events") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, []);

  useEffect(() => {
    if (!holdId || !ready || hold?.status !== "open") return;
    if (window.sessionStorage.getItem(payingKey(holdId)) !== "1") return;
    const saved = readInstructions(holdId);
    if (saved) setInstructions(saved);
    void watch(holdId, saved ? Date.now() + 9 * 60_000 : undefined);
  }, [holdId, ready, hold?.status]);

  async function watch(id: string, deadline = Date.now() + 20_000) {
    if (watching.current) return;
    watching.current = true;
    setConfirming(true);
    setBusy(false);
    setError("");
    try {
      while (Date.now() < deadline) {
        try {
          const body = await api<{ paid?: boolean }>(`/api/checkout/holds/${id}/confirm`, { method: "POST" });
          if (body.paid) {
            window.sessionStorage.removeItem(payingKey(id));
            window.sessionStorage.removeItem(instructionKey(id));
            window.location.replace("/my-tickets");
            return;
          }
        } catch (caught) {
          const message = caught instanceof Error ? caught.message : "";
          if (!message.includes("Too many attempts")) throw caught;
        }
        const pause = deadline - Date.now() > 30_000 ? 3000 : 1000;
        await new Promise((resolve) => window.setTimeout(resolve, pause));
      }
      setError("Payment is still pending. The ticket shows on My tickets after the gateway confirms it.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      watching.current = false;
      setConfirming(false);
    }
  }

  async function pay() {
    setError("");
    setBusy(true);
    try {
      const started = await api<{ provider: string; redirectUrl?: string; snapToken?: string; clientKey?: string; snapJsUrl?: string; instructions?: PayInstructions }>(`/api/checkout/holds/${holdId}/gateway`, {
        method: "POST",
        body: JSON.stringify({ origin: window.location.origin }),
      });
      window.sessionStorage.setItem(payingKey(holdId), "1");
      if (started.instructions && (started.instructions.lines?.length || started.instructions.qrUrl)) {
        const next = {
          lines: Array.isArray(started.instructions.lines) ? started.instructions.lines : [],
          qrUrl: started.instructions.qrUrl,
          expiresAt: started.instructions.expiresAt,
        };
        window.sessionStorage.setItem(instructionKey(holdId), JSON.stringify(next));
        setInstructions(next);
        void watch(holdId, Date.now() + 9 * 60_000);
        return;
      }
      if (started.redirectUrl) {
        window.location.href = started.redirectUrl;
        return;
      }
      if (started.provider === "midtrans" && started.snapToken && started.clientKey && started.snapJsUrl) {
        await loadSnap(started.snapJsUrl, started.clientKey);
        window.snap?.pay(started.snapToken, {
          onSuccess: () => { void watch(holdId); },
          onPending: () => { void watch(holdId); },
          onError: () => { setError("The payment failed."); setBusy(false); },
          onClose: () => { void watch(holdId); },
        });
        return;
      }
      setError("Online payment is not configured.");
      setBusy(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  async function cancel() {
    window.sessionStorage.removeItem(payingKey(holdId));
    window.sessionStorage.removeItem(instructionKey(holdId));
    await api(`/api/checkout/holds/${holdId}`, { method: "DELETE" });
    window.location.href = hold ? `/events/${hold.eventId}` : "/events";
  }

  if (!hold && !error) return <ClientLoading cards={false} />;

  const label = provider === "paymenku" ? "Paymenku" : "Midtrans";

  return (
    <div className="fan-page co">
      <header className="fan-head">
        <ol className="co-steps" aria-label="Checkout progress">
          <li data-done>Quick check</li>
          <li data-done>Seats held</li>
          <li data-current>Pay</li>
          <li>My tickets</li>
        </ol>
        <h1>Pay</h1>
        <p className="fan-lead">Your seats are held while you pay in rupiah. The ticket is recorded after the gateway confirms the payment.</p>
      </header>

      <div className="co-grid">
        {hold ? (
          <m.section className="stub co-stub" initial={{ opacity: 0, y: 24, rotate: -1 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} aria-label="Order summary">
            <div className="stub-main">
              <p className="fan-kicker">Order summary</p>
              <h2 className="stub-title">{hold.eventName}</h2>
              <p className="fan-muted">
                {hold.className} · {hold.quantity} tickets
              </p>
              <div className="co-numbers">
                <span className="stub-label">Numbers</span>
                <ul>
                  {hold.ticketNumbers.map((number, index) => (
                    <m.li key={number} className="num" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.3 + index * 0.06, type: "spring", bounce: 0.3 }}>{number}</m.li>
                  ))}
                </ul>
              </div>
              <p className="co-status">Status <span className="pill">{hold.status}</span></p>
            </div>
            <div className="stub-tear" aria-hidden="true" />
            <div className="stub-side co-side">
              <Countdown left={hold.status === "open" ? left : 0} span={HOLD_MS} label="Seats held for" size="lg" />
              <p className="co-held">{expired ? "Hold ended" : "Seats held for you"}</p>
              <p className="fan-muted">Valid until <span className="num">{when(hold.expiresAt)}</span></p>
            </div>
            <div className="co-total-row">
              {hold.platformFee ? <p className="fan-muted">Ticket price {idr(hold.amount)} · Sorak fee {idr(hold.platformFee)}</p> : null}
              <p className="co-total">Total {idr(hold.total ?? hold.amount)}</p>
            </div>
          </m.section>
        ) : null}

        <div className="co-pay">
          <AnimatePresence>
            {error ? <m.p key="err" className="banner" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{error}</m.p> : null}
          </AnimatePresence>
          {hold?.status === "open" ? (
            <div className="card co-card">
              {instructions ? <PayDetails amount={hold.total ?? hold.amount} instructions={instructions} /> : null}
              {expired ? (
                <p>The hold has ended and these seats are back on sale. You can start again from the event page.</p>
              ) : confirming ? (
                <p className="co-confirm"><span className="spinner" aria-hidden="true" />Confirming the payment…</p>
              ) : instructions ? null : ready ? (
                <p>Pay <span className="num">{idr(hold.total ?? hold.amount)}</span> with {label}. The ticket is recorded after the gateway confirms the payment.</p>
              ) : (
                <p>Online payment is not configured.</p>
              )}
              <div className="row co-actions">
                {instructions ? null : (
                  <m.button type="button" className="co-pay-btn" onClick={() => void pay()} disabled={busy || confirming || !ready || expired} {...tap}>
                    Pay
                  </m.button>
                )}
                <m.button type="button" className="ghost" onClick={() => void cancel()} disabled={busy} {...tap}>
                  Cancel
                </m.button>
              </div>
              <ul className="evd-assure">
                <li>{instructions ? "The ticket is recorded only after the bank confirms this transfer." : `No charge happens before you confirm with ${label}.`}</li>
                <li>If payment fails, nothing is assigned and you can try again.</li>
              </ul>
            </div>
          ) : null}
          {hold && hold.status !== "open" ? (
            <p className="fan-muted">This checkout is {hold.status}. <Link href={`/events/${hold.eventId}`}>Back to the event</Link></p>
          ) : null}
          {!hold && error ? <p><Link href="/events">Browse events</Link></p> : null}
        </div>
      </div>
    </div>
  );
}

const HOLD_MS = 10 * 60_000;

function payingKey(holdId: string) {
  return `paying-${holdId}`;
}

type PayLine = { label: string; value: string };
type PayInstructions = { lines: PayLine[]; qrUrl?: string; expiresAt?: string };

function instructionKey(holdId: string) {
  return `pay-instructions-${holdId}`;
}

function readInstructions(holdId: string): PayInstructions | null {
  try {
    const raw = window.sessionStorage.getItem(instructionKey(holdId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PayInstructions;
    const lines = Array.isArray(parsed.lines) ? parsed.lines.filter((line) => line && line.label && line.value) : [];
    if (!lines.length && !parsed.qrUrl) return null;
    return { lines, qrUrl: parsed.qrUrl, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function PayDetails({ amount, instructions }: { amount: number; instructions: PayInstructions }) {
  return (
    <div className="co-instructions">
      {instructions.qrUrl ? <img className="co-qr" src={instructions.qrUrl} alt="Payment QR code" /> : null}
      <dl>
        {instructions.lines.map((line) => (
          <div key={`${line.label}-${line.value}`}>
            <dt>{line.label}</dt>
            <dd className="num">{line.value}</dd>
          </div>
        ))}
      </dl>
      <p>Transfer <span className="num">{idr(amount)}</span> with these details. This page keeps the seats and records the ticket after the bank confirms it.</p>
    </div>
  );
}

function loadSnap(url: string, clientKey: string) {
  return new Promise<void>((resolve, reject) => {
    if (window.snap) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = url;
    script.setAttribute("data-client-key", clientKey);
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("The payment page could not be opened."));
    document.body.appendChild(script);
  });
}

declare global {
  interface Window {
    snap?: { pay: (token: string, options: { onSuccess?: () => void; onPending?: () => void; onError?: () => void; onClose?: () => void }) => void };
  }
}
