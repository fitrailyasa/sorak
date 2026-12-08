"use client";

import { Tight } from "@/components/landing/tight";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";

const RESULTS = [
  { key: "admit", word: "Admit", when: "A live code, a ticket you own, the first scan, inside the door window.", shows: "Gate staff see your registered name and ticket class, then the ticket is marked used." },
  { key: "used", word: "Already used", when: "This ticket was scanned before.", shows: "Even if the phone still shows the last code, a second scan never admits." },
  { key: "expired", word: "Code expired", when: "The code is from an earlier 30-second window, or it is not genuine.", shows: "A screenshot sent around the group chat stops working within seconds." },
  { key: "invalid", word: "Not valid", when: "The ticket is listed for resale, still in checkout, outside its door window, or unknown.", shows: "Listed tickets have no live code, so the seller cannot walk in with them." },
] as const;

const OUTCOMES = [
  { key: "allow", title: "Straight to checkout", tag: "Most fans", body: "No extra steps and no talk about bots. You pick a quantity and pay." },
  { key: "step", title: "A quick extra check", tag: "Sometimes", body: "If an attempt looks unusual, we ask for one more check in plain words. Pass it and checkout opens. Nothing is charged before that." },
  { key: "limit", title: "A smaller quantity", tag: "Sometimes", body: "We may offer fewer tickets for this drop, for example up to 1. Accept it or leave, with no charge either way." },
] as const;

export function GateResults() {
  const [tab, setTab] = useState<(typeof RESULTS)[number]["key"]>("admit");
  const current = RESULTS.find((item) => item.key === tab) ?? RESULTS[0];
  return (
    <section className="lp-sec" aria-labelledby="gate-title">
      <div className="lp-wrap lp-gate">
        <div className="lp-head">
          <h2 id="gate-title" className="lp-h2"><Tight text="At the gate, one clear answer" /></h2>
          <p className="lp-sub">The code on your phone only appears when the doors open and changes every 30 seconds. Gate staff get one of four results.</p>
        </div>
        <div className="lp-tabs" role="tablist" aria-label="Scan results">
          {RESULTS.map((item) => (
            <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} className="lp-tab" onClick={() => setTab(item.key)}>
              {item.word}
              {tab === item.key ? <m.span layoutId="gate-underline" className="lp-tab-line" transition={{ type: "spring", bounce: 0.15, visualDuration: 0.3 }} /> : null}
            </button>
          ))}
        </div>
        <div className="lp-gate-panel" role="tabpanel" data-ok={current.key === "admit" || undefined}>
          <AnimatePresence mode="wait" initial={false}>
            <m.div key={current.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: "easeOut" }} className="lp-gate-inner">
              <p className="lp-gate-word">{current.word}</p>
              <dl>
                <div><dt>When</dt><dd>{current.when}</dd></div>
                <div><dt>What it means</dt><dd>{current.shows}</dd></div>
              </dl>
            </m.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

export function Checks() {
  const [open, setOpen] = useState<string>("allow");
  return (
    <section className="lp-sec lp-mist" aria-labelledby="checks-title">
      <div className="lp-wrap">
        <div className="lp-head">
          <h2 id="checks-title" className="lp-h2"><Tight text="If a purchase gets a second look" /></h2>
          <p className="lp-sub">Before payment, each attempt is checked for patterns that look like bots or coordinated accounts. A check is never an accusation, and there is no ban button.</p>
        </div>
        <m.div className="lp-outcomes" layout>
          {OUTCOMES.map((item) => {
            const isOpen = open === item.key;
            return (
              <m.article key={item.key} layout className="lp-outcome" data-open={isOpen || undefined} transition={{ type: "spring", bounce: 0.1, visualDuration: 0.35 }}>
                <m.button layout="position" type="button" className="lp-outcome-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? "" : item.key)}>
                  <span className="lp-outcome-tag">{item.tag}</span>
                  <span className="lp-outcome-title">{item.title}</span>
                  <span className="lp-plus" aria-hidden="true" />
                </m.button>
                <AnimatePresence initial={false}>
                  {isOpen ? (
                    <m.p key="body" className="lp-outcome-body" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25, ease: "easeOut" }}>
                      {item.body}
                    </m.p>
                  ) : null}
                </AnimatePresence>
              </m.article>
            );
          })}
        </m.div>
      </div>
    </section>
  );
}
