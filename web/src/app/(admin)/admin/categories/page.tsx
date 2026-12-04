"use client";

import { useEffect, useState } from "react";

import { BulkSelect, HeadCheck, RowCheck, bulkChoices, bulkMessage, usePageSelection } from "@/app/(admin)/admin/bulk";
import { IconButton, Notice, Pager, ToneBadge, dialogClass } from "@/app/(admin)/admin/chrome";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { useGrants } from "@/lib/grants";
import { inRange, textLen } from "@/lib/checks";

type Category = {
  id: string;
  eventId: string;
  eventName: string;
  eventStatus: string;
  name: string;
  quantity: number;
  facePrice: number;
  perPersonLimit: number;
  resaleAllowed: boolean;
  capPercent: number | null;
  issuedCount: number;
  enabled?: boolean;
};

type EventOption = { id: string; name: string; status: string };

const blank = {
  eventId: "",
  name: "",
  quantity: 1,
  facePrice: 1,
  perPersonLimit: 1,
  resaleAllowed: false,
  capPercent: 110,
};

export default function CategoriesPage() {
  const [rows, setRows] = useState<Category[]>([]);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [eventId, setEventId] = useState("all");
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [form, setForm] = useState(blank);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);
  const grants = useGrants();
  const pick = usePageSelection(rows.map((row) => row.id));
  const bulkActions = bulkChoices(grants.can("edit-category"), grants.can("delete-category"));

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q") ?? "";
    const event = params.get("event") ?? "";
    setDraft(q);
    setSearch(q);
    if (event) setEventId(event);
    setReady(true);
  }, []);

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
    if (!ready) return;
    const params = new URLSearchParams({ q: search, page: String(page), pageSize: String(pageSize) });
    if (eventId !== "all") params.set("event", eventId);
    api<{ categories: Category[]; total: number }>(`/api/admin/categories?${params}`)
      .then((body) => {
        setRows(body.categories);
        setTotal(body.total);
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [ready, search, eventId, page, pageSize, reload]);

  useEffect(() => {
    api<{ events: EventOption[]; total: number }>("/api/admin/events?pageSize=100")
      .then((body) => setEvents(body.events))
      .catch(() => setEvents([]));
  }, [reload]);

  function openCreate() {
    const draftEvent = events.find((item) => item.status === "draft");
    setForm({ ...blank, eventId: draftEvent?.id ?? "" });
    setEditing("new");
    setError("");
  }

  function openEdit(row: Category) {
    setForm({
      eventId: row.eventId,
      name: row.name,
      quantity: row.quantity,
      facePrice: row.facePrice,
      perPersonLimit: row.perPersonLimit,
      resaleAllowed: row.resaleAllowed,
      capPercent: row.capPercent ?? 110,
    });
    setEditing(row);
    setError("");
  }

  const issued = editing !== "new" && editing !== null && editing.issuedCount > 0;
  const drafts = events.filter((item) => item.status === "draft");

  async function save() {
    setBusy(true);
    setError("");
    const body = {
      eventId: form.eventId,
      name: form.name,
      quantity: Number(form.quantity),
      facePrice: Number(form.facePrice),
      perPersonLimit: Number(form.perPersonLimit),
      resaleAllowed: form.resaleAllowed,
      capPercent: form.resaleAllowed ? Number(form.capPercent) : null,
    };
    try {
      if (editing === "new") {
        await api("/api/admin/categories", { method: "POST", body: JSON.stringify(body) });
      } else if (editing) {
        await api(`/api/admin/categories/${editing.id}`, { method: "PATCH", body: JSON.stringify(body) });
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
      await api(`/api/admin/categories/${deleting.id}`, { method: "DELETE" });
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

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Categories</h1>
        {grants.can("create-category") ? <IconButton label="Create category" size="icon" onClick={openCreate}><PlusIcon /></IconButton> : null}
      </div>
      {note && !editing && !deleting ? <Notice tone="ok">{note}</Notice> : null}
      {error && !editing && !deleting ? <Notice>{error}</Notice> : null}
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_8rem]">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Category name" onChange={(event) => setDraft(event.target.value)} />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Event
          <Select value={eventId} onValueChange={(value) => { setEventId(value || "all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              {events.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Label>
        <Label className="grid min-w-0 gap-1.5">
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
      </div>
      <BulkSelect path="/api/admin/categories/bulk" noun="categories" ids={pick.selected} actions={bulkActions} onFinished={finishBulk} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {bulkActions.length > 0 ? <HeadCheck checked={pick.all} onChange={pick.toggleAll} /> : null}
              <TableHead>Event</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Quantity</TableHead>
              <TableHead>Face price</TableHead>
              <TableHead>Per person</TableHead>
              <TableHead>Resale</TableHead>
              <TableHead>Cap</TableHead>
              <TableHead>Issued</TableHead>
              <TableHead>Enabled</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                {bulkActions.length > 0 ? <RowCheck checked={pick.selected.includes(row.id)} label={`Select ${row.name}`} onToggle={() => pick.toggle(row.id)} /> : null}
                <TableCell>{row.eventName}</TableCell>
                <TableCell>{row.name}</TableCell>
                <TableCell>{row.quantity}</TableCell>
                <TableCell>{row.facePrice}</TableCell>
                <TableCell>{row.perPersonLimit}</TableCell>
                <TableCell><ToneBadge tone={row.resaleAllowed ? "on" : "off"}>{row.resaleAllowed ? "On" : "Off"}</ToneBadge></TableCell>
                <TableCell>{row.capPercent ?? "—"}</TableCell>
                <TableCell>{row.issuedCount}</TableCell>
                <TableCell><ToneBadge tone={row.enabled === false ? "off" : "on"}>{row.enabled === false ? "Off" : "On"}</ToneBadge></TableCell>
                <TableCell>
                  <span className="flex justify-end gap-1">
                    {grants.can("edit-category") ? <IconButton label="Edit" variant="outline" onClick={() => openEdit(row)}><PencilIcon /></IconButton> : null}
                    {grants.can("delete-category") ? <IconButton label="Delete" variant="destructive" onClick={() => { setDeleting(row); setError(""); }}><Trash2Icon /></IconButton> : null}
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
            <DialogTitle>{editing === "new" ? "Create category" : "Edit category"}</DialogTitle>
            <DialogDescription>{issued ? "Issued tickets keep their quantity, price, and limit. The cap can only go down." : "A new category can be added only to a draft event."}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
              {editing === "new" ? (
                <Label className="grid gap-1.5">
                  Event
                  <Select value={form.eventId || "none"} onValueChange={(value) => setForm({ ...form, eventId: !value || value === "none" ? "" : value })}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {drafts.length === 0 ? <SelectItem value="none">No draft event</SelectItem> : drafts.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Label>
              ) : null}
              <Label className="grid gap-1.5">Name<Input value={form.name} maxLength={80} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Label>
              <Label className="grid gap-1.5">Quantity<Input type="number" value={form.quantity} disabled={issued} onChange={(event) => setForm({ ...form, quantity: Number(event.target.value) })} /></Label>
              <Label className="grid gap-1.5">Face price<Input type="number" value={form.facePrice} disabled={issued} onChange={(event) => setForm({ ...form, facePrice: Number(event.target.value) })} /></Label>
              <Label className="grid gap-1.5">Per person<Input type="number" value={form.perPersonLimit} disabled={issued} onChange={(event) => setForm({ ...form, perPersonLimit: Number(event.target.value) })} /></Label>
              <Label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                Resale
                <Switch checked={form.resaleAllowed} disabled={issued && !form.resaleAllowed} onCheckedChange={(checked) => setForm({ ...form, resaleAllowed: checked })} />
              </Label>
              {form.resaleAllowed ? (
                <Label className="grid gap-1.5">
                  Cap percent
                  <Input
                    type="number"
                    min={100}
                    max={editing !== "new" && editing !== null && editing.issuedCount > 0 && editing.capPercent ? editing.capPercent : 1000}
                    value={form.capPercent}
                    onChange={(event) => {
                      const typed = Number(event.target.value);
                      const cap = editing !== "new" && editing !== null && editing.issuedCount > 0 && editing.capPercent ? editing.capPercent : 1000;
                      setForm({ ...form, capPercent: Number.isFinite(typed) ? Math.min(typed, cap) : 100 });
                    }}
                  />
                </Label>
              ) : null}
            </div>
          {error && editing ? <Notice>{error}</Notice> : null}
          <DialogFooter>
            <IconButton label="Cancel" variant="outline" onClick={() => setEditing(null)}><XIcon /></IconButton>
            <IconButton label="Save" size="icon" disabled={busy || (editing === "new" && !form.eventId) || !textLen(form.name, 1, 80) || !inRange(Number(form.quantity), 1, 5000) || !inRange(Number(form.facePrice), 1, 100_000_000) || !inRange(Number(form.perPersonLimit), 1, 20) || (form.resaleAllowed && !inRange(Number(form.capPercent), 100, 1000))} onClick={() => void save()}><CheckIcon /></IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className={dialogClass}>
          <DialogHeader>
            <DialogTitle>Delete category</DialogTitle>
            <DialogDescription>A draft category with no tickets can be deleted. A published category, or one that already has tickets, stays. This cannot be undone.</DialogDescription>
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
