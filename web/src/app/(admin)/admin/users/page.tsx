"use client";

import { useEffect, useState } from "react";

import { BulkSelect, HeadCheck, RowCheck, bulkChoices, bulkMessage, usePageSelection } from "@/app/(admin)/admin/bulk";
import { IconButton, Notice, Pager, RoleBadge, ToneBadge, dialogClass } from "@/app/(admin)/admin/chrome";
import { CheckIcon, LogInIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RequiredLabel, RequiredMark } from "@/components/required-mark";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { confirmAlert } from "@/lib/alert";
import { publishAuth } from "@/components/auth-sync";
import { api } from "@/lib/api-client";
import { emailOk, passwordOk, phoneOk, textLen } from "@/lib/checks";
import { useGrants } from "@/lib/grants";

type AdminUser = {
  id: string;
  displayName: string;
  email: string;
  phone: string;
  roles: string[];
  enabled?: boolean;
  emailVerified?: boolean;
};

type RoleRow = { role: string };

const empty = { displayName: "", email: "", phone: "", password: "", roles: [] as string[] };

export default function UsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<AdminUser | null | "new">(null);
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const grants = useGrants();
  const pick = usePageSelection(users.map((user) => user.id));
  const bulkActions = bulkChoices(grants.can("edit-user"), grants.can("delete-user"));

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
    if (!ready) return;
    const params = new URLSearchParams({ q: search, page: String(page), pageSize: String(pageSize) });
    if (picked.length > 0) params.set("role", picked.join(","));
    api<{ users: AdminUser[]; total: number }>(`/api/admin/users?${params}`)
      .then((body) => {
        setUsers(body.users);
        setTotal(body.total);
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [ready, search, picked, page, pageSize, reload]);

  useEffect(() => {
    api<{ roles: RoleRow[]; total: number }>("/api/admin/roles?pageSize=100")
      .then(async (body) => {
        const names = body.roles.map((item) => item.role);
        const pages = Math.ceil(body.total / 100);
        for (let next = 2; next <= pages; next += 1) {
          const more = await api<{ roles: RoleRow[] }>(`/api/admin/roles?page=${next}&pageSize=100`);
          names.push(...more.roles.map((item) => item.role));
        }
        setRoles(names);
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [reload]);

  function openCreate() {
    setForm(empty);
    setEditing("new");
    setError("");
  }

  function openEdit(user: AdminUser) {
    setForm({ displayName: user.displayName, email: user.email, phone: user.phone, password: "", roles: [...user.roles] });
    setEditing(user);
    setError("");
  }

  function toggleFilter(name: string) {
    setPicked((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name]);
    setPage(1);
  }

  async function impersonate(user: AdminUser) {
    setError("");
    try {
      await api(`/api/admin/users/${user.id}/impersonate`, { method: "POST" });
      const me = await api<{ permissions?: { key: string; surface: string }[] }>("/api/me");
      const keys = new Set((me.permissions ?? []).filter((item) => item.surface === "client").map((item) => item.key));
      const admin = (me.permissions ?? []).some((item) => item.surface === "admin");
      const home = keys.has("door.scan") && !keys.has("tickets.buy") && !keys.has("events.manage")
        ? "/door"
        : keys.has("events.manage") && !keys.has("tickets.buy")
          ? "/organizer"
          : admin && keys.size === 0
            ? "/admin"
            : "/events";
      publishAuth(true);
      window.location.href = home;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    }
  }

  function toggleRole(name: string) {
    setForm((current) => ({
      ...current,
      roles: current.roles.includes(name) ? current.roles.filter((item) => item !== name) : [...current.roles, name],
    }));
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = JSON.stringify(form);
      if (editing === "new") {
        await api("/api/admin/users", { method: "POST", body });
      } else if (editing) {
        await api(`/api/admin/users/${editing.id}`, { method: "PATCH", body });
      }
      setEditing(null);
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function setActive(user: AdminUser, active: boolean) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/users/${user.id}/active`, { method: "POST", body: JSON.stringify({ active }) });
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(user: AdminUser) {
    const yes = await confirmAlert("Delete user", "Delete this user? This cannot be undone.");
    if (!yes) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/users/${user.id}`, { method: "DELETE" });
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
      <div className="page-head flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Users</h1>
        {grants.can("create-user") ? <IconButton label="Create user" size="icon" onClick={openCreate}><PlusIcon /></IconButton> : null}
      </div>
      {note && !editing ? <Notice tone="ok">{note}</Notice> : null}
      {error && !editing ? <Notice>{error}</Notice> : null}
      <div className="list-filters">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Name, email, or phone" onChange={(event) => setDraft(event.target.value)} />
        </Label>
        <div className="grid min-w-0 gap-1.5">
          <span className="text-sm font-medium">Role</span>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" variant="outline" className="role-filter h-auto min-h-8 w-full justify-start font-normal">
                  {picked.length === 0 ? "All roles" : <span className="flex flex-wrap gap-1">{picked.map((name) => <RoleBadge key={name} role={name} />)}</span>}
                </Button>
              }
            />
            <DropdownMenuContent className="w-56">
              {roles.map((name) => (
                <DropdownMenuCheckboxItem key={name} checked={picked.includes(name)} closeOnClick={false} onCheckedChange={() => toggleFilter(name)}>
                  {name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Label className="list-show grid min-w-0 gap-1.5">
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
      <BulkSelect path="/api/admin/users/bulk" noun="users" ids={pick.selected} actions={bulkActions} onFinished={finishBulk} />
      <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {bulkActions.length > 0 ? <HeadCheck checked={pick.all} onChange={pick.toggleAll} /> : null}
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Phone</TableHead>
            <TableHead>Roles</TableHead>
            <TableHead>Enabled</TableHead>
            <TableHead>Verified</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.length === 0 ? (
            <TableRow>
              <TableCell colSpan={bulkActions.length > 0 ? 8 : 7}>No users.</TableCell>
            </TableRow>
          ) : users.map((user) => (
            <TableRow key={user.id}>
              {bulkActions.length > 0 ? <RowCheck checked={pick.selected.includes(user.id)} label={`Select ${user.displayName || user.email || user.id}`} onToggle={() => pick.toggle(user.id)} /> : null}
              <TableCell className="font-medium">{user.displayName || "—"}</TableCell>
              <TableCell>{user.email || "—"}</TableCell>
              <TableCell>{user.phone || "—"}</TableCell>
              <TableCell>
                <span className="flex flex-wrap gap-1">
                  {user.roles.length === 0 ? "—" : user.roles.map((name) => <RoleBadge key={name} role={name} />)}
                </span>
              </TableCell>
              <TableCell><ToneBadge tone={user.enabled === false ? "off" : "on"}>{user.enabled === false ? "Off" : "On"}</ToneBadge></TableCell>
              <TableCell>
                <Switch
                  checked={user.emailVerified !== false}
                  disabled={!grants.can("edit-user") || busy}
                  aria-label={`Verified ${user.displayName || user.email || "user"}`}
                  onCheckedChange={(checked) => void setActive(user, checked === true)}
                />
              </TableCell>
              <TableCell>
                <span className="flex justify-end gap-1">
                  {grants.can("impersonate-user") ? <IconButton label="Impersonate" variant="outline" onClick={() => void impersonate(user)}><LogInIcon /></IconButton> : null}
                  {grants.can("edit-user") ? <IconButton label="Edit" variant="outline" onClick={() => openEdit(user)}><PencilIcon /></IconButton> : null}
                  {grants.can("delete-user") ? <IconButton label="Delete" variant="destructive" disabled={busy} onClick={() => void remove(user)}><Trash2Icon /></IconButton> : null}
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
            <DialogTitle>{editing === "new" ? "Create user" : "Edit user"}</DialogTitle>
            <DialogDescription>
              {editing === "new" ? "The account can sign in with this password." : "Leave the password blank to keep the current one."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
              <Label className="grid gap-1.5 sm:col-span-2">
                <RequiredLabel>Name</RequiredLabel>
                <Input value={form.displayName} maxLength={80} onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
              </Label>
              <Label className="grid gap-1.5">
                <RequiredLabel>Email</RequiredLabel>
                <Input value={form.email} maxLength={120} onChange={(event) => setForm({ ...form, email: event.target.value })} />
              </Label>
              <Label className="grid gap-1.5">
                <RequiredLabel>Phone</RequiredLabel>
                <Input value={form.phone} maxLength={15} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
              </Label>
              <Label className="grid gap-1.5 sm:col-span-2">
                <span className="inline-flex items-center gap-1">Password{editing === "new" ? <RequiredMark /> : null}</span>
                <Input type="password" value={form.password} maxLength={80} placeholder={editing === "new" ? "" : "Leave blank to keep the current password"} onChange={(event) => setForm({ ...form, password: event.target.value })} />
              </Label>
              <div className="grid gap-2 sm:col-span-2">
                <RequiredLabel>Roles</RequiredLabel>
                {roles.map((name) => (
                  <Label key={name} className="font-normal">
                    <Checkbox checked={form.roles.includes(name)} onCheckedChange={() => toggleRole(name)} />
                    <RoleBadge role={name} />
                  </Label>
                ))}
              </div>
            </div>
          {error && editing ? <Notice>{error}</Notice> : null}
          <DialogFooter>
            <IconButton label="Cancel" variant="outline" onClick={() => setEditing(null)}><XIcon /></IconButton>
            <IconButton label="Save" size="icon" disabled={busy || !textLen(form.displayName, 1, 80) || !emailOk(form.email) || !phoneOk(form.phone) || form.roles.length === 0 || (editing === "new" ? !passwordOk(form.password) : form.password !== "" && !passwordOk(form.password))} onClick={() => void save()}><CheckIcon /></IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
