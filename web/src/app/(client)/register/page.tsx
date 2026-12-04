"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { GoogleLink, PasswordField, storeRemember } from "@/components/auth-fields";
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
      window.location.href = `/verify-email?email=${encodeURIComponent(email.trim())}`;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  const ready = name.trim().length >= 2 && email.includes("@") && phone.length >= 10 && password.length >= 8;

  return (
    <div className="stack">
      <h1>Register</h1>
      <p>Create an account. The email code is on the next page.</p>
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={80} />
        </label>
        <label>
          Email
          <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} />
        </label>
        <label>
          Phone number
          <input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" maxLength={15} />
        </label>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="new-password" maxLength={80} />
        <label>
          Role
          <select value={role} onChange={(event) => setRole(event.target.value === "organizer" ? "organizer" : "buyer")}>
            <option value="buyer">Buyer</option>
            <option value="organizer">Organizer</option>
          </select>
        </label>
        <p>{role === "organizer" ? "An organizer creates events." : "A buyer purchases tickets."}</p>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Remember me
        </label>
        <button type="submit" disabled={busy || !ready}>
          Register
        </button>
        {error ? <p className="banner">{error}</p> : null}
        {google ? <GoogleLink href={`/api/auth/google?role=${role}`} label="Sign up with Google" remember={remember} /> : null}
      </form>
      <p>
        Already have an account? <Link href="/login">Login</Link>
      </p>
    </div>
  );
}
