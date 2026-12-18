import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { makeR2Client } from "@/lib/r2-storage";
import {
  fetchYoutubeChannelVideos,
  getYoutubeVideoIdFromUrl,
  YoutubePageTokenSchema,
} from "@/lib/youtube-channel";
import {
  DirectorVideoCatalogSchema,
  DirectorVideoSchema,
  LibraryVideoSchema,
  LibraryVideoCatalogSchema,
  LibraryVideoRecordSchema,
  LibraryVideoSegmentSchema,
} from "@/lib/schemas/library-video";

export const runtime = "nodejs";
export const maxDuration = 30;

const PRIVATE_CATALOG_KEY = "director/videos/index.json";
const PUBLISHED_CATALOG_KEY = "published/videos/index.json";
const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const PlaylistNamesSchema = z.array(z.string().trim().min(1).max(60)).max(12);
const ActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("discover"), pageToken: YoutubePageTokenSchema }).strict(),
  z.object({
    action: z.literal("add"),
    url: z.string().url().max(2000),
    title: z.string().trim().max(200).optional(),
    transcript: z.string().max(1_000_000).optional(),
    playlists: PlaylistNamesSchema.optional(),
    sermonStartSeconds: z.number().finite().min(0).optional(),
    sermonEndSeconds: z.number().finite().min(0).optional(),
  }).strict(),
  z.object({
    action: z.literal("add-music"),
    url: z.string().url().max(2000),
    title: z.string().trim().min(1).max(200),
  }).strict(),
  z.object({
    action: z.literal("save-transcript"),
    videoId: VideoIdSchema,
    transcript: z.string().min(1).max(1_000_000),
  }).strict(),
  z.object({
    action: z.literal("save-details"),
    videoId: VideoIdSchema,
    playlists: PlaylistNamesSchema,
    sermonStartSeconds: z.number().finite().min(0).nullable(),
    sermonEndSeconds: z.number().finite().min(0).nullable(),
  }).strict(),
  z.object({
    action: z.literal("reorder-playlist"),
    playlist: z.string().trim().min(1).max(60),
    videoIds: z.array(VideoIdSchema).max(500),
  }).strict(),
  z.object({
    action: z.literal("reorder-playlists"),
    playlistNames: z.array(z.string().trim().min(1).max(60)).max(6000),
  }).strict(),
  z.object({ action: z.literal("approve"), videoId: VideoIdSchema }).strict(),
  z.object({ action: z.literal("publish-music"), videoId: VideoIdSchema }).strict(),
  z.object({ action: z.literal("unpublish"), videoId: VideoIdSchema }).strict(),
  z.object({ action: z.literal("delete"), videoId: VideoIdSchema }).strict(),
]);
class TranscriptInputError extends Error {}

function isMissingObject(error: unknown): boolean {
  return error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name);
}

function assertStorageConfigured(): void {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error("Configure Cloudflare R2 credentials and bucket in Nexus Director to manage video transcripts.");
  }
}

function directorAuthIsConfigured(): boolean {
  return Boolean(process.env.AUTH_PASSWORD && process.env.AUTH_COOKIE_SECRET);
}

async function readJsonObject(key: string): Promise<unknown | null> {
  assertStorageConfigured();
  try {
    const result = await makeR2Client().send(new GetObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: key,
    }));
    const raw = await result.Body?.transformToString();
    if (!raw) throw new Error(`R2 object ${key} is empty.`);
    return JSON.parse(raw) as unknown;
  } catch (error) {
    if (isMissingObject(error)) return null;
    throw error;
  }
}

async function writeJsonObject(key: string, value: unknown, isPublic = false): Promise<void> {
  assertStorageConfigured();
  await makeR2Client().send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
    Body: JSON.stringify(value),
    ContentType: "application/json",
    CacheControl: isPublic ? "public, max-age=60" : "private, no-store",
  }));
}

async function deleteObject(key: string): Promise<void> {
  assertStorageConfigured();
  await makeR2Client().send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
}

async function readPrivateCatalog(): Promise<z.infer<typeof DirectorVideoCatalogSchema>> {
  const raw = await readJsonObject(PRIVATE_CATALOG_KEY);
  if (raw) return DirectorVideoCatalogSchema.parse(raw);
  const oldPublic = await readJsonObject(PUBLISHED_CATALOG_KEY);
  if (!oldPublic) return { updatedAt: new Date().toISOString(), videos: [], playlistOrder: [], playlistOrders: {} };
  const published = LibraryVideoCatalogSchema.parse(oldPublic);
  return {
    updatedAt: published.updatedAt,
    videos: published.videos.map((video) => DirectorVideoSchema.parse({
      ...video,
      status: "published",
      updatedAt: video.addedAt,
      segments: [],
    })),
    playlistOrder: published.playlistOrder,
    playlistOrders: published.playlistOrders,
  };
}

async function readPublishedCatalog(): Promise<z.infer<typeof LibraryVideoCatalogSchema>> {
  const raw = await readJsonObject(PUBLISHED_CATALOG_KEY);
  return raw
    ? LibraryVideoCatalogSchema.parse(raw)
    : { updatedAt: new Date().toISOString(), videos: [], playlistOrder: [], playlistOrders: {} };
}

async function savePrivateCatalog(
  videos: z.infer<typeof DirectorVideoSchema>[],
  playlistOrders: Record<string, string[]> = {},
  playlistOrder: string[] = [],
): Promise<z.infer<typeof DirectorVideoCatalogSchema>> {
  const catalog = DirectorVideoCatalogSchema.parse({ updatedAt: new Date().toISOString(), videos, playlistOrder, playlistOrders });
  await writeJsonObject(PRIVATE_CATALOG_KEY, catalog);
  return catalog;
}

function playlistNamesFrom(videos: Array<{ playlists: string[] }>): string[] {
  return [...new Set(videos.flatMap((video) => video.playlists))];
}

function normalizePlaylistNames(videos: Array<{ playlists: string[] }>, currentOrder: string[]): string[] {
  const available = playlistNamesFrom(videos);
  return [
    ...currentOrder.filter((playlist) => available.includes(playlist)),
    ...available.filter((playlist) => !currentOrder.includes(playlist)),
  ];
}

function syncPlaylistVideoOrders(
  videos: Array<{ videoId: string; playlists: string[] }>,
  currentOrders: Record<string, string[]>,
  prioritizeVideoId?: string,
): Record<string, string[]> {
  return Object.fromEntries(playlistNamesFrom(videos).map((playlist) => {
    const videoIds = videos.filter((video) => video.playlists.includes(playlist)).map((video) => video.videoId);
    const available = new Set(videoIds);
    const saved = (currentOrders[playlist] ?? []).filter((videoId) => available.has(videoId));
    const ordered = [...saved, ...videoIds.filter((videoId) => !saved.includes(videoId))];
    const finalOrder = prioritizeVideoId && available.has(prioritizeVideoId)
      ? [prioritizeVideoId, ...ordered.filter((videoId) => videoId !== prioritizeVideoId)]
      : ordered;
    return [playlist, finalOrder];
  }));
}

function parseTranscript(transcript: string): z.infer<typeof LibraryVideoSegmentSchema>[] {
  const lines = transcript.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const timestampPattern = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/;
  const toSeconds = (value: string): number | null => {
    const match = timestampPattern.exec(value);
    if (!match) return null;
    const hours = Number(match[1] ?? 0);
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    const milliseconds = Number((match[4] ?? "").padEnd(3, "0"));
    if (minutes > 59 || seconds > 59) return null;
    return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
  };
  const cues: Array<{ startSeconds: number; endSeconds?: number; text: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    const ranged = line.match(/^((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)/);
    if (ranged) {
      const startSeconds = toSeconds(ranged[1]);
      const endSeconds = toSeconds(ranged[2]);
      const text: string[] = [];
      while (index + 1 < lines.length && lines[index + 1].trim() && !lines[index + 1].includes("-->")) {
        index += 1;
        text.push(lines[index].trim());
      }
      if (startSeconds !== null && endSeconds !== null && endSeconds > startSeconds && text.length > 0) {
        cues.push({ startSeconds, endSeconds, text: text.join(" ").replace(/<[^>]*>/g, "").trim() });
      }
      continue;
    }

    const single = line.match(/^((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)(?:\s+(.+))?$/);
    if (!single) continue;
    const startSeconds = toSeconds(single[1]);
    if (startSeconds === null) continue;
    const text = single[2] ? [single[2]] : [];
    while (index + 1 < lines.length && lines[index + 1].trim()) {
      const next = lines[index + 1].trim();
      if (next.includes("-->") || /^((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?)(?:\s+.*)?$/.test(next)) break;
      index += 1;
      text.push(next);
    }
    const content = text.join(" ").replace(/<[^>]*>/g, "").trim();
    if (content) cues.push({ startSeconds, text: content });
  }

  const orderedCues = cues.sort((left, right) => left.startSeconds - right.startSeconds);
  const segments = orderedCues.map((cue, index) => {
    const nextStart = orderedCues[index + 1]?.startSeconds;
    const parsed = LibraryVideoSegmentSchema.safeParse({
      startSeconds: cue.startSeconds,
      endSeconds: cue.endSeconds ?? (nextStart && nextStart > cue.startSeconds ? nextStart : cue.startSeconds + 5),
      text: cue.text,
    });
    if (!parsed.success) {
      throw new TranscriptInputError(`A timestamped transcript segment is invalid: ${parsed.error.issues[0]?.message ?? "check the timestamp and text length."}`);
    }
    return parsed.data;
  });
  if (segments.length > 20000) {
    throw new TranscriptInputError("The transcript contains more than 20,000 timestamped segments.");
  }
  if (segments.length === 0) {
    throw new TranscriptInputError("No timestamped transcript lines found. Use lines like “0:00 Welcome” or SRT/VTT timestamp cues.");
  }
  return segments;
}

async function discoverChannelVideos(pageToken?: string) {
  const { channelTitle, videos: entries, nextPageToken } = await fetchYoutubeChannelVideos(pageToken);
  const now = new Date().toISOString();
  const discovered = entries.map((entry) => DirectorVideoSchema.parse({
      videoId: entry.videoId,
      title: entry.title,
      youtubeUrl: entry.youtubeUrl,
      status: "discovered",
      updatedAt: now,
      segments: [],
    }));
  const catalog = await readPrivateCatalog();
  const existing = new Map(catalog.videos.map((video) => [video.videoId, video]));
  const merged = discovered.map((video) => {
    const prior = existing.get(video.videoId);
    return prior
      ? DirectorVideoSchema.parse({ ...prior, title: video.title, youtubeUrl: video.youtubeUrl })
      : video;
  });
  const foundIds = new Set(merged.map((video) => video.videoId));
  const combined = [
    ...merged,
    ...catalog.videos.filter((video) => !foundIds.has(video.videoId)),
  ];
  if (combined.length > 10000) {
    throw new Error("The Director queue has reached its 10,000-video limit.");
  }
  const saved = await savePrivateCatalog(combined, catalog.playlistOrders, catalog.playlistOrder);
  return {
    catalog: saved,
    discoveredCount: discovered.length,
    channelTitle,
    ...(nextPageToken ? { nextPageToken } : {}),
  };
}

export async function GET() {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json(
      { error: "Configure Director authentication before managing private video sources." },
      { status: 503 },
    );
  }
  try {
    return NextResponse.json(await readPrivateCatalog(), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load Director video sources." },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json(
      { error: "Configure Director authentication before managing private video sources." },
      { status: 503 },
    );
  }
  let action: z.infer<typeof ActionSchema>;
  try {
    action = ActionSchema.parse(await request.json() as unknown);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid video action." },
      { status: 400 },
    );
  }

  try {
    if (action.action === "discover") return NextResponse.json(await discoverChannelVideos(action.pageToken));

    const catalog = await readPrivateCatalog();
    if (action.action === "reorder-playlist") {
      const publishedCatalog = await readPublishedCatalog();
      const expectedIds = publishedCatalog.videos
        .filter((video) => video.playlists.includes(action.playlist))
        .map((video) => video.videoId);
      const submittedIds = new Set(action.videoIds);
      if (
        submittedIds.size !== action.videoIds.length
        || expectedIds.length !== action.videoIds.length
        || expectedIds.some((videoId) => !submittedIds.has(videoId))
      ) {
        return NextResponse.json({ error: "Playlist order must include every published video in that playlist exactly once." }, { status: 400 });
      }

      const playlistOrders = { ...catalog.playlistOrders, [action.playlist]: action.videoIds };
      const updatedPrivateCatalog = await savePrivateCatalog(catalog.videos, playlistOrders, catalog.playlistOrder);
      const updatedPublicCatalog = LibraryVideoCatalogSchema.parse({
        ...publishedCatalog,
        updatedAt: new Date().toISOString(),
        playlistOrders,
      });
      await writeJsonObject(PUBLISHED_CATALOG_KEY, updatedPublicCatalog, true);
      return NextResponse.json({ catalog: updatedPrivateCatalog });
    }

    if (action.action === "reorder-playlists") {
      const publishedCatalog = await readPublishedCatalog();
      const expected = playlistNamesFrom(publishedCatalog.videos);
      const submitted = new Set(action.playlistNames);
      if (
        submitted.size !== action.playlistNames.length
        || expected.length !== action.playlistNames.length
        || expected.some((playlist) => !submitted.has(playlist))
      ) {
        return NextResponse.json({ error: "Playlist order must include every published playlist exactly once." }, { status: 400 });
      }

      const updatedPublicCatalog = LibraryVideoCatalogSchema.parse({
        ...publishedCatalog,
        updatedAt: new Date().toISOString(),
        playlistOrder: action.playlistNames,
      });
      await writeJsonObject(PUBLISHED_CATALOG_KEY, updatedPublicCatalog, true);
      const updatedPrivateCatalog = await savePrivateCatalog(
        catalog.videos,
        catalog.playlistOrders,
        action.playlistNames,
      );
      return NextResponse.json({ catalog: updatedPrivateCatalog });
    }

    if (action.action === "add-music") {
      const videoId = getYoutubeVideoIdFromUrl(action.url);
      if (!videoId) {
        return NextResponse.json({ error: "Enter a valid YouTube video, Shorts, or youtu.be URL." }, { status: 400 });
      }
      const existingVideo = catalog.videos.find((item) => item.videoId === videoId);
      if (existingVideo?.contentType === "music") {
        return NextResponse.json({ error: `This video is already in the Music queue as “${existingVideo.title}”.` }, { status: 409 });
      }
      if (existingVideo && (
        existingVideo.status !== "discovered"
        || existingVideo.segments.length > 0
        || existingVideo.sermonStartSeconds !== undefined
        || existingVideo.sermonEndSeconds !== undefined
      )) {
        return NextResponse.json({
          error: `This video is already in the Sermons queue as “${existingVideo.title}”. Only untouched channel discoveries can be moved to Music.`,
        }, { status: 409 });
      }
      if (!existingVideo && catalog.videos.length >= 10000) {
        return NextResponse.json({ error: "The Director video queue has reached its 10,000-video limit." }, { status: 409 });
      }
      const musicVideo = DirectorVideoSchema.parse({
        ...(existingVideo ?? {}),
        videoId,
        contentType: "music",
        title: action.title,
        youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
        status: "ready",
        updatedAt: new Date().toISOString(),
        playlists: [],
        sermonStartSeconds: undefined,
        sermonEndSeconds: undefined,
        segments: [],
        error: undefined,
      });
      await writeJsonObject(`director/videos/${videoId}.json`, musicVideo);
      const updatedCatalog = await savePrivateCatalog(existingVideo
        ? catalog.videos.map((item) => item.videoId === videoId ? musicVideo : item)
        : [musicVideo, ...catalog.videos], catalog.playlistOrders, catalog.playlistOrder);
      return NextResponse.json({ catalog: updatedCatalog });
    }

    if (action.action === "add") {
      const videoId = getYoutubeVideoIdFromUrl(action.url);
      if (!videoId) {
        return NextResponse.json({ error: "Enter a valid YouTube video, Shorts, or youtu.be URL." }, { status: 400 });
      }
      if (catalog.videos.some((item) => item.videoId === videoId)) {
        return NextResponse.json({ error: "This video is already in the Director queue." }, { status: 409 });
      }
      if (catalog.videos.length >= 10000) {
        return NextResponse.json({ error: "The Director video queue has reached its 10,000-video limit." }, { status: 409 });
      }
      const segments = action.transcript?.trim() ? parseTranscript(action.transcript) : [];
      const video = DirectorVideoSchema.parse({
        videoId,
        contentType: "sermon",
        title: action.title?.trim() || `YouTube video ${videoId}`,
        youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
        playlists: action.playlists ?? [],
        ...(action.sermonStartSeconds !== undefined ? { sermonStartSeconds: action.sermonStartSeconds } : {}),
        ...(action.sermonEndSeconds !== undefined ? { sermonEndSeconds: action.sermonEndSeconds } : {}),
        status: segments.length ? "ready" : "discovered",
        updatedAt: new Date().toISOString(),
        segments,
      });
      if (segments.length) await writeJsonObject(`director/videos/${videoId}.json`, video);
      const updatedCatalog = await savePrivateCatalog([video, ...catalog.videos], catalog.playlistOrders, catalog.playlistOrder);
      return NextResponse.json({ catalog: updatedCatalog });
    }

    if (action.action === "save-details") {
      const video = catalog.videos.find((item) => item.videoId === action.videoId);
      if (!video) return NextResponse.json({ error: "Video not found in the Director catalog." }, { status: 404 });
      if (video.contentType !== "sermon") {
        return NextResponse.json({ error: "Music details are managed in the Music workflow." }, { status: 409 });
      }
      const updatedVideo = DirectorVideoSchema.parse({
        ...video,
        playlists: [...new Set(action.playlists.map((name) => name.trim()).filter(Boolean))],
        sermonStartSeconds: action.sermonStartSeconds ?? undefined,
        sermonEndSeconds: action.sermonEndSeconds ?? undefined,
        updatedAt: new Date().toISOString(),
      });
      let playlistOrders = catalog.playlistOrders;
      let playlistOrder = catalog.playlistOrder;
      if (video.status === "published") {
        const publishedRecord = LibraryVideoRecordSchema.parse(
          await readJsonObject(`published/videos/${video.videoId}.json`),
        );
        const updatedRecord = LibraryVideoRecordSchema.parse({
          ...publishedRecord,
          playlists: updatedVideo.playlists,
          sermonStartSeconds: updatedVideo.sermonStartSeconds,
          sermonEndSeconds: updatedVideo.sermonEndSeconds,
        });
        await writeJsonObject(`published/videos/${video.videoId}.json`, updatedRecord, true);
        const publishedCatalog = await readPublishedCatalog();
        if (!publishedCatalog.videos.some((item) => item.videoId === video.videoId)) {
          throw new Error("The published video is missing from the public catalog.");
        }
        const updatedPublishedVideos = publishedCatalog.videos.map((item) => item.videoId === video.videoId
          ? {
            videoId: updatedRecord.videoId,
            title: updatedRecord.title,
            youtubeUrl: updatedRecord.youtubeUrl,
            addedAt: updatedRecord.addedAt,
            playlists: updatedRecord.playlists,
            ...(updatedRecord.sermonStartSeconds !== undefined
              ? { sermonStartSeconds: updatedRecord.sermonStartSeconds }
              : {}),
            ...(updatedRecord.sermonEndSeconds !== undefined
              ? { sermonEndSeconds: updatedRecord.sermonEndSeconds }
              : {}),
          }
          : item);
        playlistOrders = syncPlaylistVideoOrders(updatedPublishedVideos, publishedCatalog.playlistOrders);
        playlistOrder = normalizePlaylistNames(updatedPublishedVideos, publishedCatalog.playlistOrder);
        const updatedPublicCatalog = LibraryVideoCatalogSchema.parse({
          ...publishedCatalog,
          updatedAt: new Date().toISOString(),
          videos: updatedPublishedVideos,
          playlistOrder,
          playlistOrders,
        });
        await writeJsonObject(PUBLISHED_CATALOG_KEY, updatedPublicCatalog, true);
      } else {
        const detailKey = `director/videos/${video.videoId}.json`;
        const privateRecord = await readJsonObject(detailKey);
        if (privateRecord) await writeJsonObject(detailKey, updatedVideo);
      }
      const updatedCatalog = await savePrivateCatalog(catalog.videos.map((item) =>
        item.videoId === video.videoId ? updatedVideo : item,
      ), playlistOrders, playlistOrder);
      return NextResponse.json({ catalog: updatedCatalog });
    }

    if (action.action === "save-transcript") {
      const video = catalog.videos.find((item) => item.videoId === action.videoId);
      if (!video) return NextResponse.json({ error: "Video not found in the Director catalog." }, { status: 404 });
      if (video.contentType !== "sermon") {
        return NextResponse.json({ error: "Music videos do not use sermon transcripts." }, { status: 409 });
      }
      if (video.status === "published") {
        return NextResponse.json({ error: "Unpublish this video before replacing its transcript." }, { status: 409 });
      }
      const updatedVideo = DirectorVideoSchema.parse({
        ...video,
        status: "ready",
        updatedAt: new Date().toISOString(),
        segments: parseTranscript(action.transcript),
        error: undefined,
      });
      await writeJsonObject(`director/videos/${video.videoId}.json`, updatedVideo);
      const updatedCatalog = await savePrivateCatalog(catalog.videos.map((item) =>
        item.videoId === video.videoId ? updatedVideo : item,
      ), catalog.playlistOrders, catalog.playlistOrder);
      return NextResponse.json({ catalog: updatedCatalog });
    }

    const video = catalog.videos.find((item) => item.videoId === action.videoId);
    if (!video) return NextResponse.json({ error: "Video not found in the Director catalog." }, { status: 404 });

    if (action.action === "publish-music") {
      if (video.contentType !== "music") {
        return NextResponse.json({ error: "Only Music entries can use Music publishing." }, { status: 409 });
      }
      if (video.status === "published") {
        return NextResponse.json({ error: "This Music video is already public." }, { status: 409 });
      }
      const publishedCatalog = await readPublishedCatalog();
      if (!publishedCatalog.videos.some((item) => item.videoId === video.videoId) && publishedCatalog.videos.length >= 500) {
        return NextResponse.json({ error: "The public library has reached its 500-video limit." }, { status: 409 });
      }
      const publishedVideo = LibraryVideoSchema.parse({
        videoId: video.videoId,
        contentType: "music",
        title: video.title,
        youtubeUrl: video.youtubeUrl,
        addedAt: new Date().toISOString(),
        playlists: [],
      });
      const updatedPublishedCatalog = LibraryVideoCatalogSchema.parse({
        ...publishedCatalog,
        updatedAt: new Date().toISOString(),
        videos: [publishedVideo, ...publishedCatalog.videos.filter((item) => item.videoId !== video.videoId)],
      });
      await writeJsonObject(PUBLISHED_CATALOG_KEY, updatedPublishedCatalog, true);
      revalidatePath("/library");
      revalidatePath("/library/music");
      const publishedMusicVideo = DirectorVideoSchema.parse({
        ...video,
        status: "published",
        updatedAt: new Date().toISOString(),
      });
      const updatedPrivateCatalog = await savePrivateCatalog(catalog.videos.map((item) =>
        item.videoId === video.videoId ? publishedMusicVideo : item,
      ), catalog.playlistOrders, catalog.playlistOrder);
      return NextResponse.json({ catalog: updatedPrivateCatalog });
    }

    if (action.action === "approve") {
      if (video.contentType !== "sermon") {
        return NextResponse.json({ error: "Music videos use the Music publishing workflow." }, { status: 409 });
      }
      if (
        video.sermonStartSeconds === undefined
        || video.sermonEndSeconds === undefined
        || video.sermonEndSeconds <= video.sermonStartSeconds
      ) {
        return NextResponse.json(
          { error: "Set and save both sermon start and end times before publishing this video." },
          { status: 409 },
        );
      }
      if (video.segments.length === 0) {
        return NextResponse.json({ error: "Paste and save a timestamped transcript before approval." }, { status: 409 });
      }
      const publishedRecord = LibraryVideoRecordSchema.parse({
        videoId: video.videoId,
        title: video.title,
        youtubeUrl: video.youtubeUrl,
        addedAt: new Date().toISOString(),
        playlists: video.playlists,
        ...(video.sermonStartSeconds !== undefined ? { sermonStartSeconds: video.sermonStartSeconds } : {}),
        ...(video.sermonEndSeconds !== undefined ? { sermonEndSeconds: video.sermonEndSeconds } : {}),
        segments: video.segments,
      });
      const publishedCatalog = await readPublishedCatalog();
      if (
        !publishedCatalog.videos.some((item) => item.videoId === video.videoId) &&
        publishedCatalog.videos.length >= 500
      ) {
        return NextResponse.json({ error: "The public video library has reached its 500-video limit." }, { status: 409 });
      }
      const updatedPublishedVideos = [{
        videoId: publishedRecord.videoId,
        title: publishedRecord.title,
        youtubeUrl: publishedRecord.youtubeUrl,
        addedAt: publishedRecord.addedAt,
        playlists: publishedRecord.playlists,
        ...(publishedRecord.sermonStartSeconds !== undefined
          ? { sermonStartSeconds: publishedRecord.sermonStartSeconds }
          : {}),
        ...(publishedRecord.sermonEndSeconds !== undefined
          ? { sermonEndSeconds: publishedRecord.sermonEndSeconds }
          : {}),
      }, ...publishedCatalog.videos.filter((item) => item.videoId !== video.videoId)];
      const playlistOrders = syncPlaylistVideoOrders(
        updatedPublishedVideos,
        publishedCatalog.playlistOrders,
        video.videoId,
      );
      const playlistOrder = normalizePlaylistNames(updatedPublishedVideos, publishedCatalog.playlistOrder);
      await writeJsonObject(`published/videos/${video.videoId}.json`, publishedRecord, true);
      const updatedPublicCatalog = LibraryVideoCatalogSchema.parse({
        ...publishedCatalog,
        updatedAt: new Date().toISOString(),
        playlistOrder,
        playlistOrders,
        videos: updatedPublishedVideos,
      });
      await writeJsonObject(PUBLISHED_CATALOG_KEY, updatedPublicCatalog, true);
      const approved = DirectorVideoSchema.parse({
        ...video,
        status: "published",
        updatedAt: new Date().toISOString(),
        error: undefined,
      });
      const updatedPrivateCatalog = await savePrivateCatalog(catalog.videos.map((item) =>
        item.videoId === video.videoId ? approved : item,
      ), playlistOrders, playlistOrder);
      return NextResponse.json({ catalog: updatedPrivateCatalog });
    }

    if (action.action === "unpublish") {
      const publishedCatalog = await readPublishedCatalog();
      const publishedRecord = await readJsonObject(`published/videos/${video.videoId}.json`);
      const transcript = publishedRecord
        ? LibraryVideoRecordSchema.parse(publishedRecord).segments
        : video.segments;
      const updatedPublishedVideos = publishedCatalog.videos
        .filter((item) => item.videoId !== video.videoId);
      const playlistOrders = syncPlaylistVideoOrders(updatedPublishedVideos, publishedCatalog.playlistOrders);
      const playlistOrder = normalizePlaylistNames(updatedPublishedVideos, publishedCatalog.playlistOrder);
      const updatedPublicCatalog = LibraryVideoCatalogSchema.parse({
        ...publishedCatalog,
        updatedAt: new Date().toISOString(),
        videos: updatedPublishedVideos,
        playlistOrder,
        playlistOrders,
      });
      await writeJsonObject(PUBLISHED_CATALOG_KEY, updatedPublicCatalog, true);
      if (video.contentType === "music") {
        revalidatePath("/library");
        revalidatePath("/library/music");
      }
      await deleteObject(`published/videos/${video.videoId}.json`);
      const draft = DirectorVideoSchema.parse({
        ...video,
        status: "ready",
        updatedAt: new Date().toISOString(),
        segments: transcript,
      });
      await writeJsonObject(`director/videos/${video.videoId}.json`, draft);
      const updatedPrivateCatalog = await savePrivateCatalog(catalog.videos.map((item) =>
        item.videoId === video.videoId ? draft : item,
      ), playlistOrders, playlistOrder);
      return NextResponse.json({ catalog: updatedPrivateCatalog });
    }

    if (video.status === "published") {
      return NextResponse.json({ error: "Unpublish this video before deleting its Director record." }, { status: 409 });
    }
    await deleteObject(`director/videos/${video.videoId}.json`);
    const updatedCatalog = await savePrivateCatalog(
      catalog.videos.filter((item) => item.videoId !== video.videoId),
      catalog.playlistOrders,
      catalog.playlistOrder,
    );
    return NextResponse.json({ catalog: updatedCatalog });
  } catch (error) {
    if (error instanceof TranscriptInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Video operation failed." },
      { status: 502 },
    );
  }
}
