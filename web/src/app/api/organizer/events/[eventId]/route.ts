import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { getOrganizerEvent, updateOrganizerEvent } from "@/lib/store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ eventId: string }> };

export async function GET(_request: Request, context: Context) {
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { eventId } = await context.params;
  try {
    return json(await getOrganizerEvent(person.id, eventId));
  } catch (error) {
    return fromStore(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  const blocked = rateLimit(request, "organizer-update", 20);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { eventId } = await context.params;
  try {
    return json(await updateOrganizerEvent(person.id, eventId, await readJson(request)));
  } catch (error) {
    return fromStore(error);
  }
}
