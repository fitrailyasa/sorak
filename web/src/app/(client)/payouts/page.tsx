"use client";

import { useEffect, useState, type FormEvent } from "react";

import { ClientLoading } from "@/components/client-loading";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";

type Account = { bank: string; accountName: string; accountNumber: string };

type PayoutRow = {
  id: string;
  amount: number;
  status: string;
  time: string;
  ticketNumber: string;
  sentAt: string | null;
  reference: string | null;
  eventName: string | null;
};

type Payouts = {
  mode: string;
  owed: number;
  sent: number;
  account: Account | null;
  rows: PayoutRow[];
};

export default function PayoutsPage() {
  const [body, setBody] = useState<Payouts | null>(null);
  const [bank, setBank] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Payouts>("/api/payouts")
      .then((next) => {
        setBody(next);
        if (next.account) {
          setBank(next.account.bank);
          setAccountName(next.account.accountName);
          setAccountNumber(next.account.accountNumber);
        }
        setError("");
      })
      .catch((caught) => {
        if (recoverAuth(caught, "/payouts") || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
        setBody({ mode: "", owed: 0, sent: 0, account: null, rows: [] });
      });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSaved("");
    setBusy(true);
    try {
      const next = await api<Payouts>("/api/payouts", {
        method: "PUT",
        body: JSON.stringify({ bank, accountName, accountNumber }),
      });
      setBody(next);
      setSaved("Bank account saved.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!body && !error) return <ClientLoading cards={2} />;

  const mode = body?.mode === "production" ? "Production" : body?.mode === "sandbox" ? "Sandbox" : "";

  return (
    <div className="fan-page pay-page">
      <header className="fan-head">
        <p className="fan-kicker">Resale</p>
        <h1>Payouts</h1>
        <p className="fan-lead">When a buyer pays for your listing, that price is owed to you. Save a bank account. An admin transfers it and records the reference.</p>
      </header>
      {error ? <p className="banner">{error}</p> : null}
      {body ? (
        <>
          <section className="card pay-money">
            <div>
              <span>Owed</span>
              <b className="num">{idr(body.owed)}</b>
            </div>
            <div>
              <span>Transferred</span>
              <b className="num">{idr(body.sent)}</b>
            </div>
            <p>{mode ? `${mode}. ` : ""}Only the active payment mode is listed. A sandbox payout is the same record and does not move money at a bank.</p>
          </section>
          <form className="card pay-form" onSubmit={(event) => void submit(event)}>
            <label>
              Bank *
              <input value={bank} maxLength={40} onChange={(event) => setBank(event.target.value)} autoComplete="organization" />
            </label>
            <label>
              Account name *
              <input value={accountName} maxLength={80} onChange={(event) => setAccountName(event.target.value)} autoComplete="name" />
            </label>
            <label>
              Account number *
              <input value={accountNumber} inputMode="numeric" maxLength={24} onChange={(event) => setAccountNumber(event.target.value)} autoComplete="off" />
            </label>
            <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save account"}</button>
            {saved ? <p className="pay-saved">{saved}</p> : null}
          </form>
          <section className="pay-list">
            <h2>This mode</h2>
            {body.rows.length === 0 ? <p className="fan-lead">No payouts in this payment mode yet.</p> : null}
            {body.rows.map((row) => (
              <article className="card pay-row" key={row.id}>
                <div>
                  <b>{row.eventName || "Listing"}</b>
                  <span className="num">{row.ticketNumber}</span>
                </div>
                <div>
                  <b className="num">{idr(row.amount)}</b>
                  <span>{row.status}</span>
                </div>
                <p>{when(row.time)}{row.reference ? ` · ${row.reference}` : ""}</p>
              </article>
            ))}
          </section>
        </>
      ) : null}
    </div>
  );
}
