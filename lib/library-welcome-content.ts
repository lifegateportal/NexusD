import { env } from "@/lib/env";
import {
  LibraryVideoCatalogSchema,
  isMusicVideo,
  isSermonClip,
  type LibraryVideo,
} from "@/lib/schemas/library-video";
import {
  PublicShortCatalogSchema,
} from "@/lib/schemas/video-short";
import { LibraryFaqCatalogSchema } from "@/lib/schemas/library-faq";
import {
  PublishedCatalogSchema,
  type PublishedBookEntry,
} from "@/lib/schemas/published-book";
import { z } from "zod";

async function fetchPublicCatalog<T>(
  key: string,
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  emptyCatalog: T,
): Promise<T> {
  if (!env.R2_PUBLIC_URL) return emptyCatalog;
  const response = await fetch(`${env.R2_PUBLIC_URL.replace(/\/$/, "")}/${key}`, {
    next: { revalidate: 60 },
  });
  if (response.status === 404) return emptyCatalog;
  if (!response.ok) throw new Error(`Could not load PJDL welcome content (${response.status}).`);
  const parsed = schema.safeParse(await response.json() as unknown);
  if (!parsed.success) throw new Error("The PJDL welcome content catalog is invalid.");
  return parsed.data;
}

export async function readLibraryWelcomeContent(): Promise<{
  books: PublishedBookEntry[];
  sermons: LibraryVideo[];
  music: LibraryVideo[];
  shorts: z.infer<typeof PublicShortCatalogSchema>["shorts"];
  pastoralAnswers: z.infer<typeof LibraryFaqCatalogSchema>["faqs"];
}> {
  const [books, videos, music, shorts, pastoralAnswers] = await Promise.all([
    readPublishedBooks(),
    readPublishedLibraryVideos(),
    readPublishedMusicVideos(),
    fetchPublicCatalog(
      "published/shorts/index.json",
      PublicShortCatalogSchema,
      { updatedAt: new Date().toISOString(), shorts: [] },
    ),
    fetchPublicCatalog(
      "published/pastoral-qa/index.json",
      LibraryFaqCatalogSchema,
      { updatedAt: new Date().toISOString(), faqs: [] },
    ),
  ]);
  return {
    books,
    sermons: videos,
    music,
    shorts: shorts.shorts,
    pastoralAnswers: pastoralAnswers.faqs,
  };
}

export async function readPublishedLibraryVideos(): Promise<LibraryVideo[]> {
  const catalog = await fetchPublicCatalog(
    "published/videos/index.json",
    LibraryVideoCatalogSchema,
    { updatedAt: new Date().toISOString(), videos: [], playlistOrder: [], playlistOrders: {} },
  );
  return catalog.videos.filter(isSermonClip);
}

export async function readPublishedMusicVideos(): Promise<LibraryVideo[]> {
  const catalog = await fetchPublicCatalog(
    "published/videos/index.json",
    LibraryVideoCatalogSchema,
    { updatedAt: new Date().toISOString(), videos: [], playlistOrder: [], playlistOrders: {} },
  );
  return catalog.videos.filter(isMusicVideo);
}


export async function readPublishedBooks(): Promise<PublishedBookEntry[]> {
  const catalog = await fetchPublicCatalog(
    "published/index.json",
    PublishedCatalogSchema,
    { updatedAt: new Date().toISOString(), books: [] },
  );
  return catalog.books;
}
