"use client";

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
    { label: "Users", value: users, badge: false },
    { label: "Published events", value: events, badge: false },
    { label: "Categories", value: categories, badge: false },
    { label: "Tickets", value: tickets, badge: false },
    { label: "One-time codes", value: otp ?? "—", badge: true },
    { label: "Google", value: google ?? "—", badge: true },
  ];

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      {grants.ready && !grants.can("view-dashboard") ? <Notice>You do not have permission.</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((item) => (
          <Card key={item.label}>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">{item.label}</CardTitle>
            </CardHeader>
            <CardContent>
              {item.badge ? (
                <ToneBadge tone={item.value.toLowerCase()}>{item.value}</ToneBadge>
              ) : (
                <strong className="text-2xl">{item.value}</strong>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
