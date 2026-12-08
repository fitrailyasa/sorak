"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DownloadIcon, MenuIcon, XIcon } from "lucide-react";
import { m, useMotionValueEvent, useScroll } from "motion/react";
import { useEffect, useState } from "react";

import { publishAuth } from "@/components/auth-sync";
import { BrandMark } from "@/components/brand-mark";
import { api } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";

type Grant = { key: string; surface: "client" | "admin" };

function DownloadLink({ href }: { href: string }) {
  if (!href.trim()) return null;
  return (
    <a className="hd-icon" href={href} target="_blank" rel="noopener noreferrer" aria-label="Download">
      <DownloadIcon aria-hidden="true" size={18} />
    </a>
  );
}

function NavLink({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link href={href} className="hd-link" aria-current={active ? "page" : undefined}>
      {active ? <m.span layoutId="hd-active" className="hd-pill" transition={{ type: "spring", bounce: 0.15, visualDuration: 0.3 }} /> : null}
      <span className="hd-label">{label}</span>
    </Link>
  );
}

export function Header({ siteName, logo = "", downloadUrl = "" }: { siteName: string; logo?: string; downloadUrl?: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [person, setPerson] = useState<PersonView | null | undefined>(undefined);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [impersonating, setImpersonating] = useState(false);
  const client = (key: string) => grants.some((item) => item.key === key && item.surface === "client");
  const admin = grants.some((item) => item.surface === "admin");
  const { scrollY } = useScroll();

  useMotionValueEvent(scrollY, "change", (value) => setScrolled(value > 8));

  useEffect(() => {
    api<{ person: PersonView | null; permissions?: Grant[]; impersonating?: boolean }>("/api/me")
      .then((body) => {
        setPerson(body.person);
        setGrants(body.permissions ?? []);
        setImpersonating(Boolean(body.impersonating));
      })
      .catch(() => setPerson(null));
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [path]);

  async function stopImpersonating() {
    await api("/api/admin/impersonate/stop", { method: "POST" });
    window.location.href = "/admin";
  }

  async function logOut() {
    await api("/api/auth/session", { method: "DELETE" });
    publishAuth(false);
    window.location.href = "/";
  }

  const links = [
    { href: "/events", label: "Concerts", show: true },
    { href: "/#how-it-works", label: "How It Works", show: true },
    { href: "/#resale-rules", label: "Resale Rules", show: true },
    { href: "/my-tickets", label: "My tickets", show: client("tickets.buy") },
    { href: "/organizer", label: "Organizer", show: client("events.manage") },
    { href: "/door", label: "Door", show: client("door.scan") },
    { href: "/admin", label: "Admin", show: admin },
  ].filter((item) => item.show);

  return (
    <header className="site-hd" data-scrolled={scrolled || undefined} data-open={open || undefined}>
      <div className="hd-bar">
        <Link href="/" className="hd-brand">
          {logo ? <img src={logo} alt="" /> : <BrandMark />}
          <span className="hd-title">{siteName}</span>
        </Link>
        <button type="button" className="hd-toggle" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen((value) => !value)}>
          {open ? <XIcon aria-hidden="true" size={20} /> : <MenuIcon aria-hidden="true" size={20} />}
          <span className="sr">{open ? "Close menu" : "Menu"}</span>
        </button>
        <div className="hd-menu" id="site-menu">
          <nav className="hd-nav" aria-label="Main">
            {links.map((item) => (
              <NavLink key={item.href} href={item.href} label={item.label} active={path === item.href || path.startsWith(`${item.href}/`)} />
            ))}
          </nav>
          {person ? (
            <span className="hd-actions">
              <span className="hd-name">{person.displayName || person.phone}</span>
              {impersonating ? (
                <button type="button" className="hd-btn ghost" onClick={() => void stopImpersonating()}>
                  Back to admin
                </button>
              ) : null}
              <button type="button" className="hd-btn ghost" onClick={logOut}>
                Logout
              </button>
              <Link className="hd-btn solid" href="/events">Browse Concerts</Link>
              <DownloadLink href={downloadUrl} />
            </span>
          ) : person === null ? (
            <span className="hd-actions">
              <Link className="hd-btn ghost" href="/login">Login</Link>
              <Link className="hd-btn solid" href="/events">Browse Concerts</Link>
              <DownloadLink href={downloadUrl} />
            </span>
          ) : (
            <span className="hd-actions">
              <span className="hd-wait" aria-hidden="true" />
              <DownloadLink href={downloadUrl} />
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
