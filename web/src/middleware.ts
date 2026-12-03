import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

function apiBase(): string {
  const configured = process.env["API_URL"]?.trim();
  const base = configured && configured.length > 0 ? configured : "http://127.0.0.1:8080";
  return base.endsWith("/") ? base.slice(0, -1) : base;
}

export function middleware(request: NextRequest) {
  const destination = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, apiBase());
  return NextResponse.rewrite(destination);
}

export const config = {
  matcher: ["/api/:path*"],
};
