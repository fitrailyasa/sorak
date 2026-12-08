import { Faq, FinalCta } from "@/components/landing/faq";
import { Checks } from "@/components/landing/gate-and-checks";
import { HelixHero } from "@/components/landing/helix-hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { VelocityMarquee } from "@/components/landing/marquee";
import { Organizers } from "@/components/landing/organizers";
import { Rules } from "@/components/landing/rules";
import { ScanSim } from "@/components/landing/scan-sim";
import type { LandingEvent } from "@/components/landing/shared";
import { Why } from "@/components/landing/why";
import { loadPublic } from "@/lib/site";
import type { EventCard } from "@/lib/types";
import "./landing.css";

async function loadEvents(): Promise<EventCard[]> {
  const api = process.env.API_URL || "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${api}/api/events`, { cache: "no-store" });
    if (!response.ok) return [];
    const body = (await response.json()) as { events?: EventCard[] };
    return Array.isArray(body.events) ? body.events : [];
  } catch {
    return [];
  }
}

export default async function HomePage() {
  const [site, events] = await Promise.all([loadPublic(), loadEvents()]);
  const list: LandingEvent[] = events.map(({ id, name, venue, start, lowestFacePrice, soldOut, phase, hasImage }) => ({ id, name, venue, start, lowestFacePrice, soldOut, phase, hasImage }));
  return (
    <div className="lp">
      <HelixHero events={list} />
      <VelocityMarquee />
      <Why />
      <HowItWorks />
      <Rules />
      <ScanSim />
      <Checks />
      <Organizers />
      <Faq />
      <FinalCta downloadUrl={site.downloadUrl} />
    </div>
  );
}
