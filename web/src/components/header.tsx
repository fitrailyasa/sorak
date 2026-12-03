"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "@/lib/api-client";
import { connectWallet, savedWallet } from "@/lib/wallet";
import type { PersonView } from "@/lib/types";

type Grant = { key: string; surface: "client" | "admin" };

export function Header({ siteName }: { siteName: string }) {
  const [person, setPerson] = useState<PersonView | null | undefined>(undefined);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [impersonating, setImpersonating] = useState(false);
  const [wallet, setWallet] = useState("");
  const client = (key: string) => grants.some((item) => item.key === key && item.surface === "client");
  const admin = grants.some((item) => item.surface === "admin");

  useEffect(() => {
    api<{ person: PersonView | null; permissions?: Grant[]; impersonating?: boolean }>("/api/me")
      .then((body) => {
        setPerson(body.person);
        setGrants(body.permissions ?? []);
        setImpersonating(Boolean(body.impersonating));
      })
      .catch(() => setPerson(null));
    const read = () => setWallet(savedWallet());
    read();
    window.addEventListener("wallet-changed", read);
    return () => window.removeEventListener("wallet-changed", read);
  }, []);

  async function connect() {
    try {
      setWallet(await connectWallet());
    } catch {
      window.location.href = "https://phantom.app/";
    }
  }

  async function stopImpersonating() {
    await api("/api/admin/impersonate/stop", { method: "POST" });
    window.location.href = "/admin";
  }

  async function logOut() {
    await api("/api/auth/session", { method: "DELETE" });
    window.location.href = "/";
  }

  return (
    <header className="site">
      <div className="bar">
        <Link href="/">
          <strong>{siteName}</strong>
        </Link>
        <nav>
          <Link href="/events">Events</Link>
          {client("tickets.buy") ? <Link href="/wallet">Wallet</Link> : null}
          {client("events.manage") ? <Link href="/organizer">Organizer</Link> : null}
          {client("door.scan") ? <Link href="/door">Door</Link> : null}
          {admin ? <Link href="/admin">Admin</Link> : null}
        </nav>
        {person ? (
          <span className="row">
            {client("tickets.buy") ? (
              wallet ? (
                <span>{wallet.slice(0, 4)}…{wallet.slice(-4)}</span>
              ) : (
                <button type="button" onClick={() => void connect()}>
                  Connect wallet
                </button>
              )
            ) : null}
            <span>{person.displayName || person.phone}</span>
            {impersonating ? <button type="button" onClick={() => void stopImpersonating()}>Back to admin</button> : null}
            <button type="button" onClick={logOut}>
              Logout
            </button>
          </span>
        ) : person === null ? (
          <span className="row">
            <Link href="/login">Login</Link>
            <Link href="/register">Register</Link>
          </span>
        ) : (
          <span>Loading…</span>
        )}
      </div>
    </header>
  );
}
