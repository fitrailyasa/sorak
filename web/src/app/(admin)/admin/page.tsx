"use client";

import { useEffect, useState } from "react";

import { Notice, ToneBadge } from "@/app/(admin)/admin/chrome";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api-client";

type Settings = { otpEnabled?: boolean; google?: { clientId?: string } };

export default function AdminHome() {
  const [users, setUsers] = useState(0);
  const [events, setEvents] = useState(0);
  const [categories, setCategories] = useState(0);
  const [tickets, setTickets] = useState(0);
  const [otp, setOtp] = useState(false);
  const [google, setGoogle] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      api<{ total: number }>("/api/admin/users?pageSize=10"),
      api<{ events: unknown[] }>("/api/events"),
      api<{ total: number }>("/api/admin/categories?pageSize=10"),
      api<{ total: number }>("/api/admin/tickets?pageSize=10"),
      api<Settings>("/api/admin/settings"),
    ])
      .then(([people, catalog, categoryPage, ticketPage, settings]) => {
        setUsers(people.total);
        setEvents(catalog.events.length);
        setCategories(categoryPage.total);
        setTickets(ticketPage.total);
        setOtp(Boolean(settings.otpEnabled));
        setGoogle(Boolean(settings.google?.clientId));
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, []);

  const stats = [
    { label: "Users", value: String(users), badge: false },
    { label: "Published events", value: String(events), badge: false },
    { label: "Categories", value: String(categories), badge: false },
    { label: "Tickets", value: String(tickets), badge: false },
    { label: "One-time codes", value: otp ? "Required" : "Off", badge: true },
    { label: "Google", value: google ? "Set" : "Empty", badge: true },
  ];

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      {error ? <Notice>{error}</Notice> : null}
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
