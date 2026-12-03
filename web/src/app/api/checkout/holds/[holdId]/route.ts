import { fromStore, json } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { cancelHold, getHold } from "@/lib/store";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ holdId: string }> };

export async function GET(request: Request, context: Context) {
  const blocked = rateLimit(request, "hold-read", 60, 60_000);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { holdId } = await context.params;
  try {
    return json(await getHold(person.id, holdId));
  } catch (error) {
    return fromStore(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const blocked = rateLimit(request, "hold-cancel", 20);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const { holdId } = await context.params;
  try {
    return json(await cancelHold(person.id, holdId));
  } catch (error) {
    return fromStore(error);
  }
}
