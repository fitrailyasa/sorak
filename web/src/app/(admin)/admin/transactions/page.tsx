"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Notice, Pager, ToneBadge } from "@/app/(admin)/admin/chrome";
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
};

const statuses = ["open", "confirming", "paid", "failed", "cancelled", "expired"];

export default function TransactionsPage() {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [error, setError] = useState("");
  const grants = useGrants();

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
    api<{ transactions: Transaction[]; total: number }>(`/api/admin/transactions?${params}`)
      .then((body) => {
        setRows(body.transactions);
        setTotal(body.total);
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [grants.ready, search, status, page, pageSize]);

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Transactions</h1>
        <p className="text-sm text-muted-foreground">Each checkout keeps a line for every status change. The latest payment row stays on the hold.</p>
      </div>
      {grants.ready && !grants.can("view-dashboard") ? <Notice>You do not have permission.</Notice> : null}
      {error ? <Notice>{error}</Notice> : null}
      <div className="grid gap-3 md:grid-cols-2">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Buyer, event, or checkout" onChange={(event) => setDraft(event.target.value)} />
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
              <TableHead>Time</TableHead>
              <TableHead>Buyer</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Summary</TableHead>
              <TableHead>Reference</TableHead>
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
                <TableCell><ToneBadge tone={row.status}>{row.status}</ToneBadge></TableCell>
                <TableCell>{row.summary}</TableCell>
                <TableCell>{row.reference ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Pager page={page} pages={pages} onPage={setPage} />
    </div>
  );
}
