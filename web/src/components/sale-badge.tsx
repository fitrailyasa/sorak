import type { SalePhase } from "@/lib/types";
import { phaseLabel } from "@/lib/format";

export function SaleBadge({ phase, soldOut = false }: { phase: SalePhase; soldOut?: boolean }) {
  const closed = phase === "closed";
  const sold = !closed && (soldOut || phase === "soldout");
  const tone = closed ? "closed" : sold ? "sold" : phase === "upcoming" ? "soon" : "sale";
  const label = closed ? "Sale closed" : sold ? "Sold out" : phaseLabel(phase);
  return <span className={`badge ${tone}`}>{label}</span>;
}
