"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftIcon, DownloadIcon, EllipsisVerticalIcon, LandmarkIcon, LogOutIcon, MenuIcon, TicketIcon, XIcon } from "lucide-react";
import { m, useMotionValueEvent, useScroll } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { publishAuth } from "@/components/auth-sync";
import { BrandMark } from "@/components/brand-mark";
import { useInstallRequest } from "@/components/install-prompt";
import { api } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";

type Grant = { key: string; surface: "client" | "admin" };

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
  const askInstall = useInstallRequest();
  const [open, setOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLSpanElement>(null);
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
    setAccountOpen(false);
  }, [path]);

  useEffect(() => {
    if (!accountOpen) return;
    function onPointer(event: MouseEvent) {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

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
    { href: "/events", label: "Events", show: true },
    { href: "/#how-it-works", label: "How It Works", show: true },
    { href: "/admin", label: "Dashboard", show: admin },
    { href: "/#resale-rules", label: "Resale Rules", show: true },
    { href: "/my-tickets", label: "My tickets", show: client("tickets.buy") },
    { href: "/organizer", label: "Organizer", show: client("events.manage") },
    { href: "/door", label: "Door", show: client("door.scan") },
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
          {person !== undefined ? (
            <span className="hd-actions" data-open={accountOpen || undefined} ref={accountRef}>
              {person ? <span className="hd-name">{person.displayName || person.phone}</span> : <Link className="hd-btn ghost" href="/login">Login</Link>}
              <button type="button" className="hd-more" aria-expanded={accountOpen} aria-controls="account-menu" onClick={() => setAccountOpen((value) => !value)}>
                <EllipsisVerticalIcon aria-hidden="true" size={18} />
                <span className="sr">More</span>
              </button>
              <div className="hd-account" id="account-menu">
                {downloadUrl.trim() ? (
                  <a href={downloadUrl} target="_blank" rel="noopener noreferrer" onClick={() => setAccountOpen(false)}>
                    <DownloadIcon aria-hidden="true" size={16} />
                    Download
                  </a>
                ) : (
                  <button type="button" onClick={() => { setAccountOpen(false); askInstall(); }}>
                    <DownloadIcon aria-hidden="true" size={16} />
                    Download
                  </button>
                )}
                {person && client("tickets.buy") ? (
                  <Link href="/payouts" onClick={() => setAccountOpen(false)}>
                    <LandmarkIcon aria-hidden="true" size={16} />
                    Payouts
                  </Link>
                ) : null}
                {person ? (
                  <button type="button" onClick={() => void logOut()}>
                    <LogOutIcon aria-hidden="true" size={16} />
                    Logout
                  </button>
                ) : null}
                <Link href="/events" onClick={() => setAccountOpen(false)}>
                  <TicketIcon aria-hidden="true" size={16} />
                  Browse Concerts
                </Link>
                {impersonating ? (
                  <button type="button" onClick={() => void stopImpersonating()}>
                    <ArrowLeftIcon aria-hidden="true" size={16} />
                    Back to admin
                  </button>
                ) : null}
              </div>
            </span>
          ) : (
            <span className="hd-actions">
              <span className="hd-wait" aria-hidden="true" />
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
