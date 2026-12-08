"use client";

import { AnimatePresence, m, useMotionValue, useSpring } from "motion/react";
import { useEffect, useRef, useState } from "react";

type Badge = { label: string; sub: string };

/**
 * One floating electric-blue capsule for the whole client site. Any element with
 * data-cursor="View details" (and optional data-cursor-sub) shows it while a mouse
 * hovers it. It trails the pointer on a spring and never appears on touch screens.
 */
export function CursorBadge() {
  const x = useMotionValue(-200);
  const y = useMotionValue(-200);
  const sx = useSpring(x, { stiffness: 520, damping: 38, mass: 0.45 });
  const sy = useSpring(y, { stiffness: 520, damping: 38, mass: 0.45 });
  const [enabled, setEnabled] = useState(false);
  const [badge, setBadge] = useState<Badge | null>(null);
  const last = useRef({ x: -200, y: -200 });

  useEffect(() => {
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const sync = () => setEnabled(fine.matches);
    sync();
    fine.addEventListener("change", sync);
    return () => fine.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const read = (target: Element | null) => {
      const el = target?.closest?.("[data-cursor]") as HTMLElement | null;
      if (!el) return null;
      return { label: el.dataset.cursor || "View details", sub: el.dataset.cursorSub || "" };
    };
    const apply = (next: Badge | null) =>
      setBadge((current) => (current?.label === next?.label && current?.sub === next?.sub ? current : next));
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") {
        apply(null);
        return;
      }
      last.current = { x: event.clientX, y: event.clientY };
      x.set(event.clientX);
      y.set(event.clientY);
      apply(read(event.target as Element | null));
    };
    const onScroll = () => apply(read(document.elementFromPoint(last.current.x, last.current.y)));
    const onLeave = () => apply(null);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("scroll", onScroll);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, [enabled, x, y]);

  if (!enabled) return null;
  return (
    <m.div className="cursor-badge" style={{ x: sx, y: sy }} aria-hidden="true">
      <AnimatePresence>
        {badge ? (
          <m.span
            key="pill"
            className="cursor-badge-pill"
            initial={{ opacity: 0, scale: 0.4, rotate: -8 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.4 }}
            transition={{ type: "spring", stiffness: 520, damping: 28 }}
          >
            <i />
            <span>{badge.label}</span>
            {badge.sub ? <small>{badge.sub}</small> : null}
          </m.span>
        ) : null}
      </AnimatePresence>
    </m.div>
  );
}
