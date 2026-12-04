"use client";

import { useEffect, useState } from "react";

import { BulkSelect, HeadCheck, RowCheck, bulkChoices, bulkMessage, usePageSelection } from "@/app/(admin)/admin/bulk";
import { IconButton, Notice, Pager, RoleBadge, ToneBadge, dialogClass } from "@/app/(admin)/admin/chrome";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { roleKeyOk } from "@/lib/checks";
import { allPermissions, permissionGroups, useGrants } from "@/lib/grants";

type Grant = { key: string; surface: "client" | "admin" };

type AdminRole = {
  role: string;
  permissions: Grant[];
  userCount: number;
  enabled?: boolean;
};

const permissions = allPermissions;

const locked = new Set(["admin.users", "admin.settings", "admin.roles", "admin.catalog"]);

export default function RolesPage() {
  const [rows, setRows] = useState<AdminRole[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [permission, setPermission] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<AdminRole | "new" | null>(null);
  const [key, setKey] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<AdminRole | null>(null);
  const [busy, setBusy] = useState(false);
  const grants = useGrants();
  const pick = usePageSelection(rows.map((row) => row.role));
  const bulkActions = bulkChoices(grants.can("edit-role"), grants.can("delete-role"));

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
    if (permission !== "all") params.set("permission", permission);
    api<{ roles: AdminRole[]; total: number }>(`/api/admin/roles?${params}`)
      .then((body) => {
        setRows(body.roles);
        setTotal(body.total);
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [search, permission, page, pageSize, reload]);

  function openCreate() {
    setKey("");
    setChosen([]);
    setEditing("new");
    setError("");
  }

  function openEdit(row: AdminRole) {
    setKey(row.role);
    setChosen(row.permissions.map((item) => item.key));
    setEditing(row);
    setError("");
  }

  function toggle(name: string) {
    if (editing !== "new" && editing?.role === "admin" && locked.has(name)) return;
    setChosen((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name]);
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      if (editing === "new") {
        await api("/api/admin/roles", { method: "POST", body: JSON.stringify({ role: key, permissions: chosen }) });
      } else if (editing) {
        await api(`/api/admin/roles/${editing.role}`, { method: "PATCH", body: JSON.stringify({ permissions: chosen }) });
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
      await api(`/api/admin/roles/${deleting.role}`, { method: "DELETE" });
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
  const adminRole = editing !== "new" && editing?.role === "admin";

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Roles</h1>
        {grants.can("create-role") ? <IconButton label="Create role" size="icon" onClick={openCreate}><PlusIcon /></IconButton> : null}
      </div>
      <p className="text-sm text-muted-foreground">Search, filter, and page come from the server. Create, edit, and delete open here.</p>
      {note && !editing && !deleting ? <Notice tone="ok">{note}</Notice> : null}
      {error && !editing && !deleting ? <Notice>{error}</Notice> : null}
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_8rem]">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Role key" onChange={(event) => setDraft(event.target.value)} />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Permission
          <Select value={permission} onValueChange={(value) => { setPermission(value ?? "all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All permissions</SelectItem>
              {permissions.map((item) => <SelectItem key={item.key} value={item.key}>{item.key}</SelectItem>)}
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
      <BulkSelect path="/api/admin/roles/bulk" noun="roles" ids={pick.selected} actions={bulkActions} onFinished={finishBulk} />
      <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {bulkActions.length > 0 ? <HeadCheck checked={pick.all} onChange={pick.toggleAll} /> : null}
            <TableHead>Role</TableHead>
            <TableHead>Permissions</TableHead>
            <TableHead>Users</TableHead>
            <TableHead>Enabled</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow><TableCell colSpan={bulkActions.length > 0 ? 6 : 5}>No roles.</TableCell></TableRow>
          ) : rows.map((row) => (
            <TableRow key={row.role}>
              {bulkActions.length > 0 ? <RowCheck checked={pick.selected.includes(row.role)} label={`Select ${row.role}`} onToggle={() => pick.toggle(row.role)} /> : null}
              <TableCell><RoleBadge role={row.role} /></TableCell>
              <TableCell className="whitespace-normal">
                <span className="flex flex-wrap gap-1">
                  {row.permissions.map((item) => (
                    <ToneBadge key={item.key} tone={item.surface}>{item.key} · {item.surface === "admin" ? "Admin" : "Client"}</ToneBadge>
                  ))}
                </span>
              </TableCell>
              <TableCell><ToneBadge tone="count">{row.userCount}</ToneBadge></TableCell>
              <TableCell><ToneBadge tone={row.enabled === false ? "off" : "on"}>{row.enabled === false ? "Off" : "On"}</ToneBadge></TableCell>
              <TableCell>
                <span className="flex justify-end gap-1">
                  {grants.can("edit-role") ? <IconButton label="Edit" variant="outline" onClick={() => openEdit(row)}><PencilIcon /></IconButton> : null}
                  {grants.can("delete-role") ? <IconButton label="Delete" variant="destructive" onClick={() => { setDeleting(row); setError(""); }}><Trash2Icon /></IconButton> : null}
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
            <DialogTitle>{editing === "new" ? "Create role" : "Edit role"}</DialogTitle>
            <DialogDescription>Each action has its own checkbox. A role needs at least one permission.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
              {editing === "new" ? (
                <Label className="grid gap-1.5">
                  Role
                  <Input value={key} maxLength={40} onChange={(event) => setKey(event.target.value)} />
                </Label>
              ) : (
                <div className="flex items-center gap-2 text-sm">Role <RoleBadge role={key} /></div>
              )}
              <div className="grid gap-3">
                {permissionGroups.map((group) => (
                  <div key={group.label} className="grid gap-2 sm:grid-cols-2">
                    <span className="text-sm font-medium sm:col-span-2">{group.label}</span>
                    {group.items.map((item) => (
                      <Label key={item.key} className="font-normal">
                        <Checkbox
                          checked={chosen.includes(item.key)}
                          disabled={Boolean(adminRole && locked.has(item.key))}
                          onCheckedChange={() => toggle(item.key)}
                        />
                        <ToneBadge tone={item.surface}>{item.key}</ToneBadge>
                      </Label>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          {error && editing ? <Notice>{error}</Notice> : null}
          <DialogFooter>
            <IconButton label="Cancel" variant="outline" onClick={() => setEditing(null)}><XIcon /></IconButton>
            <IconButton label="Save" size="icon" disabled={busy || chosen.length === 0 || (editing === "new" && !roleKeyOk(key))} onClick={() => void save()}><CheckIcon /></IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className={dialogClass}>
          <DialogHeader>
            <DialogTitle>Delete role</DialogTitle>
            <DialogDescription>Delete this role? This cannot be undone.</DialogDescription>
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
