"use client";

import Link from "next/link";
import { m } from "motion/react";
import { useEffect, useState } from "react";

import { Notice, ToneBadge } from "@/app/(admin)/admin/chrome";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { useGrants } from "@/lib/grants";

type Settings = { otpEnabled?: boolean; google?: { clientId?: string } };

export default function AdminHome() {
  const [users, setUsers] = useState("—");
  const [events, setEvents] = useState("—");
  const [categories, setCategories] = useState("—");
  const [tickets, setTickets] = useState("—");
  const [transactions, setTransactions] = useState("—");
  const [otp, setOtp] = useState<string | null>(null);
  const [google, setGoogle] = useState<string | null>(null);
  const grants = useGrants();

  useEffect(() => {
    if (!grants.ready || !grants.can("view-dashboard")) return;
    if (grants.canAny(["view-user", "create-user", "edit-user", "delete-user", "impersonate-user"])) {
      api<{ total: number }>("/api/admin/users?pageSize=10").then((body) => setUsers(String(body.total))).catch(() => setUsers("—"));
    }
    api<{ events: unknown[] }>("/api/events").then((body) => setEvents(String(body.events.length))).catch(() => setEvents("—"));
    if (grants.canAny(["view-category", "create-category", "edit-category", "delete-category", "view-event", "view-ticket", "admin.catalog"])) {
      api<{ total: number }>("/api/admin/categories?pageSize=10").then((body) => setCategories(String(body.total))).catch(() => setCategories("—"));
      api<{ total: number }>("/api/admin/tickets?pageSize=10").then((body) => setTickets(String(body.total))).catch(() => setTickets("—"));
    }
    api<{ total: number }>("/api/admin/transactions?pageSize=10").then((body) => setTransactions(String(body.total))).catch(() => setTransactions("—"));
    if (grants.canAny(["view-settings", "edit-settings"])) {
      api<Settings>("/api/admin/settings").then((settings) => {
        setOtp(settings.otpEnabled ? "Required" : "Off");
        setGoogle(settings.google?.clientId ? "Set" : "Empty");
      }).catch(() => {
        setOtp("—");
        setGoogle("—");
      });
    }
  }, [grants.ready]);

  const stats = [
    { label: "Users", value: users, badge: false, href: "/admin/users" },
    { label: "Published events", value: events, badge: false, href: "/admin/events" },
    { label: "Categories", value: categories, badge: false, href: "/admin/categories" },
    { label: "Tickets", value: tickets, badge: false, href: "/admin/tickets" },
    { label: "Transactions", value: transactions, badge: false, href: "/admin/transactions" },
    { label: "One-time codes", value: otp ?? "—", badge: true, href: "/admin/settings" },
    { label: "Google", value: google ?? "—", badge: true, href: "/admin/settings" },
  ];

  return (
    <div className="grid gap-4">
      <div className="page-head">
        <h1>Dashboard</h1>
        <p className="text-sm">Totals across the whole site. Each card opens its page.</p>
      </div>
      {grants.ready && !grants.can("view-dashboard") ? <Notice>You do not have permission.</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((item, index) => (
          <m.div key={item.label} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: index * 0.05 }}>
          <Link href={item.href} className="dash-link">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">{item.label}</CardTitle>
              </CardHeader>
              <CardContent>
                {item.badge ? (
                  <ToneBadge tone={item.value.toLowerCase()}>{item.value}</ToneBadge>
                ) : (
                  <strong className="dash-value">{item.value}</strong>
                )}
              </CardContent>
            </Card>
          </Link>
          </m.div>
        ))}
      </div>
    </div>
  );
}
