import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { screenPurchase } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rateLimit(request, "screen", 30);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  try {
    return json(await screenPurchase(person.id, await readJson(request)));
  } catch (error) {
    return fromStore(error);
  }
}
