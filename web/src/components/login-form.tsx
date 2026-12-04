"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { publishAuth } from "@/components/auth-sync";
import { ApiError, api, safeNext } from "@/lib/api-client";

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [otp, setOtp] = useState(false);
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState("");
  const [needsVerify, setNeedsVerify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState("/events");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const dest = params.get("next") ? safeNext(params.get("next") ?? "") : "/events";
    setNext(dest);
    if (params.get("error") === "google") setError("Google is not set up. Add the keys in admin settings, or sign in with email.");
    api<{ person: { id: string } | null }>("/api/me")
      .then((body) => {
        if (body.person) {
          window.location.replace(dest);
          return;
        }
        setReady(true);
      })
      .catch(() => setReady(true));
    api<{ otpEnabled?: boolean; googleEnabled?: boolean }>("/api/settings/public")
      .then((body) => {
        setOtp(Boolean(body.otpEnabled));
        setGoogle(Boolean(body.googleEnabled));
      })
      .catch(() => {
        setOtp(false);
        setGoogle(false);
      });
  }, []);

  async function enter() {
    setError("");
    setNeedsVerify(false);
    setBusy(true);
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      publishAuth(true);
      window.location.href = next;
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "verify-email") setNeedsVerify(true);
      else setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  async function requestCode() {
    setError("");
    setBusy(true);
    try {
      await api("/api/auth/email/otp", { method: "POST", body: JSON.stringify({ email }) });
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
      const body = await api<{ needPhone?: boolean }>("/api/auth/email/verify", { method: "POST", body: JSON.stringify({ email, code }) });
      if (!body.needPhone) publishAuth(true);
      window.location.href = body.needPhone ? "/verify-phone" : next;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  if (!ready) return <p>Loading…</p>;

  return (
    <div className="stack">
      <h1>Login</h1>
      <p>Sign in with email and password. Test accounts use the password password.</p>
      {google ? (
        <p>
          <a href="/api/auth/google">Continue with Google</a>
        </p>
      ) : null}
      <label>
        Email
        <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} />
      </label>
      <label>
        Password
        <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" maxLength={80} />
      </label>
      <button type="button" onClick={() => void enter()} disabled={busy || !email.includes("@") || password.length < 8}>
        Login
      </button>
      {otp ? (
        <>
          <button type="button" onClick={() => void requestCode()} disabled={busy || !email.includes("@")}>
            Send email code
          </button>
          {sent ? <p>Code sent to {email}. It is valid for 5 minutes.</p> : null}
          <label>
            Email code
            <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" maxLength={6} />
          </label>
          <button type="button" onClick={() => void verify()} disabled={busy || code.length !== 6}>
            Sign in with a code
          </button>
        </>
      ) : null}
      {needsVerify ? (
        <p>
          <Link href={`/verify-email?email=${encodeURIComponent(email.trim())}`}>Verify your email</Link>
        </p>
      ) : null}
      {error ? <p className="banner">{error}</p> : null}
      <p>
        No account yet? <Link href="/register">Register</Link>
      </p>
    </div>
  );
}
