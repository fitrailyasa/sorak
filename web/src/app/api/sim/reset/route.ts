import { allowSimulationReset } from "@/lib/config";
import { fromStore, fail, json } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { resetSimulation } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!allowSimulationReset()) return fail(404, "Tidak ada.");
  const blocked = rateLimit(request, "reset", 5);
  if (blocked) return blocked;
  try {
    return json(await resetSimulation());
  } catch (error) {
    return fromStore(error);
  }
}
