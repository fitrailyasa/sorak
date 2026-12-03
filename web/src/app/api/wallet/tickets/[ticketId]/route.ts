import { fromStore, json } from "@/lib/http";
import { requirePerson } from "@/lib/session";
import { ticketDetail } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ ticketId: string }> }) {
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { ticketId } = await context.params;
  try {
    return json(await ticketDetail(person.id, ticketId));
  } catch (error) {
    return fromStore(error);
  }
}
