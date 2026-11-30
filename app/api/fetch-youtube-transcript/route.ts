import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { LibraryVideoSegmentSchema } from "@/lib/schemas/library-video";
import { YoutubeTranscriptResponseSchema } from "@/lib/schemas/youtube-transcript";
import { getYoutubeVideoIdFromUrl } from "@/lib/youtube-channel";

export const runtime = "nodejs";
export const maxDuration = 60;

const RequestSchema = z.object({ url: z.string().trim().min(1).max(2000) }).strict();
const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const SupadataChunkSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  offset: z.number().finite().min(0),
  duration: z.number().finite().positive(),
  lang: z.string().optional(),
}).strict();
const SupadataResponseSchema = z.object({
  jobId: z.string().min(1).optional(),
  status: z.enum(["queued", "active", "completed", "failed"]).optional(),
  content: z.union([z.array(SupadataChunkSchema).max(25_000), z.string()]).optional(),
  error: z.unknown().optional(),
  message: z.string().optional(),
  details: z.string().optional(),
  lang: z.string().optional(),
  availableLangs: z.array(z.string()).optional(),
}).strict();
const SupadataErrorSchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  details: z.string().optional(),
}).passthrough();

const SUPADATA_ORIGIN = "https://api.supadata.ai";
const REQUEST_TIMEOUT_MS = 8_000;
const JOB_TIMEOUT_MS = 40_000;
const MAX_TRANSCRIPT_CHARACTERS = 1_000_000;

type SupadataResponse = z.infer<typeof SupadataResponseSchema>;

class TranscriptProviderError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "TranscriptProviderError";
  }
}

function getVideoId(input: string): string | null {
  if (VideoIdSchema.safeParse(input).success) return input;
  return getYoutubeVideoIdFromUrl(input);
}

function describeSupadataError(status: number, body: unknown): TranscriptProviderError {
  const parsed = SupadataErrorSchema.safeParse(body);
  const code = parsed.success ? parsed.data.error : undefined;
  if (status === 401) {
    return new TranscriptProviderError("Supadata rejected its API key. Check SUPADATA_API_KEY.", 502);
  }
  if (status === 429 || code === "limit-exceeded") {
    return new TranscriptProviderError("Supadata's request limit or free-tier quota was reached.", 429);
  }
  if (status === 404 || code === "transcript-unavailable") {
    return new TranscriptProviderError(
      "No native captions were available for this video. This flow does not generate a transcript.",
      422,
    );
  }
  const detail = parsed.success ? parsed.data.message ?? parsed.data.details : undefined;
  return new TranscriptProviderError(
    detail ? `Supadata could not fetch captions: ${detail}` : `Supadata could not fetch captions (HTTP ${status}).`,
    502,
  );
}

async function requestSupadata(url: URL, apiKey: string): Promise<SupadataResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", "x-api-key": apiKey },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new TranscriptProviderError(
      timedOut ? "Supadata did not respond before the request timed out." : "Could not connect to Supadata.",
      timedOut ? 504 : 502,
    );
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw describeSupadataError(response.status, body);

  const parsed = SupadataResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new TranscriptProviderError("Supadata returned an unexpected transcript response.", 502);
  }
  return parsed.data;
}

function getJobFailureMessage(result: SupadataResponse): string {
  const parsedError = SupadataErrorSchema.safeParse(result.error);
  return parsedError.success
    ? parsedError.data.message ?? parsedError.data.details ?? result.message ?? "Supadata could not retrieve captions."
    : result.message ?? result.details ?? "Supadata could not retrieve captions.";
}

async function getNativeCaptionResponse(videoId: string): Promise<SupadataResponse> {
  const apiKey = env.SUPADATA_API_KEY;
  if (!apiKey) {
    throw new TranscriptProviderError("Configure SUPADATA_API_KEY to fetch YouTube captions.", 503);
  }

  const transcriptUrl = new URL("/v1/transcript", SUPADATA_ORIGIN);
  transcriptUrl.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
  transcriptUrl.searchParams.set("mode", "native");
  transcriptUrl.searchParams.set("text", "false");

  const initial = await requestSupadata(transcriptUrl, apiKey);
  if (initial.status === "failed") {
    throw new TranscriptProviderError(getJobFailureMessage(initial), 422);
  }
  if (!initial.jobId || initial.status === "completed") return initial;

  const jobUrl = new URL(`/v1/transcript/${encodeURIComponent(initial.jobId)}`, SUPADATA_ORIGIN);
  const deadline = Date.now() + JOB_TIMEOUT_MS;
  let result = await requestSupadata(jobUrl, apiKey);
  while (result.status !== "completed") {
    if (result.status === "failed") {
      throw new TranscriptProviderError(getJobFailureMessage(result), 422);
    }
    if (result.status !== "queued" && result.status !== "active") {
      throw new TranscriptProviderError("Supadata returned an invalid transcript job status.", 502);
    }
    if (Date.now() >= deadline) {
      throw new TranscriptProviderError("Supadata is still processing this transcript. Try again shortly.", 504);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    result = await requestSupadata(jobUrl, apiKey);
  }
  return result;
}

async function fetchNativeSegments(videoId: string) {
  const response = await getNativeCaptionResponse(videoId);
  if (!Array.isArray(response.content) || response.content.length === 0) {
    throw new TranscriptProviderError(
      "No timestamped native captions were available for this video. This flow does not generate a transcript.",
      422,
    );
  }
  if (response.content.length > 20_000) {
    throw new TranscriptProviderError("This transcript exceeds the 20,000-segment limit.", 422);
  }

  const segments = response.content
    .map((chunk) => ({
      startSeconds: chunk.offset / 1000,
      endSeconds: (chunk.offset + chunk.duration) / 1000,
      text: chunk.text,
    }))
    .sort((first, second) => first.startSeconds - second.startSeconds);
  const parsedSegments = z.array(LibraryVideoSegmentSchema).min(1).max(20_000).safeParse(segments);
  if (!parsedSegments.success) {
    throw new TranscriptProviderError("Supadata returned captions with invalid timestamps or text.", 502);
  }

  const transcript = parsedSegments.data.map((segment) => segment.text).join(" ");
  if (transcript.length > MAX_TRANSCRIPT_CHARACTERS) {
    throw new TranscriptProviderError("This transcript exceeds the 1,000,000-character limit.", 422);
  }
  return { transcript, segments: parsedSegments.data };
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsedRequest = RequestSchema.safeParse(body);
  if (!parsedRequest.success) {
    return NextResponse.json({ error: "Provide a YouTube URL or 11-character video ID." }, { status: 400 });
  }
  const videoId = getVideoId(parsedRequest.data.url);
  if (!videoId) {
    return NextResponse.json({ error: "Provide a valid YouTube video URL." }, { status: 400 });
  }

  try {
    const { transcript, segments } = await fetchNativeSegments(videoId);
    const result = YoutubeTranscriptResponseSchema.safeParse({ videoId, transcript, segments });
    if (!result.success) {
      throw new TranscriptProviderError("Supadata returned captions that could not be used by Library Studio.", 502);
    }
    return NextResponse.json(result.data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to fetch YouTube captions.";
    const status = error instanceof TranscriptProviderError ? error.status : 500;
    return NextResponse.json({ error: message, videoId }, { status });
  }
}
