import { fromStore, json } from "@/lib/http";
import { requirePerson } from "@/lib/session";
import { wallet } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const person = await requirePerson();
  if (person instanceof Response) return person;
  try {
    return json(await wallet(person.id));
  } catch (error) {
    return fromStore(error);
  }
}
