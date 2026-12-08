"use client";

import { cn } from "@/lib/utils";
import { ArrowUpRight } from "lucide-react";
import { useState, type ReactNode } from "react";

/**
 * ElasticGallery — an accordion of panels. The active panel takes four parts of the row
 * (flex-[4]) and the rest one part each, so hovering (desktop), clicking or tapping (touch),
 * or focusing with the keyboard springs a panel open.
 *
 * sorak changes to the original: a panel can render its own content (`render`) instead of a
 * photo, it can carry a short `body`, inactive panels show the step number (DM Mono) and a
 * vertical title (Anton), panels are focusable, and images use a plain <img> so no
 * next.config image domains are needed.
 */

export interface ElasticItem {
  id: string;
  title: string;
  category: string;
  /** Short line under the title when the panel is open. */
  body?: ReactNode;
  /** Photo background. Ignored when `render` is given. */
  src?: string;
  alt?: string;
  /** Custom panel content. Receives whether this panel is the open one. */
  render?: (active: boolean) => ReactNode;
  /** Panel surface: night (default), volt or paper. */
  tone?: "night" | "volt" | "paper";
  cta?: { label: string; href: string };
}

const PHOTO = (id: string) => `https://images.unsplash.com/photo-${id}?w=1400&h=1200&fit=crop&crop=entropy&q=80&auto=format`;

const DEMO: ElasticItem[] = [
  { id: "01", title: "Blue Hour", category: "Live", src: PHOTO("1499364615650-ec38552f4f34"), alt: "Band on a blue-lit stage" },
  { id: "02", title: "Laser Crowd", category: "Electronic", src: PHOTO("1514525253161-7a46d19cd819"), alt: "Crowd under coloured lasers" },
  { id: "03", title: "Main Stage", category: "Festival", src: PHOTO("1563841930606-67e2bce48b78"), alt: "Open-air festival stage" },
  { id: "04", title: "Confetti", category: "Arena", src: PHOTO("1492684223066-81342ee5ff30"), alt: "Confetti over an arena" },
  { id: "05", title: "Guitar", category: "Rock", src: PHOTO("1598387993441-a364f854c3e1"), alt: "Guitarist in blue light" },
];

const surface: Record<NonNullable<ElasticItem["tone"]>, string> = {
  night: "bg-[#090d16] text-white border-white/10",
  volt: "bg-[#0055ff] text-white border-[#0055ff]",
  paper: "bg-white text-[#090d16] border-[#e2e8f0]",
};

function ElasticGallery({
  items = DEMO,
  defaultId,
  label = "Gallery",
  className,
}: {
  items?: ElasticItem[];
  defaultId?: string;
  label?: string;
  className?: string;
}) {
  const [activeId, setActiveId] = useState<string>(defaultId ?? items[Math.floor(items.length / 2)]?.id ?? "");

  return (
    <div className={cn("w-full", className)} role="tablist" aria-label={label} aria-orientation="horizontal">
      {/* Fixed height on mobile and desktop keeps the flex animation stable */}
      <div className="eg-row flex h-[760px] w-full flex-col gap-2 md:h-[600px] md:flex-row md:gap-3">
        {items.map((item) => {
          const active = activeId === item.id;
          const tone = item.tone ?? "night";
          return (
            <div
              key={item.id}
              role="tab"
              tabIndex={0}
              aria-selected={active}
              aria-label={`${item.id} ${item.title}`}
              data-active={active || undefined}
              onMouseEnter={() => setActiveId(item.id)}
              onClick={() => setActiveId(item.id)}
              onFocus={() => setActiveId(item.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setActiveId(item.id);
                }
              }}
              className={cn(
                "eg-panel group relative min-h-0 min-w-0 cursor-pointer overflow-hidden rounded-[1.5rem] border outline-none",
                surface[tone],
                "transition-[flex,filter,box-shadow] duration-700 ease-[cubic-bezier(0.25,1,0.5,1)]",
                "focus-visible:ring-4 focus-visible:ring-[#0055ff]/40",
                active ? "flex-[4] shadow-[0_40px_80px_-40px_rgba(0,85,255,0.65)]" : "flex-[1] hover:brightness-110",
              )}
            >
              {/* Background: photo or custom render */}
              <div className="absolute inset-0 h-full w-full">
                {item.render ? (
                  item.render(active)
                ) : item.src ? (
                  <>
                    <img
                      src={item.src}
                      alt={item.alt ?? ""}
                      className={cn(
                        "h-full w-full object-cover transition-[transform,filter] duration-1000",
                        active ? "scale-100 brightness-100" : "scale-110 brightness-50",
                      )}
                    />
                    <div className={cn("absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent transition-opacity duration-500", active ? "opacity-100" : "opacity-0")} />
                  </>
                ) : null}
              </div>

              {/* Step number, always visible */}
              <span
                className={cn(
                  "eg-num absolute left-4 top-4 z-[2] font-[family-name:var(--font-dm-mono)] text-sm tabular-nums transition-opacity duration-500 md:left-5 md:top-5",
                  active ? "opacity-60" : "opacity-90",
                )}
              >
                {item.id}
              </span>

              {/* Open content: tag, title, body */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex flex-col justify-end p-4 md:p-7">
                <div
                  className={cn(
                    "flex flex-col gap-2 transition-all duration-500",
                    active ? "translate-y-0 opacity-100 delay-200" : "translate-y-12 opacity-0",
                  )}
                >
                  <span className="eg-tag w-fit rounded-full border border-current/30 bg-current/10 px-2.5 py-1 font-[family-name:var(--font-dm-mono)] text-[10px] uppercase tracking-[0.12em] backdrop-blur-md md:text-xs">
                    {item.category}
                  </span>
                  <p className="eg-title font-[family-name:var(--font-anton)] text-3xl uppercase leading-none md:text-5xl">{item.title}</p>
                  {item.body ? <p className="eg-body max-w-md text-sm leading-relaxed opacity-80 md:text-base">{item.body}</p> : null}
                  {item.cta ? (
                    <a href={item.cta.href} className="pointer-events-auto mt-1 inline-flex w-fit items-center gap-2 text-xs font-bold uppercase tracking-widest opacity-80 hover:opacity-100 md:text-sm">
                      {item.cta.label} <ArrowUpRight className="h-3 w-3 md:h-4 md:w-4" />
                    </a>
                  ) : null}
                </div>
              </div>

              {/* Closed content: vertical title (desktop) or a short label (mobile) */}
              <div
                className={cn(
                  "pointer-events-none absolute z-[2] transition-all duration-500",
                  "bottom-4 left-4 md:bottom-7 md:left-1/2 md:-translate-x-1/2",
                  active ? "scale-50 opacity-0" : "opacity-100 delay-300",
                )}
              >
                <span className="eg-vertical hidden whitespace-nowrap font-[family-name:var(--font-anton)] text-2xl uppercase tracking-[0.04em] [writing-mode:vertical-rl] rotate-180 md:block">
                  {item.title}
                </span>
                <span className="block font-[family-name:var(--font-anton)] text-lg uppercase md:hidden">{item.title}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export { ElasticGallery };
