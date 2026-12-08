"use client";

import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";

import { rememberChoice } from "@/components/auth-fields";
import { publishAuth } from "@/components/auth-sync";
import { AuthShell } from "@/components/fan/auth-shell";
import { tap } from "@/components/motion/press";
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
    <AuthShell kicker="Almost there" step="Last step" title="Verify phone" intro="The email is verified. The phone number still needs a one-time code." slogan={["One code.", "One fan."]}>
      <div className="auth-fields">
        <label>
          Phone number
          <input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" maxLength={15} />
        </label>
        <m.button type="button" className="ghost" onClick={() => void send()} disabled={busy || phone.length < 10} {...tap}>
          {sent ? "Send the code again" : "Send phone code"}
        </m.button>
        <AnimatePresence>
          {sent ? (
            <m.p key="sent" className="auth-sent" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              Code sent to {phone}. It is valid for 5 minutes.
            </m.p>
          ) : null}
        </AnimatePresence>
        <label>
          Phone code
          <input className="otp" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" />
        </label>
        <m.button type="button" className="auth-submit" onClick={() => void verify()} disabled={busy || code.length !== 6} {...tap}>
          Finish
        </m.button>
        {error ? <p className="banner">{error}</p> : null}
      </div>
    </AuthShell>
  );
}
