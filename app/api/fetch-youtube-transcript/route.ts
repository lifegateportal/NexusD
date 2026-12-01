import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { SupadataTranscriptError, fetchSupadataYoutubeTranscript } from "@/lib/supadata-transcript";
import { getYoutubeVideoIdFromUrl } from "@/lib/youtube-channel";

export const runtime = "nodejs";
export const maxDuration = 60;

const RequestSchema = z.object({ url: z.string().trim().min(1).max(2000) }).strict();
const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);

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
  const videoId = VideoIdSchema.safeParse(parsedRequest.data.url).success
    ? parsedRequest.data.url
    : getYoutubeVideoIdFromUrl(parsedRequest.data.url);
  if (!videoId) {
    return NextResponse.json({ error: "Provide a valid YouTube video URL." }, { status: 400 });
  }

  try {
    return NextResponse.json(await fetchSupadataYoutubeTranscript(videoId));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to fetch YouTube captions.", videoId },
      { status: error instanceof SupadataTranscriptError ? error.status : 500 },
    );
  }
}
