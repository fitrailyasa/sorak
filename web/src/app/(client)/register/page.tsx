"use client";

import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";

import { GoogleLink, PasswordField, storeRemember } from "@/components/auth-fields";
import { AuthShell } from "@/components/fan/auth-shell";
import { tap } from "@/components/motion/press";
import { api } from "@/lib/api-client";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [role, setRole] = useState<"buyer" | "organizer">("buyer");
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ person: { id: string } | null }>("/api/me")
      .then((body) => {
        if (body.person) window.location.replace("/events");
      })
      .catch(() => undefined);
    api<{ googleEnabled?: boolean }>("/api/settings/public")
      .then((body) => setGoogle(Boolean(body.googleEnabled)))
      .catch(() => setGoogle(false));
  }, []);

  async function submit() {
    setError("");
    setBusy(true);
    try {
      await api("/api/auth/register", { method: "POST", body: JSON.stringify({ displayName: name, email, phone, password, role }) });
      storeRemember(remember);
      window.location.href = `/verify-email?email=${encodeURIComponent(email.trim())}&sent=1`;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  const ready = name.trim().length >= 2 && email.includes("@") && phone.length >= 10 && password.length >= 8;
  const strength = Math.min(4, [password.length >= 8, /[A-Z]/.test(password), /\d/.test(password), /[^A-Za-z0-9]/.test(password)].filter(Boolean).length);

  return (
    <AuthShell kicker="Create an account" step="Step 1 of 2" title="Register" intro="Create an account. The email code is on the next page." slogan={["Your name.", "Your seat."]}>
      <form
        className="auth-fields"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={80} placeholder="The name gate staff will read" />
        </label>
        <label>
          Email
          <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} placeholder="you@example.com" />
        </label>
        <label>
          Phone number
          <input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" maxLength={15} placeholder="08xxxxxxxxxx" />
        </label>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="new-password" maxLength={80} />
        <div className="auth-strength" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <m.span key={index} animate={{ backgroundColor: index < strength ? "#0055ff" : "#e2e8f0" }} transition={{ duration: 0.25 }} />
          ))}
        </div>
        <label>
          Role
          <select value={role} onChange={(event) => setRole(event.target.value === "organizer" ? "organizer" : "buyer")}>
            <option value="buyer">Buyer</option>
            <option value="organizer">Organizer</option>
          </select>
        </label>
        <AnimatePresence mode="wait" initial={false}>
          <m.p key={role} className="auth-hint" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
            {role === "organizer" ? "An organizer creates events." : "A buyer purchases tickets."}
          </m.p>
        </AnimatePresence>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Remember me
        </label>
        <m.button type="submit" className="auth-submit" disabled={busy || !ready} {...tap}>
          {busy ? "Creating…" : "Register"}
        </m.button>
        {error ? <p className="banner">{error}</p> : null}
      </form>
      {google ? (
        <>
          <p className="auth-or"><span>or</span></p>
          <GoogleLink href={`/api/auth/google?role=${role}`} label="Sign up with Google" remember={remember} />
        </>
      ) : null}
      <p className="auth-switch">
        Already have an account? <Link href="/login">Login</Link>
      </p>
    </AuthShell>
  );
}
