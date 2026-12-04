"use client";

import { useEffect, useState } from "react";

import { rememberChoice } from "@/components/auth-fields";
import { publishAuth } from "@/components/auth-sync";
import { api } from "@/lib/api-client";

export default function VerifyPhonePage() {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ phone?: string }>("/api/auth/pending")
      .then((body) => {
        if (body.phone) setPhone(body.phone);
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, []);

  async function send() {
    setError("");
    setBusy(true);
    try {
      await api("/api/auth/phone/otp", { method: "POST", body: JSON.stringify({ phone }) });
      setSent(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setError("");
    setBusy(true);
    try {
      await api("/api/auth/phone/verify", { method: "POST", body: JSON.stringify({ phone, code, remember: rememberChoice() }) });
      publishAuth(true);
      window.location.href = "/events";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Verify phone</h1>
      <p>The email is verified. The phone number still needs a one-time code.</p>
      <label>
        Phone number
        <input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" maxLength={15} />
      </label>
      <button type="button" onClick={() => void send()} disabled={busy || phone.length < 10}>
        Send phone code
      </button>
      {sent ? <p>Code sent to {phone}. It is valid for 5 minutes.</p> : null}
      <label>
        Phone code
        <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" maxLength={6} />
      </label>
      <button type="button" onClick={() => void verify()} disabled={busy || code.length !== 6}>
        Finish
      </button>
      {error ? <p className="banner">{error}</p> : null}
    </div>
  );
}
