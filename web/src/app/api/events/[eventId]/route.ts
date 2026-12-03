import { fromStore, json } from "@/lib/http";
import { optionalPerson } from "@/lib/session";
import { getPublicEvent } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await context.params;
  const person = await optionalPerson();
  try {
    return json(await getPublicEvent(eventId, person?.id ?? null));
  } catch (error) {
    return fromStore(error);
  }
}
