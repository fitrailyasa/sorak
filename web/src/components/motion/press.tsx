"use client";

import Link from "next/link";
import { m, useReducedMotion } from "motion/react";

type PressLinkProps = React.ComponentProps<typeof Link> & { wrapClassName?: string };

/** A link with a spring press: it dips on tap and lifts on hover. */
export function PressLink({ wrapClassName, ...props }: PressLinkProps) {
  const reduce = useReducedMotion();
  return (
    <m.span
      className={`press${wrapClassName ? ` ${wrapClassName}` : ""}`}
      whileHover={reduce ? undefined : { y: -2 }}
      whileTap={{ scale: 0.95 }}
      transition={{ type: "spring", stiffness: 500, damping: 30 }}
    >
      <Link {...props} />
    </m.span>
  );
}

export const tap = { whileTap: { scale: 0.95 }, transition: { type: "spring" as const, stiffness: 500, damping: 30 } };
