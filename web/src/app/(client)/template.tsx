"use client";

import { m, useReducedMotion } from "motion/react";

/** Client page transition. A template remounts on every navigation, so each page eases in. */
export default function ClientTemplate({ children }: { children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <m.div
      className="page-in"
      initial={reduce ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </m.div>
  );
}
