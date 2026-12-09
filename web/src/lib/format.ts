import type { SalePhase } from "@/lib/types";

/** Rupiah as fans read it: Rp850,000. Paired with DM Mono tabular figures in the UI. */
export function idr(amount: number): string {
  const value = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${value < 0 ? "-" : ""}Rp${Math.abs(value).toLocaleString("en-US")}`;
}

export function when(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

export function maxResale(facePrice: number, capPercent: number): number {
  return Math.floor((facePrice * capPercent) / 100);
}

export function salePhase(now: number, saleOpen: string, saleClose: string, remaining: number): SalePhase {
  if (now < new Date(saleOpen).getTime()) return "upcoming";
  if (now > new Date(saleClose).getTime()) return "closed";
  if (remaining <= 0) return "soldout";
  return "open";
}

export function phaseLabel(phase: SalePhase): string {
  if (phase === "upcoming") return "Sale has not opened";
  if (phase === "closed") return "Sale closed";
  if (phase === "soldout") return "Sold out";
  return "On sale";
}

export function toLocalInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0))
    : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("The date is not valid.");
  return date.toISOString();
}

const SLICE_MS = 30_000;

export function timeSlice(now = Date.now()): number {
  return Math.floor(now / SLICE_MS);
}

/** Landing preview only. The live door checks a signature, so this value does not admit. */
export function fallbackCode(ticketNumber: string, slice: number): string {
  let hash = 0;
  const source = `${ticketNumber}:${slice}`;
  for (let index = 0; index < source.length; index += 1) {
    hash = (hash * 33 + source.charCodeAt(index)) >>> 0;
  }
  return String(hash % 1_000_000).padStart(6, "0");
}

export function doorPayload(ticketNumber: string, slice: number): string {
  return `SRK.${ticketNumber}.${slice}`;
}
