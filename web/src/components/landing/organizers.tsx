"use client";

import { Tight } from "@/components/landing/tight";
import { PressLink } from "@/components/motion/press";
import { Tilt } from "@/components/motion/tilt";
import { animate, m, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

const INVENTORY = [
  { name: "Festival", issued: 1200, sold: 846, held: 18, listed: 7 },
  { name: "VIP", issued: 300, sold: 211, held: 6, listed: 2 },
];

function CountUp({ to, start }: { to: number; start: boolean }) {
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce ? to : 0);
  useEffect(() => {
    if (!start) return;
    if (reduce) {
      setValue(to);
      return;
    }
    const controls = animate(0, to, { duration: 1.1, ease: [0.22, 1, 0.36, 1], onUpdate: (latest) => setValue(Math.round(latest)) });
    return () => controls.stop();
  }, [start, to, reduce]);
  return <span className="num">{value.toLocaleString("en-US")}</span>;
}

export function Organizers() {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.4 });
  return (
    <section className="lp-sec" id="organizers" aria-labelledby="org-title">
      <div className="lp-wrap lp-org">
        <div className="lp-org-copy">
          <p className="lp-kicker"><span className="num">05</span> Organizers</p>
          <h2 id="org-title" className="lp-h2"><Tight text="For organizers: a drop your fans can win" /></h2>
          <ul className="lp-ticks">
            <li><b>Publish a fixed allotment.</b> Each seat becomes one numbered ticket. Publishing twice never issues a second set.</li>
            <li><b>Set the rules once.</b> Face price, a limit per fan, and a resale cap, with a 110% suggestion shown in rupiah.</li>
            <li><b>Watch the drop.</b> Sold, held, listed and admitted per class, plus a plain-language summary of suspicious attempts.</li>
            <li><b>Keep fans' data private.</b> You see counts, never phone numbers and never a list of accused fans.</li>
          </ul>
          <PressLink className="lp-btn solid lg" href="/organizer">Host an Event</PressLink>
        </div>
        <Tilt max={5} className="lp-org-tilt" light="rgba(0,85,255,0.12)">
        <div className="lp-org-panel" ref={ref} aria-label="Example event overview">
          <div className="lp-org-top">
            <span className="lp-org-name">Jakarta Soundfest</span>
            <span className="lp-badge tone-on">On sale</span>
          </div>
          <p className="lp-org-sentence">
            <CountUp to={240} start={seen} /> suspicious purchase attempts from <CountUp to={12} start={seen} /> groups.
          </p>
          <div className="lp-org-stats">
            <div><b><CountUp to={1880} start={seen} /></b><span>Allowed</span></div>
            <div><b><CountUp to={180} start={seen} /></b><span>Stepped up</span></div>
            <div><b><CountUp to={60} start={seen} /></b><span>Limited</span></div>
          </div>
          <div className="lp-org-bars">
            {INVENTORY.map((row) => (
              <div key={row.name} className="lp-bar">
                <div className="lp-bar-head">
                  <span>{row.name}</span>
                  <span className="num">{row.sold.toLocaleString("en-US")} / {row.issued.toLocaleString("en-US")} sold</span>
                </div>
                <div className="lp-bar-track">
                  <m.span className="lp-bar-sold" initial={{ scaleX: 0 }} animate={{ scaleX: seen ? row.sold / row.issued : 0 }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} />
                </div>
                <div className="lp-bar-legend num">Held {row.held} · Listed {row.listed} · Available {(row.issued - row.sold - row.held - row.listed).toLocaleString("en-US")}</div>
              </div>
            ))}
          </div>
          <p className="lp-org-foot">Example overview. No phone numbers, no biometrics.</p>
        </div>
        </Tilt>
      </div>
    </section>
  );
}
