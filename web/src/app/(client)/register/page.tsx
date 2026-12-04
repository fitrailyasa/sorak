"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "@/lib/api-client";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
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
      {google ? (
        <p>
          <a href={`/api/auth/google?role=${role}`}>Continue with Google</a>
        </p>
      ) : null}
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
        <label>
          Password
          <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" maxLength={80} />
        </label>
        <label>
          Role
          <select value={role} onChange={(event) => setRole(event.target.value === "organizer" ? "organizer" : "buyer")}>
            <option value="buyer">Buyer</option>
            <option value="organizer">Organizer</option>
          </select>
        </label>
        <p>{role === "organizer" ? "An organizer creates events." : "A buyer purchases tickets."}</p>
        <button type="submit" disabled={busy || !ready}>
          Register
        </button>
        {error ? <p className="banner">{error}</p> : null}
      </form>
      <p>
        Already have an account? <Link href="/login">Login</Link>
      </p>
    </div>
  );
}
