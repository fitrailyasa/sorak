"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Notice, Pager, ToneBadge } from "@/app/(admin)/admin/chrome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import { useGrants } from "@/lib/grants";

type Payout = {
  id: string;
  time: string;
  status: string;
  amount: number;
  sellerName: string | null;
  sellerEmail: string | null;
  eventName: string | null;
  ticketNumber: string;
  bank: string | null;
  accountName: string | null;
  accountNumber: string | null;
  reference: string | null;
  mode: string;
};

type PayoutPage = {
  payouts: Payout[];
  total: number;
  mode?: string;
  owed?: number;
  sent?: number;
};

const statuses = ["owed", "sent"];

export default function PayoutsPage() {
  const [rows, setRows] = useState<Payout[]>([]);
  const [total, setTotal] = useState(0);
  const [owed, setOwed] = useState(0);
  const [sent, setSent] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [mode, setMode] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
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
    api<PayoutPage>(`/api/admin/payouts?${params}`)
      .then((body) => {
        setRows(body.payouts);
        setTotal(body.total);
        setOwed(body.owed ?? 0);
        setSent(body.sent ?? 0);
        setMode(body.mode === "production" ? "production" : "sandbox");
        setError("");
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [grants.ready, search, status, page, pageSize, reload]);

  async function transfer(row: Payout) {
    const reference = (refs[row.id] ?? "").trim();
    if (!reference) {
      setError("Enter the transfer reference.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/payouts/${row.id}/send`, { method: "POST", body: JSON.stringify({ reference }) });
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
        <h1 className="text-2xl font-semibold">Payouts</h1>
        {mode ? <p className="text-sm capitalize text-muted-foreground">{mode}</p> : null}
        <p className="text-sm text-muted-foreground">Record the bank transfer for a resale. This does not call the payment gateway. Owed {idr(owed)}. Transferred {idr(sent)}.</p>
      </div>
      {grants.ready && !grants.can("view-dashboard") ? <Notice>You do not have permission.</Notice> : null}
      {error ? <Notice>{error}</Notice> : null}
      <div className="list-filters">
        <Label className="grid min-w-0 gap-1.5">
          Search
          <Input value={draft} placeholder="Seller, event, ticket, bank, or reference" onChange={(event) => setDraft(event.target.value)} />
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
              <TableHead>Seller</TableHead>
              <TableHead>Event</TableHead>
              <TableHead>Ticket</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Bank</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Reference</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{when(row.time)}</TableCell>
                <TableCell>
                  {row.sellerName ? (
                    <Link className="underline underline-offset-4" href={`/admin/users?q=${encodeURIComponent(row.sellerName)}`}>{row.sellerName}</Link>
                  ) : row.sellerEmail ? (
                    <Link className="underline underline-offset-4" href={`/admin/users?q=${encodeURIComponent(row.sellerEmail)}`}>{row.sellerEmail}</Link>
                  ) : "—"}
                </TableCell>
                <TableCell>
                  {row.eventName ? <Link className="underline underline-offset-4" href={`/admin/events?q=${encodeURIComponent(row.eventName)}`}>{row.eventName}</Link> : "—"}
                </TableCell>
                <TableCell>{row.ticketNumber || "—"}</TableCell>
                <TableCell>{idr(row.amount)}</TableCell>
                <TableCell>{row.bank ?? "No bank account"}</TableCell>
                <TableCell>{row.accountNumber ? <span className="font-mono">{row.accountName ? `${row.accountName} · ${row.accountNumber}` : row.accountNumber}</span> : "—"}</TableCell>
                <TableCell><ToneBadge tone={row.status}>{row.status}</ToneBadge></TableCell>
                <TableCell>
                  {row.status === "owed" && row.accountNumber ? (
                    <span className="flex min-w-52 items-center gap-2">
                      <Input value={refs[row.id] ?? ""} placeholder="Transfer reference" onChange={(event) => setRefs((current) => ({ ...current, [row.id]: event.target.value }))} />
                      <Button type="button" size="sm" disabled={busy} onClick={() => void transfer(row)}>Mark transferred</Button>
                    </span>
                  ) : row.reference ?? "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Pager page={page} pages={pages} onPage={setPage} />
    </div>
  );
}
