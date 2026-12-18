import { z } from "zod";
import {
  DirectorVideoCatalogSchema,
  isMusicVideo,
  type DirectorVideo,
} from "@/lib/schemas/library-video";

const MusicActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add-music"), url: z.string().url().max(2000), title: z.string().trim().min(1).max(200) }).strict(),
  z.object({ action: z.literal("publish-music"), videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
  z.object({ action: z.literal("unpublish"), videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
  z.object({ action: z.literal("delete"), videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
]);
const ErrorSchema = z.object({ error: z.string() }).strict();
const CatalogResponseSchema = z.object({ catalog: DirectorVideoCatalogSchema }).strict();

function musicVideos(catalog: z.infer<typeof DirectorVideoCatalogSchema>): DirectorVideo[] {
  return catalog.videos.filter(isMusicVideo);
}

async function postMusicAction(input: z.input<typeof MusicActionSchema>): Promise<DirectorVideo[]> {
  const action = MusicActionSchema.parse(input);
  const response = await fetch("/api/ebook/videos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action),
  });
  let body: unknown;
  try {
    body = await response.json() as unknown;
  } catch {
    throw new Error(`The Music service returned an unreadable response (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const parsedError = ErrorSchema.safeParse(body);
    throw new Error(parsedError.success ? parsedError.data.error : `Music update failed (HTTP ${response.status}).`);
  }
  const parsed = CatalogResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error("Nexus Director returned an invalid Music catalog.");
  return musicVideos(parsed.data.catalog);
}

export async function loadMusicSources(): Promise<DirectorVideo[]> {
  const response = await fetch("/api/ebook/videos", { cache: "no-store" });
  let body: unknown;
  try {
    body = await response.json() as unknown;
  } catch {
    throw new Error(`The Music service returned an unreadable response (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    const parsedError = ErrorSchema.safeParse(body);
    throw new Error(parsedError.success ? parsedError.data.error : `Could not load Music sources (HTTP ${response.status}).`);
  }
  const parsed = DirectorVideoCatalogSchema.safeParse(body);
  if (!parsed.success) throw new Error("Nexus Director returned an invalid Music catalog.");
  return musicVideos(parsed.data);
}

export function addMusicSource(url: string, title: string): Promise<DirectorVideo[]> {
  return postMusicAction({ action: "add-music", url, title });
}

export function publishMusicSource(videoId: string): Promise<DirectorVideo[]> {
  return postMusicAction({ action: "publish-music", videoId });
}

export function unpublishMusicSource(videoId: string): Promise<DirectorVideo[]> {
  return postMusicAction({ action: "unpublish", videoId });
}

export function deleteMusicSource(videoId: string): Promise<DirectorVideo[]> {
  return postMusicAction({ action: "delete", videoId });
}