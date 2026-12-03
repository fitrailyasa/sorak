import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { requestOtp } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rateLimit(request, "otp", 8);
  if (blocked) return blocked;
  const body = await readJson(request);
  try {
    return json(await requestOtp(body.phone));
  } catch (error) {
    return fromStore(error);
  }
}
