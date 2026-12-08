"use client";

import { useMotionValueEvent, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useState } from "react";

/** A number that springs to its new value. Renders in DM Mono tabular figures. */
export function RollingNumber({ value, format, className = "num" }: { value: number; format: (value: number) => string; className?: string }) {
  const reduce = useReducedMotion();
  const spring = useSpring(value, { stiffness: 170, damping: 26 });
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (reduce) {
      spring.jump(value);
      setShown(value);
    } else spring.set(value);
  }, [spring, value, reduce]);
  useMotionValueEvent(spring, "change", (latest) => setShown(latest));
  return <span className={className}>{format(Math.round(shown))}</span>;
}
