"use client";

import { ShieldCheckIcon } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

import { AuthShell } from "@/components/fan/auth-shell";
import { tap } from "@/components/motion/press";
import { api, denyRole, recoverAuth } from "@/lib/api-client";
import type { PersonView } from "@/lib/types";

export default function StepUpPage() {
  const reduce = useReducedMotion();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState({ eventId: "", classId: "", ticketId: "", quantity: "1" });

  useEffect(() => {
    api<{ person: PersonView | null; permissions?: { key: string }[] }>("/api/me")
      .then((body) => {
        if (!body.person) {
          window.location.href = `/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`;
          return;
        }
        if (!body.permissions?.some((item) => item.key === "tickets.buy")) window.location.replace("/");
      })
      .catch(() => {
        window.location.href = "/login?next=/step-up";
      });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const keep = (value: string | null) => (value && /^[A-Za-z0-9-]{1,80}$/.test(value) ? value : "");
    const quantity = params.get("quantity") ?? "1";
    setQuery({
      eventId: keep(params.get("eventId")),
      classId: keep(params.get("classId")),
      ticketId: keep(params.get("ticketId")),
      quantity: /^\d{1,2}$/.test(quantity) ? quantity : "1",
    });
  }, []);

  async function finish(pass: boolean) {
    setMessage("");
    setBusy(true);
    try {
      const result = await api<{ passed: boolean }>("/api/step-up", { method: "POST", body: JSON.stringify({ pass }) });
      if (!result.passed) {
        setMessage("The check did not pass. Nothing was charged.");
        setBusy(false);
        return;
      }
      const hold = await api<{ hold: { id: string } }>("/api/checkout/holds", {
        method: "POST",
        body: JSON.stringify(query.ticketId ? { ticketId: query.ticketId } : { classId: query.classId, quantity: Number(query.quantity) }),
      });
      window.location.href = `/checkout?hold=${hold.hold.id}`;
    } catch (caught) {
      setBusy(false);
      if (recoverAuth(caught, `/events/${query.eventId}`) || denyRole(caught)) return;
      setMessage(caught instanceof Error ? caught.message : "Failed.");
    }
  }

  const count = Number(query.quantity) || 1;

  return (
    <AuthShell kicker="Before payment" title="Short check" intro="We need a short check before payment." slogan={["Fair drops.", "For every fan."]}>
      <div className="stepup">
        <m.span className="stepup-icon" aria-hidden="true" initial={reduce ? false : { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", bounce: 0.4, delay: 0.2 }}>
          <ShieldCheckIcon />
          {reduce ? null : <m.i animate={{ scale: [1, 1.6], opacity: [0.35, 0] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }} />}
        </m.span>
        <ul className="stepup-points">
          <li>This is a routine extra check that keeps the allotment fair. It is not a judgement about you.</li>
          <li>Passing it opens checkout for up to <span className="num">{count}</span> {count === 1 ? "ticket" : "tickets"}, held for 10 minutes.</li>
          <li>Nothing is charged before checkout. If you stop here, no seats are kept.</li>
        </ul>
        <div className="row stepup-actions">
          <m.button type="button" className="auth-submit" onClick={() => void finish(true)} disabled={busy} {...tap}>
            Continue the check
          </m.button>
          <m.button type="button" className="ghost" onClick={() => void finish(false)} disabled={busy} {...tap}>
            Cancel
          </m.button>
        </div>
        <AnimatePresence>
          {message ? <m.p key="msg" className="banner" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{message}</m.p> : null}
        </AnimatePresence>
      </div>
    </AuthShell>
  );
}
