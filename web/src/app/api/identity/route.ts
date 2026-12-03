import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { saveIdentity } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rateLimit(request, "identity", 10);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  try {
    return json({ person: await saveIdentity(person.id, await readJson(request)) });
  } catch (error) {
    return fromStore(error);
  }
}
