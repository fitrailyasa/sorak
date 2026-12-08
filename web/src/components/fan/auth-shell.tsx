"use client";

import { m, useReducedMotion } from "motion/react";

const PHOTO = "https://images.unsplash.com/photo-1540039155733-5bb30b53aa14?w=1200&q=70&auto=format&fit=crop";

/** Split auth layout: a concert-stage panel on the left, the form on the right. */
export function AuthShell({
  kicker,
  title,
  intro,
  children,
  slogan = ["Fans first.", "Every drop."],
  step,
}: {
  kicker: string;
  title: string;
  intro?: React.ReactNode;
  children: React.ReactNode;
  slogan?: [string, string];
  /** e.g. "Step 2 of 3" for the sign-up path */
  step?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <div className="auth">
      <m.aside className="auth-stage" aria-hidden="true" initial={reduce ? false : { opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>
        <img src={PHOTO} alt="" className="auth-photo" />
        <div className="auth-stage-copy">
          <span className="auth-stage-kicker">sorak · tickets for real fans</span>
          <p className="auth-slogan">{slogan[0]}<br /><span>{slogan[1]}</span></p>
          <m.div className="auth-mini" animate={reduce ? undefined : { y: [0, -8, 0], rotate: [-3, -1, -3] }} transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}>
            <span className="auth-mini-top"><b>SRK-1001</b><i>ADMIT ONE</i></span>
            <span className="auth-mini-mid">Numbered · Capped resale · Live QR</span>
            <span className="auth-mini-price num">Rp850,000</span>
          </m.div>
        </div>
      </m.aside>
      <m.section className="auth-panel" initial={reduce ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.08 }}>
        <div className="auth-head">
          <p className="fan-kicker">{kicker}{step ? <span className="auth-step num">{step}</span> : null}</p>
          <h1>{title}</h1>
          {intro ? <div className="fan-lead">{intro}</div> : null}
        </div>
        <div className="auth-form">{children}</div>
      </m.section>
    </div>
  );
}
