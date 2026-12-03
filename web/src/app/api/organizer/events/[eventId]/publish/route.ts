import { fromStore, json } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { publishOrganizerEvent } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ eventId: string }> }) {
  const blocked = rateLimit(request, "publish", 10);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { eventId } = await context.params;
  try {
    return json(await publishOrganizerEvent(person.id, eventId));
  } catch (error) {
    return fromStore(error);
  }
}
