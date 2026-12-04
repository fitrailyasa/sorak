"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { publishAuth } from "@/components/auth-sync";
import { ApiError, api, safeNext } from "@/lib/api-client";

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
    api<{ googleEnabled?: boolean }>("/api/settings/public")
      .then((body) => setGoogle(Boolean(body.googleEnabled)))
      .catch(() => setGoogle(false));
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
