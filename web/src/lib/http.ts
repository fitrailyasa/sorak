import { StoreError } from "@/lib/errors";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function fail(status: number, error: string, code?: string): Response {
  const headers = status === 429 ? { "retry-after": "60" } : undefined;
  return Response.json(code ? { error, code } : { error }, { status, headers });
}

export function fromStore(error: unknown): Response {
  if (error instanceof StoreError) return fail(error.status, error.message, error.code);
  console.error(error);
  return fail(500, "Something went wrong.");
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await request.text();
    if (text.length > 20_000) return {};
    const body = JSON.parse(text) as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}
