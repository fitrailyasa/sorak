"use client";

import { ExternalLinkIcon, PencilIcon } from "lucide-react";
import Link from "next/link";
import { animate, m, useInView, useReducedMotion } from "motion/react";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ClientLoading } from "@/components/client-loading";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import { idr, when } from "@/lib/format";
import type { Overview } from "@/lib/types";

function CountUp({ to }: { to: number }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const [value, setValue] = useState(reduce ? to : 0);
  useEffect(() => {
    if (!seen) return;
    if (reduce) {
      setValue(to);
      return;
    }
    const controls = animate(0, to, { duration: 1, ease: [0.22, 1, 0.36, 1], onUpdate: (latest) => setValue(Math.round(latest)) });
    return () => controls.stop();
  }, [seen, to, reduce]);
  return <span ref={ref} className="num">{value.toLocaleString("en-US")}</span>;
}

export default function OverviewPage() {
  const params = useParams<{ eventId: string }>();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Overview>(`/api/organizer/events/${params.eventId}/overview`)
      .then(setOverview)
      .catch((caught) => {
        if (recoverAuth(caught, `/organizer/events/${params.eventId}`) || denyRole(caught)) return;
        setError(caught instanceof Error ? caught.message : "Failed.");
      });
  }, [params.eventId]);

  if (!overview && !error) return <ClientLoading cards={false} />;
  if (!overview) return <p className="banner">{error}</p>;

  const totals = overview.classes.reduce(
    (sum, item) => ({ issued: sum.issued + item.issuedCount, sold: sum.sold + item.sold, held: sum.held + item.held, admitted: sum.admitted + item.redeemed }),
    { issued: 0, sold: 0, held: 0, admitted: 0 },
  );
  const attempts = overview.risk.allowed + overview.risk.steppedUp + overview.risk.limited;
  const share = (value: number) => (attempts > 0 ? value / attempts : 0);

  return (
    <div className="fan-page org">
      <header className="org-head">
        <div className="fan-head">
          <p className="fan-kicker">Event overview</p>
          <h1>{overview.event.name}</h1>
          <p className="fan-lead">
            Sale <span className="num">{when(overview.event.saleOpen)}</span> – <span className="num">{when(overview.event.saleClose)}</span>
          </p>
        </div>
        <div className="row">
          <Link className="stamp" href={`/organizer/events/${overview.event.id}/edit`}><PencilIcon aria-hidden="true" />Edit</Link>
          <Link className="stamp ghost" href={`/events/${overview.event.id}`}><ExternalLinkIcon aria-hidden="true" />Public page</Link>
        </div>
      </header>

      <div className="org-stats">
        {[
          { label: "Published", value: totals.issued },
          { label: "Sold", value: totals.sold },
          { label: "Held now", value: totals.held },
          { label: "Admitted", value: totals.admitted },
        ].map((item, index) => (
          <m.div key={item.label} className="org-stat" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.06, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
            <span>{item.label}</span>
            <b><CountUp to={item.value} /></b>
          </m.div>
        ))}
      </div>

      <section className="org-section">
        <h2 className="fan-h2">Inventory</h2>
        <div className="org-table">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Published</th>
                <th>Available</th>
                <th>Sold</th>
                <th>Held</th>
                <th>Resale</th>
                <th>Admitted</th>
              </tr>
            </thead>
            <tbody>
              {overview.classes.map((ticketClass) => (
                <tr key={ticketClass.id}>
                  <td>
                    <strong>{ticketClass.name}</strong>
                    <br />
                    <span className="num org-face">{idr(ticketClass.facePrice)}</span>
                  </td>
                  <td className="num">{ticketClass.issuedCount}</td>
                  <td className="num">{ticketClass.remaining}</td>
                  <td className="num">{ticketClass.sold}</td>
                  <td className="num">{ticketClass.held}</td>
                  <td className="num">{ticketClass.listed}</td>
                  <td className="num">{ticketClass.redeemed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="org-bars" aria-hidden="true">
          {overview.classes.map((ticketClass) => {
            const total = Math.max(1, ticketClass.issuedCount);
            const parts = [
              { key: "sold", value: ticketClass.sold },
              { key: "held", value: ticketClass.held },
              { key: "listed", value: ticketClass.listed },
            ];
            return (
              <div key={ticketClass.id} className="org-bar">
                <span className="org-bar-name">{ticketClass.name}</span>
                <span className="org-bar-track">
                  {parts.map((part) => (
                    <m.i key={part.key} data-part={part.key} initial={{ width: 0 }} whileInView={{ width: `${(part.value / total) * 100}%` }} viewport={{ once: true }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} />
                  ))}
                </span>
              </div>
            );
          })}
          <p className="org-legend"><i data-part="sold" />Sold <i data-part="held" />Held <i data-part="listed" />On resale</p>
        </div>
      </section>

      <section className="org-section org-risk">
        <h2 className="fan-h2">Summary</h2>
        <p className="org-sentence">{overview.risk.sentence}</p>
        <p>
          Allowed {overview.risk.allowed}, short checks {overview.risk.steppedUp}, limited {overview.risk.limited}.
        </p>
        <div className="org-split" aria-hidden="true">
          <m.i data-part="allow" initial={{ flexGrow: 0 }} animate={{ flexGrow: share(overview.risk.allowed) }} transition={{ duration: 0.9 }} />
          <m.i data-part="step" initial={{ flexGrow: 0 }} animate={{ flexGrow: share(overview.risk.steppedUp) }} transition={{ duration: 0.9, delay: 0.1 }} />
          <m.i data-part="limit" initial={{ flexGrow: 0 }} animate={{ flexGrow: share(overview.risk.limited) }} transition={{ duration: 0.9, delay: 0.2 }} />
        </div>
        <p className="fan-muted">Counts only. No phone numbers, no biometrics, and no list of people.</p>
      </section>
    </div>
  );
}
