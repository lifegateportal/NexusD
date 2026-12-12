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
  PublicTrailerCatalogSchema,
  PublishedTrailerSchema,
  TrailerSlugSchema,
} from "@/lib/schemas/trailer";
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
const EMPTY_TRAILERS = { updatedAt: new Date(0).toISOString(), trailers: [] };
const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,159}$/);
const PublicBookDetailSchema = z.object({
  slug: SlugSchema,
  title: z.string(),
  subtitle: z.string(),
  authorName: z.string(),
  coverImageUrl: z.string().url().nullable(),
  authorImageUrl: z.string().url().nullable(),
  frontMatter: z.object({
    preface: z.string(),
    introduction: z.string(),
    conclusion: z.string(),
    aboutAuthor: z.string().nullable(),
    resourcesList: z.array(z.string()),
    scriptureIndex: z.array(z.string()),
    additionalSections: z.array(z.object({
      title: z.string(),
      content: z.string(),
    }).strict()).optional(),
  }).strict(),
  totalWordCount: z.number(),
  chapters: z.array(z.object({
    number: z.number(),
    title: z.string(),
    intro: z.string(),
    epigraph: z.string(),
    sections: z.array(z.object({ heading: z.string(), body: z.string() }).strict()),
    forwardQuestion: z.string(),
    keyTakeaways: z.array(z.string()),
    reflectionQuestions: z.array(z.string()),
  }).strict()),
  backMatter: z.object({
    glossary: z.array(z.object({
      term: z.string(),
      definition: z.string(),
      firstAppearance: z.string(),
    }).strict()),
    readingGroupGuide: z.array(z.object({
      chapterNumber: z.number(),
      chapterTitle: z.string(),
      questions: z.array(z.string()),
    }).strict()),
    recommendedResources: z.array(z.string()),
    scriptureIndex: z.array(z.object({
      reference: z.string(),
      translation: z.string(),
      chapters: z.array(z.number()),
    }).strict()),
    additionalSections: z.array(z.object({
      title: z.string(),
      content: z.string(),
    }).strict()).optional(),
  }).strict().nullable(),
  narrationUrls: z.record(z.string(), z.string()).optional(),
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
  frameSlots: z.array(z.object({
    startSeconds: z.number(),
    endSeconds: z.number(),
    aspectRatio: z.enum(["9:16", "4:5", "1:1", "16:9"]),
    fit: z.enum(["cover", "contain"]),
    backgroundMode: z.enum(["blur", "color"]),
    backgroundColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    keyframes: z.array(z.object({
      timeSeconds: z.number(),
      x: z.number(),
      y: z.number(),
      zoom: z.number(),
      fit: z.enum(["cover", "contain"]).optional(),
    }).strict()),
  }).strict()).min(1).max(100),
  transcriptCuts: z.array(z.object({
    id: z.string().uuid(),
    segmentIndex: z.number().int(),
    wordIndex: z.number().int(),
    wordText: z.string(),
    startSeconds: z.number(),
    endSeconds: z.number(),
  }).strict()).max(5000),
  pauseCuts: z.array(z.object({
    id: z.string().uuid(),
    startSeconds: z.number(),
    endSeconds: z.number(),
    reason: z.string(),
  }).strict()).max(500),
  overlays: z.array(z.object({
    id: z.string().uuid(),
    type: z.enum(["text", "image", "frame"]),
    startSeconds: z.number(),
    endSeconds: z.number(),
    left: z.number(),
    top: z.number(),
    width: z.number(),
    height: z.number(),
    opacity: z.number(),
    fontSize: z.number(),
    textColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    backgroundColor: z.string().regex(/^(#[0-9A-Fa-f]{6}|transparent)$/),
    textStyle: z.enum(["plain", "headline", "lower-third", "pill"]),
    frameStyle: z.enum(["outline", "corner-brackets", "neon"]).optional(),
    borderColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    borderWidth: z.number(),
    borderRadius: z.number(),
    zIndex: z.number().int(),
    text: z.string().optional(),
    imageUrl: z.string().url().optional(),
    imageFit: z.enum(["contain", "cover"]).optional(),
  }).strict()).max(20),
  brollClips: z.array(z.object({
    id: z.string().uuid(),
    fileName: z.string(),
    videoUrl: z.string().url(),
    sourceDurationSeconds: z.number(),
    startSeconds: z.number(),
    endSeconds: z.number(),
    fit: z.enum(["cover", "contain"]),
    provider: z.enum(["upload", "pexels"]),
    providerPageUrl: z.string().url().optional(),
    creatorName: z.string().optional(),
    creatorUrl: z.string().url().optional(),
    licenseName: z.string().optional(),
    licenseUrl: z.string().url().optional(),
  }).strict()).max(10),
  musicTracks: z.array(z.object({
    id: z.string().uuid(),
    fileName: z.string(),
    audioUrl: z.string().url(),
    sourceDurationSeconds: z.number(),
    startSeconds: z.number(),
    endSeconds: z.number(),
    volume: z.number(),
    fadeInSeconds: z.number(),
    fadeOutSeconds: z.number(),
    duckUnderSpeech: z.boolean(),
    duckVolume: z.number(),
    provider: z.enum(["upload", "jamendo"]),
    providerPageUrl: z.string().url().optional(),
    creatorName: z.string().optional(),
    creatorUrl: z.string().url().optional(),
    licenseName: z.string().optional(),
    licenseUrl: z.string().url().optional(),
    commercialLicenseConfirmed: z.boolean(),
  }).strict()).max(5),
  captionsEnabled: z.boolean(),
  captionPosition: z.enum(["top", "middle", "bottom"]),
  captionSize: z.enum(["small", "medium", "large"]),
  captionFontSize: z.number().optional(),
  captionFontFamily: z.enum(["sans", "condensed", "rounded", "serif"]),
  captionStyle: z.enum(["bold-box", "clean", "outline", "pill", "minimal"]),
  captionTextColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  captionBackgroundColor: z.string().regex(/^(#[0-9A-Fa-f]{6}|transparent)$/),
  captionBackgroundOpacity: z.number(),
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
    const trailerSlug = searchParams.get("trailer");
    if ([bookSlug, shortSlug, trailerSlug].filter(Boolean).length > 1) {
      return jsonResponse({ error: "Request one library item at a time." }, 400);
    }

    if (trailerSlug) {
      const parsedSlug = TrailerSlugSchema.safeParse(trailerSlug);
      if (!parsedSlug.success) return jsonResponse({ error: "Invalid trailer ID." }, 400);
      const catalog = await readCatalog(
        "published/trailers/index.json",
        PublicTrailerCatalogSchema,
        EMPTY_TRAILERS,
      );
      if (!catalog.trailers.some((trailer) => trailer.slug === parsedSlug.data)) {
        return jsonResponse({ error: "Published trailer not found." }, 404);
      }
      const trailerValue = await readStoredJson(`published/trailers/${parsedSlug.data}.json`);
      if (trailerValue === null) return jsonResponse({ error: "Published trailer not found." }, 404);
      const trailer = PublishedTrailerSchema.safeParse(trailerValue);
      return trailer.success
        ? jsonResponse({
          trailer: {
            slug: trailer.data.slug,
            title: trailer.data.title,
            sourceType: trailer.data.sourceType,
            ...(trailer.data.videoId ? { videoId: trailer.data.videoId } : {}),
            ...(trailer.data.videoUrl ? { videoUrl: trailer.data.videoUrl } : {}),
            aspectRatio: trailer.data.aspectRatio,
            moments: trailer.data.moments.map((moment) => ({
              id: moment.id,
              startSeconds: moment.startSeconds,
              endSeconds: moment.endSeconds,
              title: moment.title,
              hook: moment.hook,
              transitionIn: moment.transitionIn,
              transitionOut: moment.transitionOut,
              transitionDurationSeconds: moment.transitionDurationSeconds,
              ...(moment.frame ? { frame: moment.frame } : {}),
            })),
            musicTracks: trailer.data.musicTracks.map((track) => ({
              id: track.id,
              fileName: track.fileName,
              audioUrl: track.audioUrl,
              sourceDurationSeconds: track.sourceDurationSeconds,
              startSeconds: track.startSeconds,
              endSeconds: track.endSeconds,
              volume: track.volume,
              fadeInSeconds: track.fadeInSeconds,
              fadeOutSeconds: track.fadeOutSeconds,
              loop: track.loop,
              provider: track.provider,
              providerPageUrl: track.providerPageUrl,
              creatorName: track.creatorName,
              creatorUrl: track.creatorUrl,
              licenseName: track.licenseName,
              licenseUrl: track.licenseUrl,
            })),
            headline: trailer.data.headline,
            brandLine: trailer.data.brandLine,
            callToAction: trailer.data.callToAction,
            updatedAt: trailer.data.updatedAt,
          },
        })
        : jsonResponse({ error: "The published trailer has an invalid format." }, 502);
    }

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
        frontMatter: {
          preface: manifest.data.frontMatter.preface,
          introduction: manifest.data.frontMatter.introduction,
          conclusion: manifest.data.frontMatter.conclusion,
          aboutAuthor: manifest.data.frontMatter.aboutAuthor,
          resourcesList: manifest.data.frontMatter.resourcesList,
          scriptureIndex: manifest.data.frontMatter.scriptureIndex,
          additionalSections: manifest.data.frontMatter.additionalSections,
        },
        totalWordCount: manifest.data.totalWordCount,
        chapters: manifest.data.chapters.map((chapter) => ({
          number: chapter.number,
          title: chapter.title,
          intro: chapter.intro,
          epigraph: chapter.epigraph,
          sections: chapter.sections.map(({ heading, body }) => ({ heading, body })),
          forwardQuestion: chapter.forwardQuestion,
          keyTakeaways: chapter.keyTakeaways,
          reflectionQuestions: chapter.reflectionQuestions,
        })),
        backMatter: manifest.data.backMatter ?? null,
        narrationUrls: manifest.data.narrationUrls,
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
        frameSlots: publicShort.frameSlots,
        transcriptCuts: publicShort.transcriptCuts,
        pauseCuts: publicShort.pauseCuts,
        overlays: publicShort.overlays,
        brollClips: publicShort.brollClips,
        musicTracks: publicShort.musicTracks,
        captionsEnabled: publicShort.captionsEnabled,
        captionPosition: publicShort.captionPosition,
        captionSize: publicShort.captionSize,
        ...(publicShort.captionFontSize !== undefined ? { captionFontSize: publicShort.captionFontSize } : {}),
        captionFontFamily: publicShort.captionFontFamily,
        captionStyle: publicShort.captionStyle,
        captionTextColor: publicShort.captionTextColor,
        captionBackgroundColor: publicShort.captionBackgroundColor,
        captionBackgroundOpacity: publicShort.captionBackgroundOpacity,
      });
      return short.success
        ? jsonResponse({ short: short.data })
        : jsonResponse({ error: "The published short has an invalid format." }, 502);
    }

    const [branding, books, videos, shorts, faqs, trailers] = await Promise.all([
      readLibraryBranding(),
      readPublishedBooks(),
      readCatalog("published/videos/index.json", LibraryVideoCatalogSchema, EMPTY_VIDEOS),
      readCatalog("published/shorts/index.json", PublicShortCatalogSchema, EMPTY_SHORTS),
      readCatalog("published/pastoral-qa/index.json", LibraryFaqCatalogSchema, EMPTY_FAQS),
      readCatalog("published/trailers/index.json", PublicTrailerCatalogSchema, EMPTY_TRAILERS),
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
      trailers,
    });
  } catch (error) {
    console.error("Could not load PJDL public library feed:", error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Could not load PJDL public library data." },
      502,
    );
  }
}
