"use client";

import { useEffect, useRef, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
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
  const watching = useRef(false);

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
      })
      .catch((caught) => {
        if (recoverAuth(caught, "/events") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, []);

  useEffect(() => {
    if (!holdId || !ready || hold?.status !== "open") return;
    if (window.sessionStorage.getItem(payingKey(holdId)) !== "1") return;
    void watch(holdId);
  }, [holdId, ready, hold?.status]);

  async function watch(id: string) {
    if (watching.current) return;
    watching.current = true;
    setConfirming(true);
    setBusy(false);
    setError("");
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          const body = await api<{ paid?: boolean }>(`/api/checkout/holds/${id}/confirm`, { method: "POST" });
          if (body.paid) {
            window.sessionStorage.removeItem(payingKey(id));
            window.location.replace("/my-tickets");
            return;
          }
        } catch (caught) {
          const message = caught instanceof Error ? caught.message : "";
          if (!message.includes("Too many attempts")) throw caught;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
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
      const started = await api<{ provider: string; redirectUrl?: string; snapToken?: string; clientKey?: string; snapJsUrl?: string }>(`/api/checkout/holds/${holdId}/gateway`, {
        method: "POST",
        body: JSON.stringify({ origin: window.location.origin }),
      });
      window.sessionStorage.setItem(payingKey(holdId), "1");
      if (started.provider === "paymenku" && started.redirectUrl) {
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
    await api(`/api/checkout/holds/${holdId}`, { method: "DELETE" });
    window.location.href = hold ? `/events/${hold.eventId}` : "/events";
  }

  if (!hold && !error) return <ClientLoading cards={false} />;

  const label = provider === "paymenku" ? "Paymenku" : "Midtrans";

  return (
    <div className="stack">
      <h1>Pay</h1>
      {hold ? (
        <section className="card">
          <p>{hold.eventName}</p>
          <p>
            {hold.className} · {hold.quantity} tickets
          </p>
          <p>Numbers: {hold.ticketNumbers.join(", ")}</p>
          <p>Total {idr(hold.amount)}</p>
          <p>Valid until {when(hold.expiresAt)}</p>
          <p>Status {hold.status}</p>
        </section>
      ) : null}
      {error ? <p className="banner">{error}</p> : null}
      {hold?.status === "open" ? (
        <div className="stack">
          {confirming ? (
            <p>Confirming the payment…</p>
          ) : ready ? (
            <p>Pay {idr(hold.amount)} with {label}. The ticket is recorded after the gateway confirms the payment.</p>
          ) : (
            <p>Online payment is not configured.</p>
          )}
          <div className="row">
            <button type="button" onClick={() => void pay()} disabled={busy || confirming || !ready}>
              Pay
            </button>
            <button type="button" onClick={() => void cancel()} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function payingKey(holdId: string) {
  return `paying-${holdId}`;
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
