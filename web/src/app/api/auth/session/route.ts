import { cookies } from "next/headers";

import { fromStore, json } from "@/lib/http";
import { rateLimit } from "@/lib/limit";
import { currentSessionToken, sessionCookie } from "@/lib/session";
import { revokeSession } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request) {
  const blocked = rateLimit(request, "logout", 30);
  if (blocked) return blocked;
  const token = await currentSessionToken();
  try {
    if (token) await revokeSession(token);
    const jar = await cookies();
    jar.delete(sessionCookie());
    return json({ loggedOut: true });
  } catch (error) {
    return fromStore(error);
  }
}
