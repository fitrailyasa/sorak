"use client";

import { m, useMotionTemplate, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import type { HTMLMotionProps } from "motion/react";

type TiltProps = HTMLMotionProps<"div"> & {
  /** Largest tilt in degrees. */
  max?: number;
  /** Spotlight colour that follows the pointer. */
  light?: string;
};

/** A 3D tilt surface with a pointer spotlight. Children sit above the light. */
export function Tilt({ max = 8, light = "rgba(255,255,255,0.35)", className, style, children, onPointerMove, onPointerLeave, ...rest }: TiltProps) {
  const reduce = useReducedMotion();
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const spring = { stiffness: 220, damping: 22, mass: 0.6 };
  const rx = useSpring(useTransform(py, [0, 1], [max, -max]), spring);
  const ry = useSpring(useTransform(px, [0, 1], [-max, max]), spring);
  const lx = useTransform(px, (v) => `${v * 100}%`);
  const ly = useTransform(py, (v) => `${v * 100}%`);
  const glow = useMotionTemplate`radial-gradient(420px circle at ${lx} ${ly}, ${light}, transparent 45%)`;
  const shine = useMotionValue(0);
  const opacity = useSpring(shine, { stiffness: 200, damping: 30 });

  return (
    <m.div
      {...rest}
      className={`tilt${className ? ` ${className}` : ""}`}
      style={{ ...style, rotateX: reduce ? 0 : rx, rotateY: reduce ? 0 : ry, transformPerspective: 900 }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        if (event.pointerType === "touch") return;
        const box = event.currentTarget.getBoundingClientRect();
        px.set((event.clientX - box.left) / box.width);
        py.set((event.clientY - box.top) / box.height);
        shine.set(1);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        px.set(0.5);
        py.set(0.5);
        shine.set(0);
      }}
    >
      {children as React.ReactNode}
      <m.span aria-hidden="true" className="tilt-light" style={{ background: glow, opacity }} />
    </m.div>
  );
}
