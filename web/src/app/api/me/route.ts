import { json } from "@/lib/http";
import { optionalPerson } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const person = await optionalPerson();
  return json({ person });
}
