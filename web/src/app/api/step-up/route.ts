import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requirePerson } from "@/lib/session";
import { submitStepUp } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rateLimit(request, "step-up", 10);
  if (blocked) return blocked;
  const person = await requirePerson();
  if (person instanceof Response) return person;
  const body = await readJson(request);
  try {
    return json(await submitStepUp(person.id, body.pass === true));
  } catch (error) {
    return fromStore(error);
  }
}
