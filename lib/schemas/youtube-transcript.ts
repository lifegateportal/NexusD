import { z } from "zod";
import { LibraryVideoSegmentSchema } from "@/lib/schemas/library-video";

export const EbookTranscriptSourceVideoSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string().trim().min(1).max(200),
}).strict();

export const EbookTranscriptSourceCatalogSchema = z.object({
  publishedVideos: z.array(EbookTranscriptSourceVideoSchema).max(500),
  booksOnlyVideos: z.array(EbookTranscriptSourceVideoSchema).max(10000),
}).strict();

export const YoutubeTranscriptResponseSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  transcript: z.string().max(1_000_000),
  segments: z.array(LibraryVideoSegmentSchema).min(1).max(20_000),
}).strict();
