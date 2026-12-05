"use client";

import Link from "next/link";
import { DownloadIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { publishAuth } from "@/components/auth-sync";
import { api } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";

type Grant = { key: string; surface: "client" | "admin" };

function DownloadLink({ href }: { href: string }) {
  if (!href.trim()) return null;
  return (
    <a className="download" href={href} target="_blank" rel="noopener noreferrer" aria-label="Download">
      <DownloadIcon aria-hidden="true" size={18} />
    </a>
  );
}

export function Header({ siteName, logo = "", downloadUrl = "" }: { siteName: string; logo?: string; downloadUrl?: string }) {
  const [person, setPerson] = useState<PersonView | null | undefined>(undefined);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [impersonating, setImpersonating] = useState(false);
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
  }, []);

  async function stopImpersonating() {
    await api("/api/admin/impersonate/stop", { method: "POST" });
    window.location.href = "/admin";
  }

  async function logOut() {
    await api("/api/auth/session", { method: "DELETE" });
    publishAuth(false);
    window.location.href = "/";
  }

  return (
    <header className="site">
      <div className="bar">
        <Link href="/" className="brand">
          {logo ? <img src={logo} alt="" /> : <span className="mark">{siteName.slice(0, 1)}</span>}
          <strong>{siteName}</strong>
        </Link>
        <nav>
          <Link href="/events">Events</Link>
          {client("tickets.buy") ? <Link href="/my-tickets">My tickets</Link> : null}
          {client("events.manage") ? <Link href="/organizer">Organizer</Link> : null}
          {client("door.scan") ? <Link href="/door">Door</Link> : null}
          {admin ? <Link href="/admin">Admin</Link> : null}
        </nav>
        {person ? (
          <span className="row">
            <span>{person.displayName || person.phone}</span>
            {impersonating ? <button type="button" onClick={() => void stopImpersonating()}>Back to admin</button> : null}
            <button type="button" onClick={logOut}>
              Logout
            </button>
            <DownloadLink href={downloadUrl} />
          </span>
        ) : person === null ? (
          <span className="row">
            <Link href="/login">Login</Link>
            <Link className="register" href="/register">Register</Link>
            <DownloadLink href={downloadUrl} />
          </span>
        ) : (
          <span className="row">
            <span>Loading…</span>
            <DownloadLink href={downloadUrl} />
          </span>
        )}
      </div>
    </header>
  );
}
