"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { IconButton, Notice, Pager, ToneBadge } from "@/app/(admin)/admin/chrome";
import { Trash2Icon } from "lucide-react";
import { confirmAlert } from "@/lib/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import { useGrants } from "@/lib/grants";

type Transaction = {
  id: string;
  time: string;
  status: string;
  kind: string;
  amount: number;
  summary: string;
  holdId: string;
  buyerName: string | null;
  buyerEmail: string | null;
  eventName: string | null;
  categoryName: string | null;
  reference: string | null;
  mode: string;
};

type TransactionPage = {
  transactions: Transaction[];
  total: number;
  mode?: string;
  sandbox?: number;
  production?: number;
};

const statuses = ["open", "confirming", "paid", "failed", "cancelled", "expired"];

export default function TransactionsPage() {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [mode, setMode] = useState("");
  const [sandbox, setSandbox] = useState(0);
  const [production, setProduction] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const grants = useGrants();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const statusParam = params.get("status");
    const modeParam = params.get("mode");
    if (statusParam && statuses.includes(statusParam)) setStatus(statusParam);
    if (modeParam === "sandbox" || modeParam === "production") setMode(modeParam);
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
    if (!grants.ready || !grants.can("view-dashboard")) return;
    const params = new URLSearchParams({ q: search, page: String(page), pageSize: String(pageSize) });
    if (status !== "all") params.set("status", status);
    if (mode) params.set("mode", mode);
    api<TransactionPage>(`/api/admin/transactions?${params}`)
      .then((body) => {
        setRows(body.transactions);
        setTotal(body.total);
        setSandbox(typeof body.sandbox === "number" ? body.sandbox : body.total);
        setProduction(typeof body.production === "number" ? body.production : 0);
        setMode((current) => current || body.mode || "sandbox");
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [grants.ready, search, status, mode, page, pageSize, reload]);

  async function remove(row: Transaction) {
    const yes = await confirmAlert("Delete transaction", "Delete this sandbox transaction? This cannot be undone.");
    if (!yes) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/transactions/${row.id}`, { method: "DELETE" });
      setReload((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="grid gap-4">
      <div className="page-head">
        <h1 className="text-2xl font-semibold">Transactions</h1>
      </div>
      {grants.ready && !grants.can("view-dashboard") ? <Notice>You do not have permission.</Notice> : null}
      {error ? <Notice>{error}</Notice> : null}
      <div className="list-filters">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Buyer, event, or checkout" onChange={(event) => setDraft(event.target.value)} />
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Environment
          <Select value={mode || "sandbox"} onValueChange={(value) => { setMode(value === "production" ? "production" : "sandbox"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="sandbox">Sandbox ({sandbox})</SelectItem>
              <SelectItem value="production">Production ({production})</SelectItem>
            </SelectContent>
          </Select>
        </Label>
        <Label className="grid min-w-0 gap-1.5">
          Status
          <Select value={status} onValueChange={(value) => { setStatus(value || "all"); setPage(1); }}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              {statuses.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
            </SelectContent>
          </Select>
        </Label>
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
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Buyer</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Environment</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Summary</TableHead>
              <TableHead>Reference</TableHead>
              {mode === "sandbox" ? <TableHead /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{when(row.time)}</TableCell>
                <TableCell>
                  {row.buyerName ? (
                    <Link className="underline underline-offset-4" href={`/admin/users?q=${encodeURIComponent(row.buyerName)}`}>{row.buyerName}</Link>
                  ) : row.buyerEmail ? (
                    <Link className="underline underline-offset-4" href={`/admin/users?q=${encodeURIComponent(row.buyerEmail)}`}>{row.buyerEmail}</Link>
                  ) : "—"}
                </TableCell>
                <TableCell>
                  {row.eventName ? <Link className="underline underline-offset-4" href={`/admin/events?q=${encodeURIComponent(row.eventName)}`}>{row.eventName}</Link> : "—"}
                </TableCell>
                <TableCell>{row.categoryName ?? "—"}</TableCell>
                <TableCell>{row.kind}</TableCell>
                <TableCell>{idr(row.amount)}</TableCell>
                <TableCell>{row.mode}</TableCell>
                <TableCell><ToneBadge tone={row.status}>{row.status}</ToneBadge></TableCell>
                <TableCell>{row.summary}</TableCell>
                <TableCell>{row.reference ?? "—"}</TableCell>
                {mode === "sandbox" ? (
                  <TableCell>
                    <span className="flex justify-end">
                      <IconButton label="Delete" variant="destructive" disabled={busy} onClick={() => void remove(row)}><Trash2Icon /></IconButton>
                    </span>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Pager page={page} pages={pages} onPage={setPage} />
    </div>
  );
}
