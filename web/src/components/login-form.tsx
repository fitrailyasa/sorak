"use client";

import Link from "next/link";
import { m } from "motion/react";
import { useEffect, useState } from "react";

import { GoogleLink, PasswordField } from "@/components/auth-fields";
import { AuthShell } from "@/components/fan/auth-shell";
import { ClientLoading } from "@/components/client-loading";
import { publishAuth } from "@/components/auth-sync";
import { tap } from "@/components/motion/press";
import { ApiError, api, safeNext } from "@/lib/api-client";

type Me = { person: { id: string } | null; permissions?: { key: string }[] };

/** Dashboard permission opens the admin home, unless this visit already asked for a path. */
function landing(dest: string, explicitNext: boolean, permissions?: { key: string }[]) {
  if (!explicitNext && permissions?.some((item) => item.key === "view-dashboard")) return "/admin";
  return dest;
}

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState("");
  const [needsVerify, setNeedsVerify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState("/events");
  const [explicitNext, setExplicitNext] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("next");
    const dest = raw ? safeNext(raw) : "/events";
    const explicit = Boolean(raw) && dest === raw;
    setNext(dest);
    setExplicitNext(explicit);
    if (params.get("error") === "google") setError("Google is not set up. Add the keys in admin settings, or sign in with email.");
    api<Me>("/api/me")
      .then((body) => {
        if (body.person) {
          window.location.replace(landing(dest, explicit, body.permissions));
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
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password, remember }) });
      publishAuth(true);
      const me = await api<Me>("/api/me").catch(() => null);
      window.location.href = landing(next, explicitNext, me?.permissions);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "verify-email") setNeedsVerify(true);
      else setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  if (!ready) return <ClientLoading cards={false} />;

  return (
    <AuthShell kicker="Welcome back" title="Login" intro="Sign in with email and password. Test accounts use the password password.">
      <form
        className="auth-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && email.includes("@") && password.length >= 8) void enter();
        }}
      >
        <label>
          Email
          <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} placeholder="you@example.com" />
        </label>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" maxLength={80} />
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Remember me
        </label>
        <m.button type="submit" className="auth-submit" disabled={busy || !email.includes("@") || password.length < 8} {...tap}>
          {busy ? "Signing in…" : "Login"}
        </m.button>
      </form>
      {needsVerify ? (
        <p className="banner">
          This email is not verified yet. <Link href={`/verify-email?email=${encodeURIComponent(email.trim())}`}>Verify your email</Link>
        </p>
      ) : null}
      {error ? <p className="banner">{error}</p> : null}
      {google ? (
        <>
          <p className="auth-or"><span>or</span></p>
          <GoogleLink href="/api/auth/google" label="Sign in with Google" remember={remember} />
        </>
      ) : null}
      <p className="auth-switch">
        No account yet? <Link href="/register">Register</Link>
      </p>
    </AuthShell>
  );
}
