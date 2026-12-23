import { z } from "zod";

export const LibraryVideoSegmentSchema = z.object({
  startSeconds: z.number().finite().min(0),
  endSeconds: z.number().finite().min(0),
  text: z.string().trim().min(1).max(2000),
}).strict();

const VideoPlaylistsSchema = z.array(z.string().trim().min(1).max(60)).max(12).default([]);
const PlaylistOrdersSchema = z.record(
  z.string().trim().min(1).max(60),
  z.array(z.string().regex(/^[A-Za-z0-9_-]{11}$/))
    .max(500)
    .refine((videoIds) => new Set(videoIds).size === videoIds.length, "Playlist video order must be unique."),
).default({});
const PlaylistNameOrderSchema = z.array(z.string().trim().min(1).max(60))
  .max(6000)
  .refine((playlists) => new Set(playlists).size === playlists.length, "Playlist names must be unique.");
export const LibraryVideoTypeSchema = z.enum(["sermon", "music"]);

export const LibraryVideoSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  contentType: LibraryVideoTypeSchema.default("sermon"),
  title: z.string().trim().min(1).max(200),
  youtubeUrl: z.string().url(),
  addedAt: z.string().datetime(),
  playlists: VideoPlaylistsSchema,
  sermonStartSeconds: z.number().finite().min(0).optional(),
  sermonEndSeconds: z.number().finite().min(0).optional(),
}).strip();

export const LibraryVideoCatalogSchema = z.object({
  updatedAt: z.string().datetime(),
  videos: z.array(LibraryVideoSchema).max(500),
  playlistOrder: PlaylistNameOrderSchema.default([]),
  playlistOrders: PlaylistOrdersSchema,
}).strict();

export const LibraryVideoRecordSchema = LibraryVideoSchema.extend({
  segments: z.array(LibraryVideoSegmentSchema).min(1).max(20000),
}).strict();

export const DirectorVideoStatusSchema = z.enum([
  "discovered",
  "processing",
  "ready",
  "published",
  "failed",
]);

export const DirectorVideoSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  contentType: LibraryVideoTypeSchema.default("sermon"),
  title: z.string().trim().min(1).max(200),
  youtubeUrl: z.string().url(),
  status: DirectorVideoStatusSchema,
  updatedAt: z.string().datetime(),
  playlists: VideoPlaylistsSchema,
  sermonStartSeconds: z.number().finite().min(0).optional(),
  sermonEndSeconds: z.number().finite().min(0).optional(),
  segments: z.array(LibraryVideoSegmentSchema).max(20000).default([]),
  error: z.string().max(1000).optional(),
}).strict().refine(
  (video) => video.sermonStartSeconds === undefined
    || video.sermonEndSeconds === undefined
    || video.sermonEndSeconds > video.sermonStartSeconds,
  { message: "Sermon end must be after its start.", path: ["sermonEndSeconds"] },
);

export const DirectorVideoCatalogSchema = z.object({
  updatedAt: z.string().datetime(),
  videos: z.array(DirectorVideoSchema).max(10000),
  playlistOrder: PlaylistNameOrderSchema.default([]),
  playlistOrders: PlaylistOrdersSchema,
}).strict();

export type LibraryVideo = z.infer<typeof LibraryVideoSchema>;
export type LibraryVideoSegment = z.infer<typeof LibraryVideoSegmentSchema>;
export type LibraryVideoRecord = z.infer<typeof LibraryVideoRecordSchema>;
export type DirectorVideo = z.infer<typeof DirectorVideoSchema>;

export function filterSermonSegments(
  segments: LibraryVideoSegment[],
  video: Pick<LibraryVideo, "sermonStartSeconds" | "sermonEndSeconds">,
): LibraryVideoSegment[] {
  return segments
    .filter((segment) => (
      segment.endSeconds > segment.startSeconds
      && (video.sermonStartSeconds === undefined || segment.startSeconds >= video.sermonStartSeconds)
      && (video.sermonEndSeconds === undefined || segment.endSeconds <= video.sermonEndSeconds)
    ))
    .sort((first, second) => first.startSeconds - second.startSeconds);
}

export function isSermonClip(
  video: Pick<LibraryVideo, "contentType" | "sermonStartSeconds" | "sermonEndSeconds">,
): boolean {
  return video.contentType === "sermon"
    && video.sermonStartSeconds !== undefined
    && video.sermonEndSeconds !== undefined
    && video.sermonEndSeconds > video.sermonStartSeconds;
}

export function isMusicVideo(video: Pick<LibraryVideo, "contentType">): boolean {
  return video.contentType === "music";
}
