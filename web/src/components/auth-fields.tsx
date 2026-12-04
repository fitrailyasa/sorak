"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useState } from "react";

const REMEMBER_KEY = "sorak-remember";

export function rememberChoice(): boolean {
  try {
    return sessionStorage.getItem(REMEMBER_KEY) !== "0";
  } catch {
    return true;
  }
}

export function storeRemember(remember: boolean) {
  try {
    sessionStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");
  } catch {
    /* private mode */
  }
}

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  maxLength: number;
}) {
  const [shown, setShown] = useState(false);
  return (
    <label>
      {label}
      <span className="secret">
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          maxLength={maxLength}
        />
        <button type="button" className="eye" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown((current) => !current)}>
          {shown ? <EyeOffIcon size={18} aria-hidden /> : <EyeIcon size={18} aria-hidden />}
        </button>
      </span>
    </label>
  );
}

export function GoogleLink({ href, label, remember }: { href: string; label: string; remember: boolean }) {
  const target = `${href}${href.includes("?") ? "&" : "?"}remember=${remember ? "1" : "0"}`;
  return (
    <a
      className="google"
      href={target}
      onClick={() => storeRemember(remember)}
    >
      <GoogleMark />
      {label}
    </a>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16 19 12 24 12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 16.3 4 9.6 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.3 35.1 26.8 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-1.1 3.2-3.5 5.7-6.6 7.2l6.3 5.3C37.4 38.3 44 33 44 24c0-1.3-.1-2.7-.4-3.5z" />
    </svg>
  );
}
