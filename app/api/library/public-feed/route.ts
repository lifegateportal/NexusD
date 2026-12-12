import { NextRequest, NextResponse } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { z } from "zod";
import { env } from "@/lib/env";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { makeR2Client } from "@/lib/r2-storage";
import { EbookManifestSchema } from "@/lib/schemas/ebook";
import { LibraryFaqCatalogSchema } from "@/lib/schemas/library-faq";
import { LibraryVideoCatalogSchema, isSermonClip } from "@/lib/schemas/library-video";
import { LibraryBrandingSchema } from "@/lib/schemas/library-branding";
import { PublishedCatalogSchema } from "@/lib/schemas/published-book";
import {
  PublicShortCatalogSchema,
  PublishedShortProjectSchema,
  ShortSlugSchema,
} from "@/lib/schemas/video-short";

export const runtime = "nodejs";

const EMPTY_BOOKS = { updatedAt: new Date(0).toISOString(), books: [] };
const EMPTY_VIDEOS = { updatedAt: new Date(0).toISOString(), videos: [], playlistOrder: [], playlistOrders: {} };
const EMPTY_FAQS = { updatedAt: new Date(0).toISOString(), faqs: [] };
const EMPTY_SHORTS = { updatedAt: new Date(0).toISOString(), shorts: [] };
const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,159}$/);
const PublicBookDetailSchema = z.object({
  slug: SlugSchema,
  title: z.string(),
  subtitle: z.string(),
  authorName: z.string(),
  coverImageUrl: z.string().url().nullable(),
  authorImageUrl: z.string().url().nullable(),
  introduction: z.string(),
  aboutAuthor: z.string().nullable(),
  totalWordCount: z.number(),
  chapters: z.array(z.object({
    number: z.number(),
    title: z.string(),
    sections: z.array(z.object({ heading: z.string(), body: z.string() }).strict()),
    forwardQuestion: z.string(),
    keyTakeaways: z.array(z.string()),
    reflectionQuestions: z.array(z.string()),
  }).strict()),
}).strict();
const PublicShortDetailSchema = z.object({
  slug: ShortSlugSchema,
  title: z.string(),
  description: z.string(),
  thumbnailUrl: z.string().url().optional(),
  source: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("youtube"),
      videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
      videoTitle: z.string(),
    }).strict(),
    z.object({
      type: z.literal("upload"),
      sourceUrl: z.string().url(),
    }).strict(),
  ]),
  startSeconds: z.number(),
  endSeconds: z.number(),
  aspectRatio: z.string(),
  captions: z.array(z.object({
    startSeconds: z.number(),
    endSeconds: z.number(),
    text: z.string(),
  }).strict()),
}).strict();

async function readCatalog<T>(
  key: string,
  schema: z.ZodType<T>,
  emptyCatalog: T,
): Promise<T> {
  const raw = await readStoredJson(key);
  if (raw === null) return emptyCatalog;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error(`The PJDL catalog ${key} has an invalid format.`);
  return parsed.data;
}

function getR2StorageConfig() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) return null;
  return { bucket: R2_BUCKET_NAME };
}

async function readStoredJson(key: string): Promise<unknown | null> {
  const storage = getR2StorageConfig();
  if (storage) {
    try {
      const object = await makeR2Client().send(new GetObjectCommand({
        Bucket: storage.bucket,
        Key: key,
      }));
      const raw = await object.Body?.transformToString();
      if (!raw) throw new Error(`PJDL object ${key} is empty.`);
      return JSON.parse(raw) as unknown;
    } catch (error) {
      if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) return null;
      throw error;
    }
  }
  if (!env.R2_PUBLIC_URL) return null;
  const response = await fetch(`${env.R2_PUBLIC_URL.replace(/\/$/, "")}/${key}`, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not load PJDL object ${key} (HTTP ${response.status}).`);
  return response.json() as Promise<unknown>;
}

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function readPublishedBooks() {
  return readCatalog("published/index.json", PublishedCatalogSchema, EMPTY_BOOKS);
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const bookSlug = searchParams.get("book");
    const shortSlug = searchParams.get("short");
    if (bookSlug && shortSlug) return jsonResponse({ error: "Request one library item at a time." }, 400);

    if (bookSlug) {
      const parsedSlug = SlugSchema.safeParse(bookSlug);
      if (!parsedSlug.success) return jsonResponse({ error: "Invalid book ID." }, 400);
      const catalog = await readPublishedBooks();
      if (!catalog.books.some((book) => book.slug === parsedSlug.data)) {
        return jsonResponse({ error: "Published book not found." }, 404);
      }
      if (!getR2StorageConfig() && !env.R2_PUBLIC_URL) {
        return jsonResponse({ error: "The public book library is not configured." }, 503);
      }
      const manifestValue = await readStoredJson(`published/${parsedSlug.data}/manifest.json`);
      if (manifestValue === null) return jsonResponse({ error: "Could not load this published book." }, 404);
      const manifest = EbookManifestSchema.safeParse(manifestValue);
      if (!manifest.success) return jsonResponse({ error: "The published book has an invalid format." }, 502);
      const book = PublicBookDetailSchema.safeParse({
        slug: parsedSlug.data,
        title: manifest.data.bookTitle,
        subtitle: manifest.data.subtitle,
        authorName: manifest.data.authorName,
        coverImageUrl: manifest.data.coverImageUrl ?? null,
        authorImageUrl: manifest.data.authorImageUrl ?? null,
        introduction: manifest.data.frontMatter.introduction,
        aboutAuthor: manifest.data.frontMatter.aboutAuthor,
        totalWordCount: manifest.data.totalWordCount,
        chapters: manifest.data.chapters.map((chapter) => ({
          number: chapter.number,
          title: chapter.title,
          sections: chapter.sections.map(({ heading, body }) => ({ heading, body })),
          forwardQuestion: chapter.forwardQuestion,
          keyTakeaways: chapter.keyTakeaways,
          reflectionQuestions: chapter.reflectionQuestions,
        })),
      });
      return book.success
        ? jsonResponse({ book: book.data })
        : jsonResponse({ error: "The published book has an invalid format." }, 502);
    }

    if (shortSlug) {
      const parsedSlug = ShortSlugSchema.safeParse(shortSlug);
      if (!parsedSlug.success) return jsonResponse({ error: "Invalid short ID." }, 400);
      if (!getR2StorageConfig() && !env.R2_PUBLIC_URL) {
        return jsonResponse({ error: "The public shorts library is not configured." }, 503);
      }
      const catalog = await readCatalog("published/shorts/index.json", PublicShortCatalogSchema, EMPTY_SHORTS);
      if (!catalog.shorts.some((short) => short.slug === parsedSlug.data)) {
        return jsonResponse({ error: "Published short not found." }, 404);
      }
      const projectValue = await readStoredJson(`published/shorts/${parsedSlug.data}.json`);
      if (projectValue === null) return jsonResponse({ error: "Published short not found." }, 404);
      const project = PublishedShortProjectSchema.safeParse(projectValue);
      if (!project.success) return jsonResponse({ error: "The published short has an invalid format." }, 502);
      const publicShort = project.data;
      const short = PublicShortDetailSchema.safeParse({
        slug: publicShort.slug,
        title: publicShort.title,
        description: publicShort.description,
        ...(publicShort.thumbnailUrl ? { thumbnailUrl: publicShort.thumbnailUrl } : {}),
        source: publicShort.source.type === "youtube"
          ? publicShort.source
          : { type: "upload", sourceUrl: publicShort.source.sourceUrl },
        startSeconds: publicShort.startSeconds,
        endSeconds: publicShort.endSeconds,
        aspectRatio: publicShort.frameSlots[0]?.aspectRatio ?? "9:16",
        captions: publicShort.captions,
      });
      return short.success
        ? jsonResponse({ short: short.data })
        : jsonResponse({ error: "The published short has an invalid format." }, 502);
    }

    const [branding, books, videos, shorts, faqs] = await Promise.all([
      readLibraryBranding(),
      readPublishedBooks(),
      readCatalog("published/videos/index.json", LibraryVideoCatalogSchema, EMPTY_VIDEOS),
      readCatalog("published/shorts/index.json", PublicShortCatalogSchema, EMPTY_SHORTS),
      readCatalog("published/pastoral-qa/index.json", LibraryFaqCatalogSchema, EMPTY_FAQS),
    ]);
    const parsedBranding = LibraryBrandingSchema.safeParse(branding);
    const parsedShorts = PublicShortCatalogSchema.safeParse(shorts);
    if (!parsedBranding.success || !parsedShorts.success) {
      return jsonResponse({ error: "The PJDL public library data has an invalid format." }, 502);
    }

    return jsonResponse({
      branding: parsedBranding.data,
      books,
      videos: { ...videos, videos: videos.videos.filter(isSermonClip) },
      shorts: parsedShorts.data,
      faqs,
    });
  } catch (error) {
    console.error("Could not load PJDL public library feed:", error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not load PJDL public library data." },
      502,
    );
  }
}
