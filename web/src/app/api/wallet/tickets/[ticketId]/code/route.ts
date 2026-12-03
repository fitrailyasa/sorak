import { fromStore, json } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { ticketCode } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ ticketId: string }> }) {
  const blocked = rateLimit(request, "door-code", 60, 60_000);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { ticketId } = await context.params;
  try {
    return json(await ticketCode(person.id, ticketId));
  } catch (error) {
    return fromStore(error);
  }
}
