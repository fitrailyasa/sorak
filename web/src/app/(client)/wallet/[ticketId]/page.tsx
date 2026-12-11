"use client";

import { ArrowLeftIcon, BadgeCheckIcon, TagIcon } from "lucide-react";
import Link from "next/link";
import { m, useReducedMotion } from "motion/react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { EventPoster } from "@/components/event-poster";
import { tap } from "@/components/motion/press";
import { Tilt } from "@/components/motion/tilt";
import { TicketCode } from "@/components/qr-block";
import { ApiError, api, denyRole, recoverAuth } from "@/lib/api-client";
import { concertFallback, eventImageSrc } from "@/lib/event-image";
import { idr, when } from "@/lib/format";
import type { DoorCode, TicketDetail, TicketProof } from "@/lib/types";

const ease = [0.22, 1, 0.36, 1] as const;

function shortKey(value: string) {
  if (value.length <= 12) return value;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export default function TicketPage() {
  const reduce = useReducedMotion();
  const params = useParams<{ ticketId: string }>();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [code, setCode] = useState<DoorCode | null>(null);
  const [proof, setProof] = useState<TicketProof | null>(null);
  const [codeMessage, setCodeMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    const detail = await api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`);
    setTicket(detail);
    return detail;
  }

  useEffect(() => {
    let cancel = false;
    api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`)
      .then((detail) => {
        if (!cancel) setTicket(detail);
      })
      .catch((caught: unknown) => {
        if (cancel) return;
        if (recoverAuth(caught, `/wallet/${params.ticketId}`) || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
    return () => {
      cancel = true;
    };
  }, [params.ticketId]);

  const codeState = ticket?.codeState;
  useEffect(() => {
    if (codeState !== "live") return;
    let stop = false;
    let timer = 0;
    async function pull() {
      let wait = 5000;
      try {
        const next = await api<DoorCode>(`/api/wallet/tickets/${params.ticketId}/code`);
        if (stop) return;
        setCode(next);
        setCodeMessage("");
        const ends = Date.parse(next.expiresAt);
        if (ends > Date.now()) wait = Math.max(1000, ends - Date.now() + 200);
      } catch (caught) {
        if (stop) return;
        if (caught instanceof ApiError && caught.code === "redeemed") {
          setCode(null);
          setCodeMessage("This ticket has already been used.");
          const detail = await api<TicketDetail>(`/api/wallet/tickets/${params.ticketId}`);
          if (!stop) setTicket(detail);
          return;
        }
        setCode(null);
        setCodeMessage(caught instanceof Error ? caught.message : "The code is not available.");
      }
      if (!stop) timer = window.setTimeout(() => void pull(), wait);
    }
    void pull();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [codeState, params.ticketId]);

  useEffect(() => {
    if (!ticket) return;
    let cancel = false;
    let timer = 0;
    const pull = () => {
      api<TicketProof>(`/api/wallet/tickets/${params.ticketId}/proof`)
        .then((body) => {
          if (cancel) return;
          setProof(body);
          if (body.devnetStatus === "pending" || body.devnetStatus === "unfunded") timer = window.setTimeout(pull, 5000);
        })
        .catch(() => {
          if (!cancel) setProof(null);
        });
    };
    pull();
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [ticket, params.ticketId]);

  async function cancelListing() {
    await api(`/api/tickets/${params.ticketId}/listing`, { method: "DELETE" });
    await load();
  }

  async function retry() {
    if (!ticket?.holdId) return;
    await api(`/api/checkout/holds/${ticket.holdId}/retry`, { method: "POST" });
    await load();
  }

  if (!ticket && !error) return <ClientLoading cards={false} />;
  if (!ticket) return <p className="banner">{error}</p>;

  const canSell = ticket.state === "owned" && ticket.resaleAllowed && ticket.codeState !== "past";
  const chainMint = proof?.devnet?.mint || ticket.mintAddress;
  const chainHref = proof?.devnet?.explorer || "";

  return (
    <div className="fan-page wt">
      <Link className="fan-back" href="/my-tickets"><ArrowLeftIcon aria-hidden="true" />My tickets</Link>

      <div className="wt-grid">
        <Tilt max={4} className="wt-tilt" light="rgba(0,85,255,0.14)">
          <m.article
            className="stub big"
            data-state={ticket.codeState}
            initial={reduce ? false : { opacity: 0, y: 30, rotateX: 12 }}
            animate={{ opacity: 1, y: 0, rotateX: 0 }}
            transition={{ duration: 0.8, ease }}
          >
            <div className="stub-banner">
              <EventPoster src={eventImageSrc(ticket.eventId, true)} fallback={concertFallback(ticket.eventId)} alt="" />
              <span className="stub-brand">sorak · admit one</span>
            </div>
            <div className="stub-main">
              <h1 className="stub-title">{ticket.eventName}</h1>
              <p className="fan-muted">
                {ticket.className} · <span className="num stub-no">{ticket.ticketNumber}</span>
              </p>
              <dl className="stub-facts">
                <div><dt>Holder</dt><dd>{ticket.holderName}</dd></div>
                <div><dt>Face price</dt><dd className="num">{idr(ticket.facePrice)}</dd></div>
                <div><dt>Doors</dt><dd className="num">{when(ticket.doorTime)}</dd></div>
                <div><dt>Starts</dt><dd className="num">{when(ticket.eventStart)}</dd></div>
              </dl>
              <p className="wt-auth"><BadgeCheckIcon aria-hidden="true" />{ticket.authenticity}</p>
              {chainHref ? (
                <p className="wt-explorer">
                  <a href={chainHref} target="_blank" rel="noreferrer">View on Solana explorer</a>
                </p>
              ) : null}
            </div>
            <div className="stub-tear" aria-hidden="true" />
            <div className="stub-side wide">
              <TicketCode state={ticket.codeState} value={code?.payload} doorTime={ticket.doorTime} expiresAt={code?.expiresAt} holder={ticket.holderName} fallback={code?.fallback} />
              {code?.signer ? <p className="fan-muted">Signed by <span className="num">{shortKey(code.signer)}</span></p> : null}
              {codeMessage && ticket.codeState !== "redeemed" && ticket.codeState !== "past" && ticket.codeState !== "early" ? <p className="fan-muted">{codeMessage}</p> : null}
            </div>
          </m.article>
        </Tilt>

        <div className="wt-side">
          {ticket.confirming ? (
            <div className="card wt-card">
              <p className="banner">Payment was received. Ownership is still being recorded. There is no second pay button.</p>
              <m.button type="button" onClick={() => void retry()} {...tap}>Record again</m.button>
            </div>
          ) : null}

          {ticket.state === "sold" ? (
            <div className="card wt-card">
              <p className="fan-kicker">Sold</p>
              <p>
                This ticket has moved to the buyer.
                {ticket.payoutStatus === "sent"
                  ? <> The transfer of <span className="num wt-price">{idr(ticket.payoutAmount ?? 0)}</span> is recorded.</>
                  : <> <span className="num wt-price">{idr(ticket.payoutAmount ?? 0)}</span> is owed to you.</>}
              </p>
              <Link className="stamp" href="/payouts">Payouts</Link>
            </div>
          ) : null}

          {ticket.state === "listed" ? (
            <div className="card wt-card">
              <p className="fan-kicker"><TagIcon aria-hidden="true" /> On resale</p>
              <p>Listed at <span className="num wt-price">{idr(ticket.listingPrice ?? 0)}</span>. The door code is hidden.</p>
              <m.button type="button" className="ghost" onClick={() => void cancelListing()} {...tap}>Cancel listing</m.button>
            </div>
          ) : null}

          {canSell ? (
            <div className="card wt-card">
              <p className="fan-kicker">Can&apos;t go?</p>
              <p>Resell on sorak at or below the cap of <span className="num">{ticket.maxResalePrice !== null ? idr(ticket.maxResalePrice) : "the organizer's limit"}</span>. The same ticket number moves to the fan who buys it.</p>
              <Link className="stamp" href={`/wallet/${ticket.id}/sell`}>Sell</Link>
            </div>
          ) : null}

          <section className="card wt-card">
            <h2>History</h2>
            <ol className="timeline">
              {ticket.history.map((item, index) => (
                <m.li key={`${item.type}-${item.time}`} initial={reduce ? false : { opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + index * 0.06 }}>
                  <span className="timeline-dot" aria-hidden="true" />
                  <span className="num timeline-time">{when(item.time)}</span>
                  <span>{item.summary}</span>
                </m.li>
              ))}
            </ol>
          </section>

          <details className="card wt-details">
            <summary>Check details</summary>
            <p>
              Reference:{" "}
              {chainHref ? (
                <a className="num" href={chainHref} target="_blank" rel="noreferrer">{chainMint}</a>
              ) : (
                <span className="num">{ticket.mintAddress}</span>
              )}
            </p>
            {proof?.devnet ? (
              <p>
                Solana devnet token <span className="num">{shortKey(proof.devnet.mint)}</span> is {proof.devnet.state}.{" "}
                <a href={proof.devnet.explorer} target="_blank" rel="noreferrer">Address</a>
                {" · "}
                <a href={proof.devnet.transaction} target="_blank" rel="noreferrer">Transaction</a>
              </p>
            ) : null}
            {proof?.devnetStatus === "pending" ? <p>A public copy of this ticket is being written to Solana devnet.</p> : null}
            {proof?.devnetStatus === "unfunded" && proof.devnetPayer ? (
              <p>
                The public copy needs devnet SOL on <span className="num">{proof.devnetPayer}</span>. Request it at{" "}
                <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>, then open this ticket again.
              </p>
            ) : null}
            {proof ? <p>{proof.matches ? `In-memory program ${shortKey(proof.programId)} matches this ticket (${proof.chainState}).` : `In-memory program ${shortKey(proof.programId)} does not match this ticket yet.`}</p> : null}
            <p>The sale rules run in this server&apos;s in-memory program. The explorer link is a frozen Token-2022 NFT on devnet.</p>
          </details>
          {error ? <p className="banner">{error}</p> : null}
        </div>
      </div>
    </div>
  );
}
