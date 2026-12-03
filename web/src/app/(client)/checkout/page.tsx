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

  useEffect(() => {
    setWallet(savedWallet());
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

  async function pay() {
    setError("");
    setBusy(true);
    try {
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
    } finally {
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
          <p>Pay with Phantom. The ticket stays recorded in this site's wallet.</p>
          {wallet ? <p>Wallet {wallet}</p> : null}
          <div className="row">
            {wallet ? (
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
