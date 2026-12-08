"use client";

import { m } from "motion/react";

import { tap } from "@/components/motion/press";

/** Pill switch with a sliding highlight (layoutId). `id` must be unique on the page. */
export function Segmented<T extends string>({
  id,
  label,
  items,
  value,
  onChange,
  tone = "night",
}: {
  id: string;
  label: string;
  items: readonly { key: T; label: string; count?: number }[];
  value: T;
  onChange: (key: T) => void;
  tone?: "night" | "volt";
}) {
  return (
    <div className={`seg seg-${tone}`} role="group" aria-label={label}>
      {items.map((item) => (
        <m.button key={item.key} type="button" className="seg-btn" aria-pressed={value === item.key} onClick={() => onChange(item.key)} {...tap}>
          {value === item.key ? <m.span layoutId={id} className="seg-pill" transition={{ type: "spring", bounce: 0.15, visualDuration: 0.4 }} /> : null}
          <span className="seg-label">
            {item.label}
            {item.count !== undefined ? <span className="seg-count num">{item.count}</span> : null}
          </span>
        </m.button>
      ))}
    </div>
  );
}
