export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    const headers = new Headers(init?.headers);
    if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    response = await fetch(path, { ...init, headers, cache: "no-store", credentials: "include" });
  } catch {
    throw new ApiError(0, "The server is unavailable. Try again.");
  }
  const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!response.ok) {
    const fallback = response.status >= 500 ? "The server is unavailable. Try again." : "Request failed.";
    throw new ApiError(response.status, body.error || fallback, body.code);
  }
  return body as T;
}

export function safeNext(next: string): string {
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\") || next.includes(":")) return "/events";
  return next;
}

export function recoverAuth(error: unknown, next: string): boolean {
  if (!(error instanceof ApiError)) return false;
  const target = safeNext(next);
  if (error.status === 401) {
    window.location.href = `/login?next=${encodeURIComponent(target)}`;
    return true;
  }
  if (error.code === "identity") {
    window.location.href = `/identity?next=${encodeURIComponent(target)}`;
    return true;
  }
  return false;
}

export function denyRole(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 403 || error.code === "identity") return false;
  window.location.replace("/");
  return true;
}
