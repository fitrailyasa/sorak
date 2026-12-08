"use client";

import { Tight } from "@/components/landing/tight";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";

const OUTCOMES = [
  { key: "allow", title: "Straight to checkout", tag: "Most fans", body: "No extra steps and no talk about bots. You pick a quantity and pay." },
  { key: "step", title: "A quick extra check", tag: "Sometimes", body: "If an attempt looks unusual, we ask for one more check in plain words. Pass it and checkout opens. Nothing is charged before that." },
  { key: "limit", title: "A smaller quantity", tag: "Sometimes", body: "We may offer fewer tickets for this drop, for example up to 1. Accept it or leave, with no charge either way." },
] as const;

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
