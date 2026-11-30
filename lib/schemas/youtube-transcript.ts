import { z } from "zod";
import { LibraryVideoSegmentSchema } from "@/lib/schemas/library-video";

export const YoutubeTranscriptResponseSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  transcript: z.string().max(1_000_000),
  segments: z.array(LibraryVideoSegmentSchema).min(1).max(20_000),
}).strict();
