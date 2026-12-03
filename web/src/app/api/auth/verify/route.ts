import { cookies } from "next/headers";

import { fromStore, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { sessionCookie, sessionOptions } from "@/lib/session";
import { verifyOtp } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const blocked = rateLimit(request, "verify", 10);
  if (blocked) return blocked;
  const body = await readJson(request);
  try {
    const { person, sessionId } = await verifyOtp(body.phone, body.code);
    const jar = await cookies();
    jar.set(sessionCookie(), sessionId, sessionOptions());
    return json({ person });
  } catch (error) {
    return fromStore(error);
  }
}
