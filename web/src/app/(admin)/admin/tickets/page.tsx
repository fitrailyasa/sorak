"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Notice, Pager, ToneBadge } from "@/app/(admin)/admin/chrome";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api-client";

type Ticket = {
  ticketNumber: string;
  seat: number;
  state: string;
  listingPrice: number | null;
  eventId: string;
  eventName: string;
  categoryId: string;
  categoryName: string;
  holderName: string | null;
};

type EventOption = { id: string; name: string };
type CategoryOption = { id: string; name: string; eventId: string };

const states = ["issued", "held", "owned", "listed", "redeemed"];

export default function TicketsPage() {
  const [rows, setRows] = useState<Ticket[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [eventId, setEventId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [state, setState] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");

  useEffect(() => {
    const next = draft.trim();
    const timer = window.setTimeout(() => {
      setSearch((current) => {
        if (current !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    const params = new URLSearchParams({ q: search, page: String(page), pageSize: String(pageSize) });
    if (eventId !== "all") params.set("event", eventId);
    if (categoryId !== "all") params.set("category", categoryId);
    if (state !== "all") params.set("state", state);
    api<{ tickets: Ticket[]; total: number }>(`/api/admin/tickets?${params}`)
      .then((body) => {
        setRows(body.tickets);
        setTotal(body.total);
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [search, eventId, categoryId, state, page, pageSize]);

  useEffect(() => {
    api<{ events: EventOption[] }>("/api/admin/events?pageSize=100").then((body) => setEvents(body.events)).catch(() => setEvents([]));
    api<{ categories: CategoryOption[] }>("/api/admin/categories?pageSize=100").then((body) => setCategories(body.categories)).catch(() => setCategories([]));
  }, []);

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const categoryChoices = categories.filter((item) => eventId === "all" || item.eventId === eventId);

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Tickets</h1>
        <p className="text-sm text-muted-foreground">Sale and the door change these rows. This page only reads them.</p>
      </div>
      {error ? <Notice>{error}</Notice> : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Ticket number" onChange={(event) => setDraft(event.target.value)} />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Event
          <Select value={eventId} onValueChange={(value) => { setEventId(value || "all"); setCategoryId("all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              {events.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Category
          <Select value={categoryId} onValueChange={(value) => { setCategoryId(value || "all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              {categoryChoices.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          State
          <Select value={state} onValueChange={(value) => { setState(value || "all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              {states.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
            </SelectContent>
          </Select>
        </Label>
      </div>
      <Label className="grid w-32 gap-1.5">
        Show
        <Select value={String(pageSize)} onValueChange={(value) => { setPageSize(Number(value) || 10); setPage(1); }}>
          <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="10">10</SelectItem>
            <SelectItem value="50">50</SelectItem>
            <SelectItem value="100">100</SelectItem>
          </SelectContent>
        </Select>
      </Label>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Number</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Seat</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Holder</TableHead>
              <TableHead>Listing price</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.ticketNumber}>
                <TableCell>{row.ticketNumber}</TableCell>
                <TableCell>
                  <Link className="underline underline-offset-4" href={`/admin/events?q=${encodeURIComponent(row.eventName)}`}>{row.eventName}</Link>
                </TableCell>
                <TableCell>
                  <Link className="underline underline-offset-4" href={`/admin/categories?event=${encodeURIComponent(row.eventId)}&q=${encodeURIComponent(row.categoryName)}`}>{row.categoryName}</Link>
                </TableCell>
                <TableCell>{row.seat}</TableCell>
                <TableCell><ToneBadge tone={row.state}>{row.state}</ToneBadge></TableCell>
                <TableCell>
                  {row.holderName ? <Link className="underline underline-offset-4" href={`/admin/users?q=${encodeURIComponent(row.holderName)}`}>{row.holderName}</Link> : "—"}
                </TableCell>
                <TableCell>{row.listingPrice ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Pager page={page} pages={pages} onPage={setPage} />
    </div>
  );
}
