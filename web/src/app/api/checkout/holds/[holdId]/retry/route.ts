import { fromStore, json } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { retryHold } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ holdId: string }> }) {
  const blocked = rateLimit(request, "retry", 10);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { holdId } = await context.params;
  try {
    return json(await retryHold(person.id, holdId));
  } catch (error) {
    return fromStore(error);
  }
}
