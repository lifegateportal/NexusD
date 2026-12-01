import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { LibraryVideoCatalogSchema, LibraryVideoRecordSchema, isSermonClip } from "@/lib/schemas/library-video";
import { YoutubeTranscriptResponseSchema } from "@/lib/schemas/youtube-transcript";
import { SupadataTranscriptError, fetchSupadataYoutubeTranscript } from "@/lib/supadata-transcript";
import { getYoutubeVideoIdFromUrl } from "@/lib/youtube-channel";

export const runtime = "nodejs";
export const maxDuration = 60;

const RequestSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("approved-video"),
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

async function fetchApprovedVideo(videoId: string) {
  const baseUrl = env.R2_PUBLIC_URL?.replace(/\/$/, "");
  if (!baseUrl) {
    throw new TranscriptSourceError("The approved video Library is not configured.", 503);
  }

  const catalogResponse = await fetch(`${baseUrl}/published/videos/index.json`, { cache: "no-store" });
  if (catalogResponse.status === 404) {
    throw new TranscriptSourceError("The approved video Library is empty.", 404);
  }
  if (!catalogResponse.ok) {
    throw new TranscriptSourceError("Could not load approved videos.", 502);
  }
  const catalog = LibraryVideoCatalogSchema.safeParse(await catalogResponse.json() as unknown);
  if (!catalog.success) {
    throw new TranscriptSourceError("The approved video catalog is invalid.", 502);
  }
  if (!catalog.data.videos.some((video) => video.videoId === videoId && isSermonClip(video))) {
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
  const segments = record.data.segments
    .filter((segment) => (
      segment.startSeconds >= sermonStart
      && segment.endSeconds <= sermonEnd
      && segment.endSeconds > segment.startSeconds
    ))
    .sort((first, second) => first.startSeconds - second.startSeconds);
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
