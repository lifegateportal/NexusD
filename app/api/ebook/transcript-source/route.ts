import { GetObjectCommand } from "@aws-sdk/client-s3";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { makeR2Client } from "@/lib/r2-storage";
import {
  DirectorVideoCatalogSchema,
  LibraryVideoCatalogSchema,
  LibraryVideoRecordSchema,
  filterSermonSegments,
  isSermonClip,
} from "@/lib/schemas/library-video";
import {
  EbookTranscriptSourceCatalogSchema,
  YoutubeTranscriptResponseSchema,
} from "@/lib/schemas/youtube-transcript";
import { SupadataTranscriptError, fetchSupadataYoutubeTranscript } from "@/lib/supadata-transcript";
import { getYoutubeVideoIdFromUrl } from "@/lib/youtube-channel";

export const runtime = "nodejs";
export const maxDuration = 60;

const PRIVATE_CATALOG_KEY = "director/videos/index.json";
const RequestSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("approved-video"),
    videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  }).strict(),
  z.object({
    source: z.literal("books-only-video"),
    videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  }).strict(),
  z.object({
    source: z.literal("youtube-url"),
    url: z.string().trim().min(1).max(2000),
  }).strict(),
]);
const MAX_TRANSCRIPT_CHARACTERS = 1_000_000;

class TranscriptSourceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "TranscriptSourceError";
  }
}

function getPublicVideoBaseUrl(): string | null {
  return env.R2_PUBLIC_URL?.replace(/\/$/, "") || null;
}

async function readPublishedCatalog(baseUrl: string) {
  const response = await fetch(`${baseUrl}/published/videos/index.json`, { cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new TranscriptSourceError("Could not load approved videos.", 502);
  }
  const catalog = LibraryVideoCatalogSchema.safeParse(await response.json() as unknown);
  if (!catalog.success) {
    throw new TranscriptSourceError("The approved video catalog is invalid.", 502);
  }
  return catalog.data;
}

async function readDirectorCatalog() {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new TranscriptSourceError("Configure Cloudflare R2 storage to load private book-only videos.", 503);
  }

  try {
    const result = await makeR2Client().send(new GetObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: PRIVATE_CATALOG_KEY,
    }));
    const raw = await result.Body?.transformToString();
    if (!raw) throw new TranscriptSourceError("The private Director video catalog is empty.", 502);
    const catalog = DirectorVideoCatalogSchema.safeParse(JSON.parse(raw) as unknown);
    if (!catalog.success) {
      throw new TranscriptSourceError("The private Director video catalog is invalid.", 502);
    }
    return catalog.data;
  } catch (error) {
    if (error instanceof TranscriptSourceError) throw error;
    if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) {
      return { updatedAt: new Date().toISOString(), videos: [], playlistOrder: [], playlistOrders: {} };
    }
    throw error;
  }
}

async function fetchBooksOnlyVideo(videoId: string) {
  const catalog = await readDirectorCatalog();
  const video = catalog.videos.find((item) => item.videoId === videoId);
  if (!video || video.contentType !== "sermon" || video.status === "published") {
    throw new TranscriptSourceError("This video is not available as a books-only source.", 404);
  }
  if (video.segments.length === 0) {
    throw new TranscriptSourceError("This books-only video does not have a saved transcript.", 404);
  }

  const segments = filterSermonSegments(video.segments, video);
  if (segments.length === 0) {
    throw new TranscriptSourceError(
      "No complete caption lines fall inside the saved sermon boundaries. Adjust the boundaries or use a transcript source with finer timestamps.",
      422,
    );
  }

  const transcript = segments.map((segment) => segment.text).join(" ");
  if (transcript.length > MAX_TRANSCRIPT_CHARACTERS) {
    throw new TranscriptSourceError("The sermon transcript exceeds the 1,000,000-character limit.", 422);
  }
  const result = YoutubeTranscriptResponseSchema.safeParse({
    videoId,
    transcript,
    segments,
  });
  if (!result.success) {
    throw new TranscriptSourceError("The books-only transcript could not be used by the book pipeline.", 502);
  }
  return result.data;
}

async function fetchApprovedVideo(videoId: string) {
  const baseUrl = getPublicVideoBaseUrl();
  if (!baseUrl) {
    throw new TranscriptSourceError("The approved video Library is not configured.", 503);
  }

  const catalog = await readPublishedCatalog(baseUrl);
  if (!catalog || catalog.videos.length === 0) {
    throw new TranscriptSourceError("The approved video Library is empty.", 404);
  }
  if (!catalog.videos.some((video) => video.videoId === videoId && isSermonClip(video))) {
    throw new TranscriptSourceError("This video is not approved with saved sermon boundaries.", 404);
  }

  const recordResponse = await fetch(`${baseUrl}/published/videos/${videoId}.json`, { cache: "no-store" });
  if (recordResponse.status === 404) {
    throw new TranscriptSourceError("The approved video transcript could not be found.", 404);
  }
  if (!recordResponse.ok) {
    throw new TranscriptSourceError("Could not load the approved video transcript.", 502);
  }
  const record = LibraryVideoRecordSchema.safeParse(await recordResponse.json() as unknown);
  if (!record.success || record.data.videoId !== videoId || !isSermonClip(record.data)) {
    throw new TranscriptSourceError("The approved video transcript or sermon boundaries are invalid.", 502);
  }

  const sermonStart = record.data.sermonStartSeconds;
  const sermonEnd = record.data.sermonEndSeconds;
  if (sermonStart === undefined || sermonEnd === undefined || sermonEnd <= sermonStart) {
    throw new TranscriptSourceError("The approved video is missing valid sermon boundaries.", 502);
  }
  const segments = filterSermonSegments(record.data.segments, record.data);
  if (segments.length === 0) {
    throw new TranscriptSourceError(
      "No complete caption lines fall inside the saved sermon boundaries. Adjust the boundaries or use a transcript source with finer timestamps.",
      422,
    );
  }

  const transcript = segments.map((segment) => segment.text).join(" ");
  if (transcript.length > MAX_TRANSCRIPT_CHARACTERS) {
    throw new TranscriptSourceError("The sermon transcript exceeds the 1,000,000-character limit.", 422);
  }

  const result = YoutubeTranscriptResponseSchema.safeParse({ videoId, transcript, segments });
  if (!result.success) {
    throw new TranscriptSourceError("The approved transcript could not be used by the book pipeline.", 502);
  }
  return result.data;
}

export async function GET() {
  try {
    const baseUrl = getPublicVideoBaseUrl();
    const [publishedCatalog, directorCatalog, branding] = await Promise.all([
      baseUrl ? readPublishedCatalog(baseUrl) : Promise.resolve(null),
      readDirectorCatalog(),
      readLibraryBranding(),
    ]);

    const order = new Map(branding.videoDisplayOrder.map((videoId, index) => [videoId, index]));
    const publishedVideos = (publishedCatalog?.videos ?? [])
      .filter(isSermonClip)
      .sort((left, right) =>
        (order.get(left.videoId) ?? Number.MAX_SAFE_INTEGER)
        - (order.get(right.videoId) ?? Number.MAX_SAFE_INTEGER),
      )
      .map(({ videoId, title }) => ({ videoId, title }));
    const booksOnlyVideos = directorCatalog.videos
      .filter((video) => video.contentType === "sermon" && video.status !== "published" && video.segments.length > 0)
      .map(({ videoId, title }) => ({ videoId, title }));
    const response = EbookTranscriptSourceCatalogSchema.safeParse({ publishedVideos, booksOnlyVideos });
    if (!response.success) {
      throw new TranscriptSourceError("The available transcript sources are invalid.", 502);
    }
    return NextResponse.json(response.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load transcript sources.";
    const status = error instanceof TranscriptSourceError ? error.status : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsedRequest = RequestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return NextResponse.json({ error: "Choose an approved video or provide a YouTube URL." }, { status: 400 });
  }

  try {
    if (parsedRequest.data.source === "approved-video") {
      return NextResponse.json(await fetchApprovedVideo(parsedRequest.data.videoId));
    }
    if (parsedRequest.data.source === "books-only-video") {
      return NextResponse.json(await fetchBooksOnlyVideo(parsedRequest.data.videoId));
    }

    const videoId = getYoutubeVideoIdFromUrl(parsedRequest.data.url);
    if (!videoId) {
      return NextResponse.json({ error: "Provide a valid YouTube video URL." }, { status: 400 });
    }
    return NextResponse.json(await fetchSupadataYoutubeTranscript(videoId));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this transcript source.";
    const status = error instanceof TranscriptSourceError || error instanceof SupadataTranscriptError
      ? error.status
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
