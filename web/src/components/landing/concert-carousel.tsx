"use client";

import { useEffect, useMemo, useState } from "react";

import { concertCards } from "@/components/landing/concert-scenes";
import { WarpCarousel } from "@/components/ui/warp-carousel";

const SANS = '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
const MONO = '"DM Mono", ui-monospace, monospace';

/** Full-bleed hero ring: four real-world concert scenes, edge to edge on the dark stage. */
export function ConcertCarousel() {
  const [fonts, setFonts] = useState({ sans: SANS, mono: MONO });

  useEffect(() => {
    const root = document.querySelector(".site");
    if (!root) return;
    const style = getComputedStyle(root);
    const sans = style.getPropertyValue("--font-inter-tight").trim();
    const mono = style.getPropertyValue("--font-dm-mono").trim();
    setFonts({ sans: sans ? `${sans}, ${SANS}` : SANS, mono: mono ? `${mono}, ${MONO}` : MONO });
  }, []);

  const cards = useMemo(() => concertCards(fonts), [fonts]);

  return (
    <div className="lp-carousel">
      <WarpCarousel
        cards={cards}
        background="#090D16"
        font={fonts.sans}
        fit="cover"
        coverFill={0.74}
        interval={4.2}
        ariaLabel="Concert scenes on sorak"
        style={{ width: "100%", height: "100%", minHeight: 0, aspectRatio: "auto" }}
      />
    </div>
  );
}
