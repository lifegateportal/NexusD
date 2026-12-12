import { z } from "zod";
import {
  AskResponseSchema,
  BookDetailSchema,
  PublicLibraryFeedSchema,
  ShortDetailSchema,
} from "./contracts";

const ErrorResponseSchema = z.object({ error: z.string() }).strict();
const DEFAULT_API_ORIGIN = "https://nexusdirector.epicglobal.app";

function getApiBase(): string {
  if (import.meta.env.DEV) return "";
  const configured = import.meta.env.VITE_LIBRARY_API_BASE?.trim() || DEFAULT_API_ORIGIN;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("The PJDL data service address is invalid.");
  }
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("The PJDL data service must be an HTTPS origin.");
  }
  return url.origin;
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  const url = `${getApiBase()}${path}`;
  try {
    response = await fetch(url, {
      cache: "no-store",
      ...init,
    });
  } catch {
    throw new Error("Could not connect to the PJDL library service. Check your connection and try again.");
  }

  let body: unknown;
  try {
    body = await response.json() as unknown;
  } catch {
    throw new Error(`The PJDL service returned an unreadable response (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const parsedError = ErrorResponseSchema.safeParse(body);
    throw new Error(parsedError.success ? parsedError.data.error : `PJDL request failed (HTTP ${response.status}).`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error("The PJDL service returned data in an invalid format.");
  return parsed.data;
}

export function loadPublicLibrary() {
  return request("/api/library/public-feed", PublicLibraryFeedSchema);
}

export function loadBook(slug: string) {
  return request(`/api/library/public-feed?book=${encodeURIComponent(slug)}`, z.object({
    book: BookDetailSchema,
  }).strict());
}

export function loadShort(slug: string) {
  return request(`/api/library/public-feed?short=${encodeURIComponent(slug)}`, z.object({
    short: ShortDetailSchema,
  }).strict());
}

export function askLibrary(query: string) {
  return request("/api/library/ask", AskResponseSchema, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, purpose: "chat", scope: "all" }),
  });
}
