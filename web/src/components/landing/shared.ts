import type { SalePhase } from "@/lib/types";

export const rupiah = (amount: number) => `Rp${Math.round(amount).toLocaleString("en-US")}`;

export const ease = [0.22, 1, 0.36, 1] as const;

export type LandingEvent = {
  id: string;
  name: string;
  venue: string;
  start: string;
  lowestFacePrice: number;
  soldOut: boolean;
  phase: SalePhase;
  hasImage?: boolean;
};

export function phaseText(phase: SalePhase, soldOut: boolean): { label: string; tone: "on" | "soon" | "out" | "closed" } {
  if (phase === "closed") return { label: "Sale closed", tone: "closed" };
  if (soldOut || phase === "soldout") return { label: "Sold out", tone: "out" };
  if (phase === "upcoming") return { label: "Opens soon", tone: "soon" };
  return { label: "On sale", tone: "on" };
}

export function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}
