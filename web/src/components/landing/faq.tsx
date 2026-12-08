"use client";

import { Tight } from "@/components/landing/tight";
import { PressLink } from "@/components/motion/press";
import { AnimatePresence, m } from "motion/react";
import { useState } from "react";

const LIMITS = [
  { title: "We can't stop a side deal on another app.", body: "We can make it a bad deal: the recorded price is capped, a screenshot of the code doesn't get anyone in, and entry is tied to the registered holder." },
  { title: "A real fan may sometimes get an extra check.", body: "When that happens it is a quick check or a smaller quantity, explained in plain words. A score alone never closes an account." },
];

const FAQ = [
  { q: "Do I need a special wallet or app?", a: "No. You pay in rupiah and your tickets live in My tickets. The ownership record is kept behind the scenes, with nothing to install, no keys to keep and no extra fees." },
  { q: "Can I send my ticket to a friend?", a: "Not as a gift or transfer in this release. If you can't go, list it on sorak at or below the cap and the same ticket number moves to the fan who buys it." },
  { q: "Why is my QR locked?", a: "Codes only appear from door time until the event ends. Before that the ticket shows when the doors open, so there is nothing to screenshot." },
  { q: "I paid but my ticket says Confirming.", a: "Your payment went through and the ownership record is still being written. There is no second payment button, and the ticket turns normal on its own." },
  { q: "What do gate staff see when they scan me?", a: "One result, plus your registered name and ticket class. They never see a risk score or your phone number." },
  { q: "Can I get a refund?", a: "Self-serve refunds are not part of the first release. If you can't attend, reselling on sorak at or below the cap is the way to recover your ticket." },
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="lp-sec lp-mist" id="faq" aria-labelledby="faq-title">
      <div className="lp-wrap lp-faq">
        <div>
          <p className="lp-kicker"><span className="num">06</span> Straight answers</p>
          <h2 id="faq-title" className="lp-h2"><Tight text="What sorak can and can't promise" /></h2>
          <div className="lp-limits">
            {LIMITS.map((item) => (
              <article key={item.title} className="lp-limit">
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </div>
        <div className="lp-acc">
          <h3 className="lp-acc-title">Questions fans ask</h3>
          {FAQ.map((item, index) => {
            const isOpen = open === index;
            return (
              <div key={item.q} className="lp-acc-item" data-open={isOpen || undefined}>
                <button type="button" className="lp-acc-q" aria-expanded={isOpen} aria-controls={`faq-${index}`} onClick={() => setOpen(isOpen ? null : index)}>
                  <span>{item.q}</span>
                  <span className="lp-plus" aria-hidden="true" />
                </button>
                <AnimatePresence initial={false}>
                  {isOpen ? (
                    <m.div id={`faq-${index}`} key="a" className="lp-acc-a" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: "easeOut" }}>
                      <p>{item.a}</p>
                    </m.div>
                  ) : null}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function FinalCta({ downloadUrl }: { downloadUrl: string }) {
  return (
    <section className="lp-final" aria-labelledby="final-title">
      <div className="lp-wrap lp-final-inner">
        <h2 id="final-title" className="lp-final-title"><Tight text="Your next concert, without the scramble." /></h2>
        <p>Find a show, pay in rupiah, and walk in with a code nobody can copy.</p>
        <div className="lp-ctas">
          <PressLink className="lp-btn light lg" href="/events">Browse Concerts</PressLink>
          <PressLink className="lp-btn outline-light lg" href="/organizer">Host an Event</PressLink>
          {downloadUrl.trim() ? (
            <a className="lp-btn outline-light lg" href={downloadUrl} target="_blank" rel="noopener noreferrer">Get the app</a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
