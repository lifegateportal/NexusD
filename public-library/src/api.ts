import { z } from "zod";
import {
  AskResponseSchema,
  BookDetailSchema,
  PublicLibraryFeedSchema,
  ShortDetailSchema,
  TrailerDetailSchema,
} from "./contracts";

const ErrorResponseSchema = z.object({ error: z.string() }).strict();
export const AskRequestSchema = z.object({
  query: z.string().trim().min(2).max(2000),
  purpose: z.enum(["chat", "teaching-outline", "video-transcript", "video-teaching-outline"]),
  scope: z.enum(["all", "books", "videos"]),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
  chapter: z.object({
    slug: z.string().trim().min(1).max(160),
    chapterNumber: z.number().int().positive().max(200),
  }).strict().optional(),
}).strict();
export type AskRequestOptions = Omit<z.infer<typeof AskRequestSchema>, "query">;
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

export function loadTrailer(slug: string) {
  return request(`/api/library/public-feed?trailer=${encodeURIComponent(slug)}`, z.object({
    trailer: TrailerDetailSchema,
  }).strict());
}

export async function downloadBookEpub(slug: string): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`${getApiBase()}/api/library/books/${encodeURIComponent(slug)}/epub`, {
      cache: "no-store",
    });
  } catch {
    throw new Error("Could not connect to the PJDL library service. Check your connection and try again.");
  }
  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json() as unknown;
    } catch {
      throw new Error(`The PJDL service returned an unreadable response (HTTP ${response.status}).`);
    }
    const parsedError = ErrorResponseSchema.safeParse(body);
    throw new Error(parsedError.success ? parsedError.data.error : `Book download failed (HTTP ${response.status}).`);
  }
  return response.blob();
}

export function askLibrary(query: string, options: AskRequestOptions = { purpose: "chat", scope: "all" }) {
  const input = AskRequestSchema.parse({ query, ...options });
  return request("/api/library/ask", AskResponseSchema, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
