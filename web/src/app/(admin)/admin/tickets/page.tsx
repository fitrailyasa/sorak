"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { BulkSelect, HeadCheck, RowCheck, bulkChoices, bulkMessage, usePageSelection } from "@/app/(admin)/admin/bulk";
import { IconButton, Notice, Pager, ToneBadge, dialogClass } from "@/app/(admin)/admin/chrome";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { useGrants } from "@/lib/grants";

type Ticket = {
  id: string;
  ticketNumber: string;
  seat: number;
  state: string;
  listingPrice: number | null;
  eventId: string;
  eventName: string;
  categoryId: string;
  categoryName: string;
  holderName: string | null;
  holderId: string | null;
  enabled?: boolean;
};

type EventOption = { id: string; name: string; status?: string };
type CategoryOption = { id: string; name: string; eventId: string; eventName?: string; eventStatus?: string };
type Holder = { id: string; name: string; email: string };

type TicketForm = {
  categoryId: string;
  state: string;
  holderId: string;
  listingPrice: string;
};

const states = ["issued", "held", "owned", "listed", "redeemed"];
const createStates = ["owned", "listed", "held", "redeemed"];

function holderLabel(holder: Holder) {
  return holder.name || holder.email || holder.id;
}

function blankForm(categoryId: string): TicketForm {
  return { categoryId, state: "owned", holderId: "none", listingPrice: "" };
}

export default function TicketsPage() {
  const [rows, setRows] = useState<Ticket[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [holders, setHolders] = useState<Holder[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [eventId, setEventId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [state, setState] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Ticket | "new" | null>(null);
  const [form, setForm] = useState<TicketForm | null>(null);
  const [deleting, setDeleting] = useState<Ticket | null>(null);
  const [busy, setBusy] = useState(false);
  const grants = useGrants();
  const pick = usePageSelection(rows.map((row) => row.id));
  const bulkActions = bulkChoices(grants.can("edit-ticket"), grants.can("delete-ticket"));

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
    api<{ tickets: Ticket[]; holders: Holder[]; total: number }>(`/api/admin/tickets?${params}`)
      .then((body) => {
        setRows(body.tickets);
        setHolders(body.holders);
        setTotal(body.total);
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [search, eventId, categoryId, state, page, pageSize, reload]);

  useEffect(() => {
    api<{ events: EventOption[] }>("/api/admin/events?pageSize=100").then((body) => setEvents(body.events)).catch(() => setEvents([]));
    api<{ categories: CategoryOption[] }>("/api/admin/categories?pageSize=100").then((body) => setCategories(body.categories)).catch(() => setCategories([]));
  }, [reload]);

  function openCreate() {
    const first = categories.find((item) => item.eventStatus === "published");
    setForm(blankForm(first?.id ?? ""));
    setEditing("new");
    setError("");
  }

  function openEdit(row: Ticket) {
    setForm({
      categoryId: row.categoryId,
      state: row.state,
      holderId: row.holderId || "none",
      listingPrice: row.listingPrice == null ? "" : String(row.listingPrice),
    });
    setEditing(row);
    setError("");
  }

  async function save() {
    if (!form || !editing) return;
    const price = Number(form.listingPrice);
    const body = {
      state: form.state,
      holderId: form.state === "issued" || form.holderId === "none" ? "" : form.holderId,
      listingPrice: form.state === "listed" ? price : null,
    };
    setBusy(true);
    setError("");
    try {
      if (editing === "new") {
        await api("/api/admin/tickets", { method: "POST", body: JSON.stringify({ ...body, categoryId: form.categoryId }) });
      } else {
        await api(`/api/admin/tickets/${editing.id}`, { method: "PATCH", body: JSON.stringify(body) });
      }
      setEditing(null);
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/tickets/${deleting.id}`, { method: "DELETE" });
      setDeleting(null);
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  function finishBulk(result: { done: number; skipped: { id: string; error: string }[] }) {
    const message = bulkMessage(result.done, result.skipped);
    if (result.done > 0) {
      setNote(message);
      setError("");
      pick.setSelected([]);
    } else {
      setError(message);
      setNote("");
    }
    setReload((value) => value + 1);
  }
  const categoryChoices = categories.filter((item) => eventId === "all" || item.eventId === eventId);
  const createCategories = categories.filter((item) => item.eventStatus === "published");
  const needsHolder = form != null && form.state !== "issued";
  const price = Number(form?.listingPrice);
  const priceOk = form?.state !== "listed" || (Number.isInteger(price) && price >= 1 && price <= 100_000_000);
  const canSave = Boolean(form && priceOk && (editing !== "new" || form.categoryId) && (!needsHolder || (form.holderId && form.holderId !== "none")));

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Tickets</h1>
          <p className="text-sm text-muted-foreground">Add a ticket to a published category, or change the holder and state. A ticket in checkout stays locked.</p>
        </div>
        {grants.can("create-ticket") ? <IconButton label="Create ticket" size="icon" onClick={openCreate}><PlusIcon /></IconButton> : null}
      </div>
      {note && !editing && !deleting ? <Notice tone="ok">{note}</Notice> : null}
      {error && !editing && !deleting ? <Notice>{error}</Notice> : null}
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
      <BulkSelect path="/api/admin/tickets/bulk" noun="tickets" ids={pick.selected} actions={bulkActions} onFinished={finishBulk} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {bulkActions.length > 0 ? <HeadCheck checked={pick.all} onChange={pick.toggleAll} /> : null}
              <TableHead>Number</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Seat</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Holder</TableHead>
              <TableHead>Listing price</TableHead>
              <TableHead>Enabled</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id || row.ticketNumber}>
                {bulkActions.length > 0 ? <RowCheck checked={pick.selected.includes(row.id)} label={`Select ${row.ticketNumber}`} onToggle={() => pick.toggle(row.id)} /> : null}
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
                <TableCell><ToneBadge tone={row.enabled === false ? "off" : "on"}>{row.enabled === false ? "Off" : "On"}</ToneBadge></TableCell>
                <TableCell>
                  <span className="flex justify-end gap-1">
                    {grants.can("edit-ticket") ? <IconButton label="Edit" variant="outline" onClick={() => openEdit(row)}><PencilIcon /></IconButton> : null}
                    {grants.can("delete-ticket") ? <IconButton label="Delete" variant="destructive" onClick={() => { setDeleting(row); setError(""); }}><Trash2Icon /></IconButton> : null}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Pager page={page} pages={pages} onPage={setPage} />
      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent className={dialogClass}>
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Create ticket" : "Edit ticket"}</DialogTitle>
            <DialogDescription>
              {editing === "new"
                ? "A new ticket needs a holder. Issued tickets are created when the event is published."
                : editing ? `${editing.ticketNumber} · seat ${editing.seat}` : "Change the holder or the state."}
            </DialogDescription>
          </DialogHeader>
          {form ? (
            <div className="grid gap-3">
              {editing === "new" ? (
                <Label className="grid gap-1.5">
                  Category
                  <Select value={form.categoryId || "none"} onValueChange={(value) => setForm({ ...form, categoryId: !value || value === "none" ? "" : value })}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {createCategories.length === 0 ? <SelectItem value="none">No published category</SelectItem> : createCategories.map((item) => (
                        <SelectItem key={item.id} value={item.id}>{item.eventName ? `${item.eventName} · ${item.name}` : item.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Label>
              ) : null}
              <Label className="grid gap-1.5">
                State
                <Select value={form.state} onValueChange={(value) => setForm({ ...form, state: value || form.state })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(editing === "new" ? createStates : states).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Label>
              {form.state !== "issued" ? (
                <Label className="grid gap-1.5">
                  Holder
                  <Select value={form.holderId || "none"} onValueChange={(value) => setForm({ ...form, holderId: value || "none" })}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Choose a holder</SelectItem>
                      {holders.map((item) => <SelectItem key={item.id} value={item.id}>{holderLabel(item)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Label>
              ) : null}
              {form.state === "listed" ? (
                <Label className="grid gap-1.5">
                  Listing price
                  <Input type="number" value={form.listingPrice} onChange={(event) => setForm({ ...form, listingPrice: event.target.value })} />
                </Label>
              ) : null}
            </div>
          ) : null}
          {error && editing ? <Notice>{error}</Notice> : null}
          <DialogFooter>
            <IconButton label="Cancel" variant="outline" onClick={() => setEditing(null)}><XIcon /></IconButton>
            <IconButton label="Save" size="icon" disabled={busy || !canSave} onClick={() => void save()}><CheckIcon /></IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className={dialogClass}>
          <DialogHeader>
            <DialogTitle>Delete ticket</DialogTitle>
            <DialogDescription>
              {deleting ? `Delete ${deleting.ticketNumber}? A ticket in checkout cannot be deleted. This cannot be undone.` : "Delete this ticket?"}
            </DialogDescription>
          </DialogHeader>
          {error && deleting ? <Notice>{error}</Notice> : null}
          <DialogFooter>
            <IconButton label="Cancel" variant="outline" onClick={() => setDeleting(null)}><XIcon /></IconButton>
            <IconButton label="Delete" variant="destructive" disabled={busy} onClick={() => void remove()}><Trash2Icon /></IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
