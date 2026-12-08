"use client";

import { Tight } from "@/components/landing/tight";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";

const ROWS = [
  {
    topic: "Bots and extra accounts",
    without: "Scripts and stacks of accounts finish checkout before a real fan can.",
    with: "Every attempt is checked before payment. Unusual ones get a quick extra check or a smaller quantity, never a silent ban.",
  },
  {
    topic: "Resale with no ceiling",
    without: "A Rp500,000 ticket reappears on social media for millions.",
    with: "Resale happens on sorak only, at or below the organizer's cap: Rp550,000 at 110%.",
  },
  {
    topic: "Fake and double-sold tickets",
    without: "One screenshot of a QR gets sold to three different people.",
    with: "Each seat is issued once with its own number. The gate code changes every 30 seconds and admits once.",
  },
  {
    topic: "Buying from a stranger",
    without: "No record of who really holds the ticket until the gate turns you away.",
    with: "Ownership history is recorded on every ticket: issued, purchased, resold, admitted.",
  },
];

type Side = "without" | "with";

export function Why() {
  const [side, setSide] = useState<Side>("with");
  return (
    <section className="lp-sec" aria-labelledby="why-title">
      <div className="lp-wrap lp-why">
        <div className="lp-head">
          <p className="lp-kicker"><span className="num">01</span> Why sorak</p>
          <h2 id="why-title" className="lp-h2"><Tight text="Ticket drops feel rigged. Here is what changes." /></h2>
          <p className="lp-sub">Four problems sit under every chaotic drop. sorak answers each one in the product, not in the fine print.</p>
        </div>
        <div className="lp-switch" role="tablist" aria-label="Compare">
          {(["without", "with"] as Side[]).map((key) => (
            <button key={key} type="button" role="tab" aria-selected={side === key} className="lp-switch-btn" onClick={() => setSide(key)}>
              {side === key ? <m.span layoutId="why-pill" className="lp-switch-pill" transition={{ type: "spring", bounce: 0.15, visualDuration: 0.3 }} /> : null}
              <span className="lp-switch-label">{key === "without" ? "Without sorak" : "With sorak"}</span>
            </button>
          ))}
        </div>
        <ol className="lp-why-list" role="tabpanel">
          {ROWS.map((row) => (
            <li key={row.topic} className="lp-why-row" data-side={side}>
              <h3>{row.topic}</h3>
              <div className="lp-why-text">
                <AnimatePresence mode="wait" initial={false}>
                  <m.p key={side} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                    {row[side]}
                  </m.p>
                </AnimatePresence>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
