"use client";

import { useEffect, useState } from "react";

import { BulkSelect, HeadCheck, RowCheck, bulkChoices, bulkMessage, usePageSelection } from "@/app/(admin)/admin/bulk";
import { IconButton, Notice, Pager, ToneBadge, dialogClass } from "@/app/(admin)/admin/chrome";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { useGrants } from "@/lib/grants";
import { textLen } from "@/lib/checks";
import { fromLocalInput, toLocalInput } from "@/lib/format";

type AdminEvent = {
  id: string;
  name: string;
  venue: string;
  status: string;
  start: string;
  end: string;
  doorTime: string;
  saleOpen: string;
  saleClose: string;
  description: string;
  artwork: string;
  organizerName: string;
  categoryCount: number;
  ticketCount: number;
  enabled?: boolean;
};

type OrganizerOption = { id: string; name: string };

function localShift(hours: number) {
  const date = new Date(Date.now() + hours * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function blankEvent(): AdminEvent {
  return {
    id: "",
    name: "",
    venue: "",
    status: "draft",
    start: localShift(48),
    end: localShift(51),
    doorTime: localShift(47),
    saleOpen: localShift(-1),
    saleClose: localShift(36),
    description: "",
    artwork: "",
    organizerName: "",
    categoryCount: 0,
    ticketCount: 0,
  };
}

export default function EventsPage() {
  const [rows, setRows] = useState<AdminEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<AdminEvent | "new" | null>(null);
  const [form, setForm] = useState<AdminEvent | null>(null);
  const [organizers, setOrganizers] = useState<OrganizerOption[]>([]);
  const [organizerId, setOrganizerId] = useState("");
  const [deleting, setDeleting] = useState<AdminEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const grants = useGrants();
  const pick = usePageSelection(rows.map((row) => row.id));
  const bulkActions = bulkChoices(grants.can("edit-event"), grants.can("delete-event"));

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q") ?? "";
    setDraft(q);
    setSearch(q);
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
    const params = new URLSearchParams({ q: search, page: String(page), pageSize: String(pageSize) });
    if (status !== "all") params.set("status", status);
    if (!ready) return;
    api<{ events: AdminEvent[]; organizers?: OrganizerOption[]; total: number }>(`/api/admin/events?${params}`)
      .then((body) => {
        setRows(body.events);
        setTotal(body.total);
        setOrganizers(body.organizers ?? []);
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [ready, search, status, page, pageSize, reload]);

  function openCreate() {
    setForm(blankEvent());
    setOrganizerId(organizers[0]?.id ?? "");
    setEditing("new");
    setError("");
  }

  function openEdit(row: AdminEvent) {
    setForm({
      ...row,
      start: toLocalInput(row.start),
      end: toLocalInput(row.end),
      doorTime: toLocalInput(row.doorTime),
      saleOpen: toLocalInput(row.saleOpen),
      saleClose: toLocalInput(row.saleClose),
    });
    setEditing(row);
    setError("");
  }

  async function save() {
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      const body = {
        name: form.name,
        description: form.description,
        venue: form.venue,
        artwork: form.artwork,
        start: fromLocalInput(form.start),
        end: fromLocalInput(form.end),
        doorTime: fromLocalInput(form.doorTime),
        saleOpen: fromLocalInput(form.saleOpen),
        saleClose: fromLocalInput(form.saleClose),
      };
      if (editing === "new") {
        await api("/api/admin/events", { method: "POST", body: JSON.stringify({ ...body, organizerId }) });
      } else {
        await api(`/api/admin/events/${form.id}`, { method: "PATCH", body: JSON.stringify(body) });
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
      await api(`/api/admin/events/${deleting.id}`, { method: "DELETE" });
      setDeleting(null);
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function openDoors() {
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      const body = await api<{ doorTime: string }>(`/api/door/events/${form.id}/open`, { method: "POST" });
      setForm({ ...form, doorTime: toLocalInput(body.doorTime) });
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const draftEvent = form?.status === "draft";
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
        <h1 className="text-2xl font-semibold">Events</h1>
        {grants.can("create-event") ? <IconButton label="Create event" size="icon" onClick={openCreate}><PlusIcon /></IconButton> : null}
      </div>
      {note && !editing && !deleting ? <Notice tone="ok">{note}</Notice> : null}
      {error && !editing && !deleting ? <Notice>{error}</Notice> : null}
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_8rem]">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Name or venue" onChange={(event) => setDraft(event.target.value)} />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Status
          <Select value={status} onValueChange={(value) => { setStatus(value || "all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              <SelectItem value="draft">draft</SelectItem>
              <SelectItem value="published">published</SelectItem>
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
      <BulkSelect path="/api/admin/events/bulk" noun="events" ids={pick.selected} actions={bulkActions} onFinished={finishBulk} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {bulkActions.length > 0 ? <HeadCheck checked={pick.all} onChange={pick.toggleAll} /> : null}
              <TableHead>Name</TableHead>
              <TableHead>Venue</TableHead>
              <TableHead>Organizer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Categories</TableHead>
              <TableHead>Tickets</TableHead>
              <TableHead>Enabled</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                {bulkActions.length > 0 ? <RowCheck checked={pick.selected.includes(row.id)} label={`Select ${row.name}`} onToggle={() => pick.toggle(row.id)} /> : null}
                <TableCell>{row.name}</TableCell>
                <TableCell>{row.venue}</TableCell>
                <TableCell>{row.organizerName || "—"}</TableCell>
                <TableCell><ToneBadge tone={row.status}>{row.status}</ToneBadge></TableCell>
                <TableCell>{row.categoryCount}</TableCell>
                <TableCell>{row.ticketCount}</TableCell>
                <TableCell><ToneBadge tone={row.enabled === false ? "off" : "on"}>{row.enabled === false ? "Off" : "On"}</ToneBadge></TableCell>
                <TableCell>
                  <span className="flex justify-end gap-1">
                    {grants.can("edit-event") ? <IconButton label="Edit" variant="outline" onClick={() => openEdit(row)}><PencilIcon /></IconButton> : null}
                    {grants.can("delete-event") ? <IconButton label="Delete" variant="destructive" onClick={() => { setDeleting(row); setError(""); }}><Trash2Icon /></IconButton> : null}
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
            <DialogTitle>{editing === "new" ? "Create event" : "Edit event"}</DialogTitle>
            <DialogDescription>
              {editing === "new"
                ? "A new event starts as a draft. Add categories after it is saved."
                : "Name, venue, artwork, and the scheduled times can all be changed."}
            </DialogDescription>
          </DialogHeader>
          {form ? (
            <div className="grid gap-3">
              {editing === "new" ? (
                <Label className="grid gap-1.5">
                  Organizer
                  <Select value={organizerId || "none"} onValueChange={(value) => setOrganizerId(!value || value === "none" ? "" : value)}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {organizers.length === 0 ? <SelectItem value="none">No organizer</SelectItem> : organizers.map((item) => <SelectItem key={item.id} value={item.id}>{item.name || item.id}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Label>
              ) : null}
              <Label className="grid gap-1.5">Name<Input value={form.name} maxLength={120} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Label>
              <Label className="grid gap-1.5">Venue<Input value={form.venue} maxLength={160} onChange={(event) => setForm({ ...form, venue: event.target.value })} /></Label>
              <Label className="grid gap-1.5">Description<Textarea value={form.description} maxLength={2000} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Label>
              <Label className="grid gap-1.5">Artwork<Input value={form.artwork} maxLength={200} onChange={(event) => setForm({ ...form, artwork: event.target.value })} /></Label>
              {(["start", "end", "doorTime", "saleOpen", "saleClose"] as const).map((field) => (
                <Label key={field} className="grid gap-1.5">
                  {field === "doorTime" ? "Door" : field === "saleOpen" ? "Sale open" : field === "saleClose" ? "Sale close" : field === "start" ? "Start" : "End"}
                  <Input type="datetime-local" value={form[field]} onChange={(event) => setForm({ ...form, [field]: event.target.value })} />
                </Label>
              ))}
            </div>
          ) : null}
          {form && editing !== "new" && grants.can("open-event") && !draftEvent && Date.parse(form.doorTime) > Date.now() && Date.parse(form.end) > Date.now() ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void openDoors()}>
              Open doors now
            </Button>
          ) : null}
          {error && editing ? <Notice>{error}</Notice> : null}
          <DialogFooter>
            <IconButton label="Cancel" variant="outline" onClick={() => setEditing(null)}><XIcon /></IconButton>
            <IconButton label="Save" size="icon" disabled={busy || !form || !textLen(form.name, 1, 120) || !textLen(form.venue, 1, 160) || form.description.trim().length > 2000 || form.artwork.trim().length > 200 || (editing === "new" && !organizerId)} onClick={() => void save()}><CheckIcon /></IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className={dialogClass}>
          <DialogHeader>
            <DialogTitle>Delete event</DialogTitle>
            <DialogDescription>Issued tickets that nobody has bought are removed with it. An event with a sold or held ticket cannot be deleted. This cannot be undone.</DialogDescription>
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
