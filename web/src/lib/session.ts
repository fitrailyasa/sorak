import { cookies } from "next/headers";

import { sessionCookieName } from "@/lib/config";
import { fail } from "@/lib/http";
import { personBySession } from "@/lib/store";
import type { PersonView } from "@/lib/types";

export function sessionCookie(): string {
  return sessionCookieName();
}

export function sessionOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 14,
  };
}

export async function currentSessionToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(sessionCookie())?.value ?? null;
}

export async function requirePerson(): Promise<PersonView | Response> {
  const token = await currentSessionToken();
  if (!token) return fail(401, "Sign in first.");
  const person = await personBySession(token);
  if (!person) return fail(401, "The session is not valid.");
  return person;
}

export async function optionalPerson(): Promise<PersonView | null> {
  const token = await currentSessionToken();
  if (!token) return null;
  return personBySession(token);
}
