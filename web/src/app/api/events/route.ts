import { fromStore, json } from "@/lib/http";
import { listEvents } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return json(await listEvents());
  } catch (error) {
    return fromStore(error);
  }
}
