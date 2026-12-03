import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { cancelListing, createListing } from "@/lib/store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ ticketId: string }> };

export async function POST(request: Request, context: Context) {
  const blocked = rateLimit(request, "listing", 20);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { ticketId } = await context.params;
  const body = await readJson(request);
  try {
    return json(await createListing(person.id, ticketId, body.price));
  } catch (error) {
    return fromStore(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const blocked = rateLimit(request, "listing", 20);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { ticketId } = await context.params;
  try {
    return json(await cancelListing(person.id, ticketId));
  } catch (error) {
    return fromStore(error);
  }
}
