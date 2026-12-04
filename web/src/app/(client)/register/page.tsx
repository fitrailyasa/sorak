"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { publishAuth } from "@/components/auth-sync";
import { api } from "@/lib/api-client";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"buyer" | "organizer">("buyer");
  const [emailCode, setEmailCode] = useState("");
  const [phoneCode, setPhoneCode] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [phoneSent, setPhoneSent] = useState(false);
  const [otp, setOtp] = useState(false);
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ person: { id: string } | null }>("/api/me")
      .then((body) => {
        if (body.person) window.location.replace("/events");
      })
      .catch(() => undefined);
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

  async function sendEmail() {
    setError("");
    setBusy(true);
    try {
      const body = await api<{ sent?: boolean }>("/api/auth/register", { method: "POST", body: JSON.stringify({ displayName: name, email, phone, password, role }) });
      if (body.sent) setEmailSent(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmEmail() {
    setError("");
    setBusy(true);
    try {
      const body = await api<{ needPhone?: boolean }>("/api/auth/email/verify", { method: "POST", body: JSON.stringify({ email, code: emailCode }) });
      if (!body.needPhone) {
        publishAuth(true);
        window.location.href = "/events";
        return;
      }
      await api("/api/auth/phone/otp", { method: "POST", body: JSON.stringify({ phone }) });
      setPhoneSent(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmPhone() {
    setError("");
    setBusy(true);
    try {
      await api("/api/auth/phone/verify", { method: "POST", body: JSON.stringify({ phone, code: phoneCode }) });
      publishAuth(true);
      window.location.href = "/events";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
      setBusy(false);
    }
  }

  const ready = name.trim().length >= 2 && email.includes("@") && phone.length >= 10 && password.length >= 8;

  return (
    <div className="stack">
      <h1>Register</h1>
      <p>{otp ? "Registration verifies the email first, then the phone number." : "Registration verifies the email before the account can sign in."}</p>
      {google ? (
        <p>
          <a href={`/api/auth/google?role=${role}`}>Continue with Google</a>
        </p>
      ) : null}
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          if (!emailSent) void sendEmail();
        }}
      >
      <label>
        Name
        <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={80} disabled={emailSent} />
      </label>
      <label>
        Email
        <input value={email} onChange={(event) => setEmail(event.target.value)} inputMode="email" autoComplete="email" maxLength={120} disabled={emailSent} />
      </label>
      <label>
        Phone number
        <input value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" autoComplete="tel" maxLength={15} disabled={emailSent} />
      </label>
      <label>
        Password
        <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" maxLength={80} disabled={emailSent} />
      </label>
      <label>
        Role
        <select value={role} onChange={(event) => setRole(event.target.value === "organizer" ? "organizer" : "buyer")} disabled={emailSent}>
          <option value="buyer">Buyer</option>
          <option value="organizer">Organizer</option>
        </select>
      </label>
      <p>{role === "organizer" ? "An organizer creates events." : "A buyer purchases tickets."}</p>
      {emailSent ? null : (
        <button type="submit" disabled={busy || !ready}>
          Send email code
        </button>
      )}
      {emailSent && !phoneSent ? (
        <>
          <p>Code sent to {email}. It is valid for 5 minutes.</p>
          <label>
            Email code
            <input value={emailCode} onChange={(event) => setEmailCode(event.target.value)} inputMode="numeric" maxLength={6} />
          </label>
          <button type="button" onClick={() => void confirmEmail()} disabled={busy || emailCode.length !== 6}>
            Continue
          </button>
        </>
      ) : null}
      {otp && phoneSent ? (
        <>
          <p>Email is verified. A phone code was sent to {phone}.</p>
          <label>
            Phone code
            <input value={phoneCode} onChange={(event) => setPhoneCode(event.target.value)} inputMode="numeric" maxLength={6} />
          </label>
          <button type="button" onClick={() => void confirmPhone()} disabled={busy || phoneCode.length !== 6}>
            Finish
          </button>
        </>
      ) : null}
      {error ? <p className="banner">{error}</p> : null}
      </form>
      <p>
        Already have an account? <Link href="/login">Login</Link>
      </p>
    </div>
  );
}
