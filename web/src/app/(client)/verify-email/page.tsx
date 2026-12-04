"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { rememberChoice } from "@/components/auth-fields";
import { publishAuth } from "@/components/auth-sync";
import { api } from "@/lib/api-client";

export default function VerifyEmailPage() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("email") ?? "";
    setEmail(value);
    if (!value.includes("@")) return;
    api("/api/auth/email/signup", { method: "POST", body: JSON.stringify({ email: value }) })
      .then(() => setSent(true))
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, []);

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
    <div className="stack">
      <h1>Verify email</h1>
      <p>Enter the code from the registration email. It is valid for 5 minutes.</p>
      <label>
        Email
        <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} />
      </label>
      {sent ? <p>Code sent to {email}.</p> : null}
      <label>
        Email code
        <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" maxLength={6} />
      </label>
      <button type="button" onClick={() => void verify()} disabled={busy || !email.includes("@") || code.length !== 6}>
        Continue
      </button>
      {error ? <p className="banner">{error}</p> : null}
      <p>
        <Link href="/login">Login</Link>
      </p>
    </div>
  );
}
