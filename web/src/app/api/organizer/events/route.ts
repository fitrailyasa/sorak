import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { createOrganizerEvent, organizerEvents } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const blocked = rateLimit(request, "organizer-read", 60, 60_000);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  try {
    return json(await organizerEvents(person.id));
  } catch (error) {
    return fromStore(error);
  }
}

export async function POST(request: Request) {
  const blocked = rateLimit(request, "organizer-create", 10, 60 * 60 * 1000);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  try {
    return json(await createOrganizerEvent(person.id, await readJson(request)));
  } catch (error) {
    return fromStore(error);
  }
}
