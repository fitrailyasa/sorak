"use client";

import { useEffect, useState } from "react";

import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import { connectWallet, savedWallet, signTransfer } from "@/lib/wallet";
import type { HoldView } from "@/lib/types";

export default function CheckoutPage() {
  const [hold, setHold] = useState<HoldView | null>(null);
  const [error, setError] = useState("");
  const [holdId, setHoldId] = useState("");
  const [busy, setBusy] = useState(false);
  const [wallet, setWallet] = useState("");
  const [provider, setProvider] = useState<"wallet" | "midtrans" | "paymenku">("wallet");

  useEffect(() => {
    setWallet(savedWallet());
    api<{ paymentProvider?: string; paymentReady?: boolean }>("/api/settings/public")
      .then((body) => setProvider(body.paymentReady && body.paymentProvider === "paymenku" ? "paymenku" : body.paymentReady ? "midtrans" : "wallet"))
      .catch(() => setProvider("wallet"));
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("hold") ?? "";
    setHoldId(id);
    if (!id) {
      setError("Checkout not found.");
      return;
    }
    api<{ hold: HoldView }>(`/api/checkout/holds/${id}`)
      .then((body) => setHold(body.hold))
      .catch((caught) => {
        if (recoverAuth(caught, "/events") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, []);

  useEffect(() => {
    if (!holdId || provider === "wallet" || hold?.status !== "open") return;
    api<{ paid?: boolean }>(`/api/checkout/holds/${holdId}/confirm`, { method: "POST" })
      .then((body) => {
        if (body.paid) window.location.href = "/wallet";
      })
      .catch(() => undefined);
  }, [holdId, provider, hold?.status]);

  async function connect() {
    setError("");
    setBusy(true);
    try {
      setWallet(await connectWallet());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    const body = await api<{ paid?: boolean }>(`/api/checkout/holds/${holdId}/confirm`, { method: "POST" });
    if (body.paid) window.location.href = "/wallet";
    else setError("Payment is still pending.");
  }

  async function pay() {
    setError("");
    setBusy(true);
    try {
      const started = await api<{ provider: string; redirectUrl?: string; snapToken?: string; clientKey?: string; snapJsUrl?: string }>(`/api/checkout/holds/${holdId}/gateway`, {
        method: "POST",
        body: JSON.stringify({ origin: window.location.origin }),
      });
      if (started.provider === "paymenku" && started.redirectUrl) {
        window.location.href = started.redirectUrl;
        return;
      }
      if (started.provider === "midtrans" && started.snapToken && started.clientKey && started.snapJsUrl) {
        await loadSnap(started.snapJsUrl, started.clientKey);
        window.snap?.pay(started.snapToken, {
          onSuccess: () => { void finish().catch((caught) => setError(caught instanceof Error ? caught.message : "Failed.")); },
          onPending: () => { void finish().catch((caught) => setError(caught instanceof Error ? caught.message : "Failed.")); },
          onError: () => setError("The payment failed."),
          onClose: () => setBusy(false),
        });
        return;
      }
      const prepared = await api<{ treasury: string; lamports: number; blockhash: string }>(`/api/checkout/holds/${holdId}/payment`, {
        method: "POST",
        body: JSON.stringify({ publicKey: wallet }),
      });
      const transaction = await signTransfer(wallet, prepared.treasury, prepared.lamports, prepared.blockhash);
      await api(`/api/checkout/holds/${holdId}/pay`, {
        method: "POST",
        body: JSON.stringify({ publicKey: wallet, transaction }),
      });
      window.location.href = "/wallet";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  async function cancel() {
    await api(`/api/checkout/holds/${holdId}`, { method: "DELETE" });
    window.location.href = hold ? `/events/${hold.eventId}` : "/events";
  }

  if (!hold && !error) return <p>Loading…</p>;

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
          {provider === "wallet" ? (
            <>
              <p>Pay with Phantom. The ticket stays recorded in this site&apos;s wallet.</p>
              {wallet ? <p>Wallet {wallet}</p> : null}
            </>
          ) : (
            <p>{provider === "midtrans" ? "Pay with Midtrans." : "Pay with Paymenku."} The ticket is recorded after the gateway confirms the payment.</p>
          )}
          <div className="row">
            {provider !== "wallet" || wallet ? (
              <button type="button" onClick={() => void pay()} disabled={busy}>
                Pay
              </button>
            ) : (
              <button type="button" onClick={() => void connect()} disabled={busy}>
                Connect wallet
              </button>
            )}
            <button type="button" onClick={() => void cancel()} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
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
