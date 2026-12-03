import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { scanCode } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  const blocked = rateLimit(request, "scan", 60, 60_000);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { eventId } = await context.params;
  const body = await readJson(request);
  try {
    return json(await scanCode(person.id, eventId, body.code));
  } catch (error) {
    return fromStore(error);
  }
}
