"use client";

import { Tight } from "@/components/landing/tight";
import { m, useMotionValueEvent, useScroll, useSpring } from "motion/react";
import { useRef, useState } from "react";

import { LiveTicket, type TicketStage } from "@/components/landing/live-ticket";
import { Tilt } from "@/components/motion/tilt";
import { AnimatePresence } from "motion/react";

const STEPS: { stage: TicketStage; title: string; body: string }[] = [
  { stage: "issued", title: "Create your account", body: "Register with your email and verify it once. The name you register is the name gate staff read when you walk in." },
  { stage: "checking", title: "Pass a quick check", body: "Every purchase attempt is checked before payment. Most fans go straight through and never see this step." },
  { stage: "held", title: "Pay in rupiah", body: "Your seats are held for 10 minutes while you pay through the checkout. If payment fails, nothing is assigned and you can try again." },
  { stage: "owned", title: "Find it in My tickets", body: "The ticket lands in your account with its own number and history. Nothing to install, no keys to keep, no extra fees." },
  { stage: "live", title: "Walk in with a live code", body: "When the doors open, your QR and a 6-digit backup code refresh every 30 seconds. One scan admits you, and the ticket is used." },
];

export function HowItWorks() {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.65", "end 0.75"] });
  const rail = useSpring(scrollYProgress, { stiffness: 220, damping: 40, mass: 0.5 });

  useMotionValueEvent(scrollYProgress, "change", (value) => {
    const next = Math.min(STEPS.length - 1, Math.max(0, Math.floor(value * STEPS.length)));
    setActive((current) => (current === next ? current : next));
  });

  return (
    <section className="lp-sec" id="how-it-works" ref={ref} aria-labelledby="how-title">
      <div className="lp-wrap lp-how">
        <div className="lp-how-copy">
          <div className="lp-head">
            <p className="lp-kicker"><span className="num">02</span> How it works</p>
            <h2 id="how-title" className="lp-h2"><Tight text="From drop to gate in five steps" /></h2>
            <p className="lp-sub">Scroll to follow one ticket through its life. The ownership record stays behind the scenes.</p>
          </div>
          <div className="lp-steps">
            <span className="lp-rail" aria-hidden="true">
              <m.span className="lp-rail-fill" style={{ scaleY: rail }} />
            </span>
            <ol>
              {STEPS.map((step, index) => (
                <li key={step.title} className="lp-step" data-active={index === active || undefined}>
                  <button type="button" className="lp-step-btn" onClick={() => setActive(index)} aria-current={index === active ? "step" : undefined}>
                    <span className="lp-step-n num">{index + 1}</span>
                    <span>
                      <span className="lp-step-title">{step.title}</span>
                      <span className="lp-step-body">{step.body}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div className="lp-how-art">
          <div className="lp-sticky">
            <div className="lp-stage-count num" aria-hidden="true">
              <AnimatePresence mode="popLayout" initial={false}>
                <m.span key={active} initial={{ y: "100%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-100%", opacity: 0 }} transition={{ type: "spring", bounce: 0.2, visualDuration: 0.35 }}>
                  {String(active + 1).padStart(2, "0")}
                </m.span>
              </AnimatePresence>
              <small>/ {String(STEPS.length).padStart(2, "0")}</small>
            </div>
            <Tilt max={6} className="lp-tilt-ticket" light="rgba(0,85,255,0.16)">
              <LiveTicket stage={STEPS[active].stage} />
            </Tilt>
          </div>
        </div>
      </div>
    </section>
  );
}
