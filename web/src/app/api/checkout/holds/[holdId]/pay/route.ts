import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { payHold } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ holdId: string }> }) {
  const blocked = rateLimit(request, "pay", 15);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { holdId } = await context.params;
  const body = await readJson(request);
  try {
    return json(await payHold(person.id, holdId, body.result));
  } catch (error) {
    return fromStore(error);
  }
}
