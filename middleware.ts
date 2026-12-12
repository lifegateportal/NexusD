import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

const COOKIE_NAME = "nexus_session";
const PjdlOriginSchema = z.string().url().refine((value) => {
  const parsed = new URL(value);
  return ["http:", "https:"].includes(parsed.protocol) && parsed.origin === value;
}, "PJDL origins must be bare HTTP(S) origins without a path.");
const DEFAULT_PJDL_ORIGINS = [
  "https://pjdl.net",
  "https://www.pjdl.net",
  "https://library.epicglobal.app",
];

function withPublicLibraryCors(request: NextRequest, response: NextResponse): NextResponse {
  if (!request.nextUrl.pathname.startsWith("/api/library/")) return response;

  const origin = request.headers.get("origin");
  if (!origin) return response;
  const configuredOrigins = (process.env.PJDL_PUBLIC_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const parsedOrigins = z.array(PjdlOriginSchema).safeParse(configuredOrigins);
  if (!parsedOrigins.success) {
    throw new Error(`Invalid PJDL_PUBLIC_ORIGINS: ${parsedOrigins.error.issues[0]?.message ?? "check the origin list."}`);
  }
  const allowedOrigins = new Set([
    ...DEFAULT_PJDL_ORIGINS,
    ...parsedOrigins.data,
  ]);
  const vary = response.headers.get("Vary");
  if (!vary?.split(",").some((value) => value.trim().toLowerCase() === "origin")) {
    response.headers.set("Vary", vary ? `${vary}, Origin` : "Origin");
  }
  if (allowedOrigins.has(origin)) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type");
    response.headers.set("Access-Control-Max-Age", "600");
  }
  return response;
}

/** Derives the expected session token via HMAC-SHA256 using the Web Crypto API (Edge-compatible). */
async function computeExpectedToken(secret: string, password: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(password));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/library/") && request.method === "OPTIONS") {
    const response = new NextResponse(null, { status: 204 });
    withPublicLibraryCors(request, response);
    return request.headers.get("origin")
      && !response.headers.has("Access-Control-Allow-Origin")
      ? new NextResponse(null, { status: 403 })
      : response;
  }

  const authPassword = process.env.AUTH_PASSWORD;
  const cookieSecret = process.env.AUTH_COOKIE_SECRET;

  // Auth is opt-in — if env vars are absent, allow all traffic (useful for local dev)
  if (!authPassword || !cookieSecret) return withPublicLibraryCors(request, NextResponse.next());

  // Always allow the login page, auth API routes, public Academy and Library
  // pages, and the scripture monitor (which has its own auth).
  if (
    pathname.startsWith("/login") ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/webcontainer/connect/") ||
    (pathname.startsWith("/academy") && request.method === "GET") ||
    (pathname === "/api/academy/publish" && request.method === "GET") ||
    (pathname === "/api/library/branding" && request.method === "GET") ||
    (pathname === "/api/library/public-feed" && request.method === "GET") ||
    (pathname.startsWith("/api/library/books/") && request.method === "GET") ||
    (pathname === "/api/library/faqs" && request.method === "GET") ||
    (pathname === "/api/library/ask" && ["GET", "POST"].includes(request.method)) ||
    (pathname === "/api/library/traffic" && request.method === "POST") ||
    (pathname === "/api/library/videos" && request.method === "GET") ||
    (pathname.startsWith("/api/library/shorts") && request.method === "GET") ||
    (pathname.startsWith("/api/library/trailers") && request.method === "GET") ||
    pathname.startsWith("/library") ||
    pathname.startsWith("/monitor") ||
    pathname.startsWith("/api/monitor/auth") ||
    pathname.startsWith("/api/monitor/state")
  ) {
    return withPublicLibraryCors(request, NextResponse.next());
  }

  const sessionToken = request.cookies.get(COOKIE_NAME)?.value;
  if (!sessionToken) {
    if (pathname.startsWith("/api/")) {
      return withPublicLibraryCors(request, NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
    }
    return withPublicLibraryCors(request, NextResponse.redirect(new URL("/login", request.url)));
  }

  const expected = await computeExpectedToken(cookieSecret, authPassword);
  if (sessionToken !== expected) {
    if (pathname.startsWith("/api/")) {
      const res = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      res.cookies.set(COOKIE_NAME, "", { maxAge: 0, path: "/" });
      return withPublicLibraryCors(request, res);
    }
    const res = NextResponse.redirect(new URL("/login", request.url));
    // Clear the stale / tampered cookie
    res.cookies.set(COOKIE_NAME, "", { maxAge: 0, path: "/" });
    return withPublicLibraryCors(request, res);
  }

  return withPublicLibraryCors(request, NextResponse.next());
}

export const config = {
  // Run on all routes except Next.js internals and static assets
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
