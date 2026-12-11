"use client";

import Link from "next/link";
import { m } from "motion/react";
import { useEffect, useState } from "react";

import { Notice, ToneBadge } from "@/app/(admin)/admin/chrome";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { idr } from "@/lib/format";
import { useGrants } from "@/lib/grants";

type Counts = { open: number; confirming: number; paid: number; failed: number; cancelled: number; expired: number };
type Dash = {
  ready?: {
    email: boolean;
    payment: { provider: string; mode: string; ready: boolean };
    google: boolean;
    phoneCodes: boolean;
    chain: { cluster: string; programId: string; publicKeySet: boolean };
  };
  events?: { draft: number; published: number };
  categories?: number;
  tickets?: { issued: number; held: number; owned: number; listed: number; redeemed: number };
  risk?: { allowed: number; steppedUp: number; limited: number; sentence: string };
  payments?: { sandbox: Counts; production: Counts; activeMode: string };
  revenue?: { sandbox: number; production: number; activeMode: string };
  accounts?: { total: number; unverified: number };
};

const payStatuses = ["open", "confirming", "paid", "failed", "cancelled", "expired"] as const;

function CountLink({ href, label, hint, value, index, tone }: { href: string; label: string; hint: string; value: string; index: number; tone?: string }) {
  return (
    <m.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: index * 0.04 }}>
      <Link href={href} className="dash-link">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {tone ? <ToneBadge tone={tone}>{value}</ToneBadge> : <strong className="dash-value">{value}</strong>}
            <span className="text-xs text-muted-foreground">{hint}</span>
          </CardContent>
        </Card>
      </Link>
    </m.div>
  );
}

export default function AdminHome() {
  const [dash, setDash] = useState<Dash | null>(null);
  const [error, setError] = useState("");
  const grants = useGrants();

  useEffect(() => {
    if (!grants.ready || !grants.can("view-dashboard")) return;
    api<Dash>("/api/admin/dashboard")
      .then(setDash)
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, [grants.ready]);

  const payments = dash?.payments;
  const payMode = payments?.activeMode === "production" ? "production" : "sandbox";
  let card = 0;

  return (
    <div className="grid gap-8">
      <div className="page-head">
        <h1>Dashboard</h1>
        <p className="text-sm">The sale, from a draft through the door. Each count is the whole site, and each card opens its list.</p>
      </div>
      {grants.ready && !grants.can("view-dashboard") ? <Notice>You do not have permission.</Notice> : null}
      {error ? <Notice>{error}</Notice> : null}

      {dash?.ready ? (
        <section className="grid gap-3">
          <h2 className="text-base font-semibold">Whether this sale can run</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <CountLink index={card++} href="/admin/settings" label="Email" hint="SMTP host and sender" value={dash.ready.email ? "Ready" : "Empty"} tone={dash.ready.email ? "set" : "empty"} />
            <CountLink index={card++} href="/admin/settings" label="Payment" hint={`${dash.ready.payment.provider} · ${dash.ready.payment.mode}`} value={dash.ready.payment.ready ? "Ready" : "Empty"} tone={dash.ready.payment.ready ? "set" : "empty"} />
            <CountLink index={card++} href="/admin/settings" label="Google" hint="Sign-in keys" value={dash.ready.google ? "Set" : "Empty"} tone={dash.ready.google ? "set" : "empty"} />
            <CountLink index={card++} href="/admin/settings" label="Phone codes" hint="After the email code" value={dash.ready.phoneCodes ? "Required" : "Off"} tone={dash.ready.phoneCodes ? "required" : "off"} />
            <CountLink index={card++} href="/admin/settings" label="Chain key" hint={dash.ready.chain.cluster || "Door key"} value={dash.ready.chain.publicKeySet ? "Set" : "Empty"} tone={dash.ready.chain.publicKeySet ? "set" : "empty"} />
          </div>
        </section>
      ) : null}

      {dash && (dash.events || dash.tickets || typeof dash.categories === "number") ? (
        <section className="grid gap-3">
          <h2 className="text-base font-semibold">Where tickets are</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {dash.events ? <CountLink index={card++} href="/admin/events?status=draft" label="Drafts" hint="Nothing issued" value={dash.events.draft.toLocaleString("en-US")} /> : null}
            {dash.events ? <CountLink index={card++} href="/admin/events?status=published" label="Published" hint="Allotment can exist" value={dash.events.published.toLocaleString("en-US")} /> : null}
            {typeof dash.categories === "number" ? <CountLink index={card++} href="/admin/categories" label="Categories" hint="Ticket classes" value={dash.categories.toLocaleString("en-US")} /> : null}
            {dash.tickets ? <CountLink index={card++} href="/admin/tickets?state=issued" label="Available" hint="Still at face price" value={dash.tickets.issued.toLocaleString("en-US")} /> : null}
            {dash.tickets ? <CountLink index={card++} href="/admin/tickets?state=held" label="In checkout" hint="Held for 10 minutes" value={dash.tickets.held.toLocaleString("en-US")} /> : null}
            {dash.tickets ? <CountLink index={card++} href="/admin/tickets?state=owned" label="Sold" hint="Paid, not listed" value={dash.tickets.owned.toLocaleString("en-US")} /> : null}
            {dash.tickets ? <CountLink index={card++} href="/admin/tickets?state=listed" label="On resale" hint="At or below the cap" value={dash.tickets.listed.toLocaleString("en-US")} /> : null}
            {dash.tickets ? <CountLink index={card++} href="/admin/tickets?state=redeemed" label="Admitted" hint="Scanned at the door" value={dash.tickets.redeemed.toLocaleString("en-US")} /> : null}
          </div>
          {dash.risk ? (
            <p className="text-sm text-muted-foreground">
              {dash.risk.sentence} Allowed {dash.risk.allowed.toLocaleString("en-US")}, short checks {dash.risk.steppedUp.toLocaleString("en-US")}, limited {dash.risk.limited.toLocaleString("en-US")}. Counts only.
            </p>
          ) : null}
        </section>
      ) : null}

      {payments ? (
        <section className="grid gap-3">
          <h2 className="text-base font-semibold">Where the money and the accounts are</h2>
          <div className="grid gap-3">
            <h3 className="text-sm font-medium capitalize text-muted-foreground">{payMode}</h3>
            {dash?.revenue ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <CountLink
                  index={card++}
                  href="/admin/transactions?status=paid"
                  label="Collected"
                  hint="Paid checkouts in the active payment mode"
                  value={idr(payMode === "production" ? dash.revenue.production : dash.revenue.sandbox)}
                />
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
              {payStatuses.map((status) => {
                const bucket = payMode === "production" ? payments.production : payments.sandbox;
                return (
                  <CountLink
                    key={status}
                    index={card++}
                    href={`/admin/transactions?status=${status}`}
                    label={status}
                    hint="Active payment mode"
                    value={bucket[status].toLocaleString("en-US")}
                  />
                );
              })}
            </div>
          </div>
          {dash?.accounts ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <CountLink index={card++} href="/admin/users" label="Accounts" hint="Every person" value={dash.accounts.total.toLocaleString("en-US")} />
              <CountLink index={card++} href="/admin/users" label="Unverified" hint="Email not confirmed yet" value={dash.accounts.unverified.toLocaleString("en-US")} />
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
