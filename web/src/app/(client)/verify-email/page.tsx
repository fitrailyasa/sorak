"use client";

import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";

import { rememberChoice } from "@/components/auth-fields";
import { publishAuth } from "@/components/auth-sync";
import { AuthShell } from "@/components/fan/auth-shell";
import { tap } from "@/components/motion/press";
import { api } from "@/lib/api-client";

export default function VerifyEmailPage() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const value = params.get("email") ?? "";
    setEmail(value);
    if (!value.includes("@")) return;
    if (params.get("sent") === "1") {
      setSent(true);
      return;
    }
    let cancel = false;
    api("/api/auth/email/signup", { method: "POST", body: JSON.stringify({ email: value }) })
      .then(() => {
        if (!cancel) setSent(true);
      })
      .catch((caught: unknown) => {
        if (!cancel) setError(caught instanceof Error ? caught.message : "Failed.");
      });
    return () => {
      cancel = true;
    };
  }, []);

  async function resend() {
    setError("");
    setBusy(true);
    try {
      await api("/api/auth/email/signup", { method: "POST", body: JSON.stringify({ email }) });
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
      const body = await api<{ needPhone?: boolean }>("/api/auth/email/verify", { method: "POST", body: JSON.stringify({ email, code, remember: rememberChoice() }) });
      if (body.needPhone) {
        window.location.href = "/verify-phone";
        return;
      }
      publishAuth(true);
      window.location.href = "/events";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  return (
    <AuthShell kicker="Check your inbox" step="Step 2 of 2" title="Verify email" intro="Enter the code from the registration email. It is valid for 5 minutes." slogan={["One code.", "One fan."]}>
      <form
        className="auth-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && email.includes("@") && code.length === 6) void verify();
        }}
      >
        <label>
          Email
          <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} />
        </label>
        <AnimatePresence>
          {sent ? (
            <m.p key="sent" className="auth-sent" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              Code sent to {email}. It is valid for 5 minutes.
            </m.p>
          ) : null}
        </AnimatePresence>
        <m.button type="button" className="ghost" onClick={() => void resend()} disabled={busy || !email.includes("@")} {...tap}>
          Send the code again
        </m.button>
        <label>
          Email code
          <input className="otp" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" />
        </label>
        <m.button type="submit" className="auth-submit" disabled={busy || !email.includes("@") || code.length !== 6} {...tap}>
          {busy ? "Checking…" : "Continue"}
        </m.button>
        {error ? <p className="banner">{error}</p> : null}
      </form>
      <p className="auth-switch">
        <Link href="/login">Login</Link>
      </p>
    </AuthShell>
  );
}
