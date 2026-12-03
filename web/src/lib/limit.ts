const hits = new Map<string, number[]>();

export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const host = forwarded || "local";
  return host.slice(0, 80);
}

export function rateLimit(request: Request, bucket: string, max: number, windowMs = 10 * 60 * 1000): Response | null {
  if (allow(`${bucket}:${clientKey(request)}`, max, windowMs)) return null;
  return Response.json(
    { error: "Too many attempts. Try again shortly." },
    { status: 429, headers: { "retry-after": "60" } },
  );
}
