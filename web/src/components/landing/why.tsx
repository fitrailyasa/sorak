"use client";

import { Tight } from "@/components/landing/tight";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";

const ROWS = [
  {
    topic: "Bots and spare accounts",
    without: "Automated scripts and piles of extra accounts clear the queue while a fan is still typing.",
    with: "Payment waits until the attempt is scored. Most fans continue. A strange attempt gets one extra check or fewer tickets, and the account stays open.",
  },
  {
    topic: "Resale without a ceiling",
    without: "A ticket bought for Rp500,000 shows up again on social media priced in the millions.",
    with: "The only resale is on sorak, and it stops at the organizer's cap. At 110% that ceiling is Rp550,000.",
  },
  {
    topic: "The same seat sold twice",
    without: "A photo of one QR is offered to three buyers, and only one of them gets in.",
    with: "The seat is issued once, under one ticket number. The door code rotates every 30 seconds and works a single time.",
  },
  {
    topic: "A ticket from someone you don't know",
    without: "Nobody can say who holds the seat until the scanner turns you away.",
    with: "Every ticket keeps its own history: issued, bought, resold, and admitted.",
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
          <h2 id="why-title" className="lp-h2"><Tight text="Drops feel stacked against fans. This is what changes." /></h2>
          <p className="lp-sub">The same four problems sit inside a chaotic drop. The answer lives in the product, not in a footnote.</p>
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
