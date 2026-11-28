import { z } from "zod";

export const LibraryFaqSourceSchema = z.object({
  ref: z.string().min(1).max(64),
  kind: z.enum(["book", "video"]),
  title: z.string().min(1).max(300),
  excerpt: z.string().max(3000),
  href: z.string().max(2000).refine((value) =>
    value.startsWith("/library/")
    || /^https:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//.test(value),
  ),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
  startSeconds: z.number().finite().min(0).optional(),
  endSeconds: z.number().finite().min(0).optional(),
}).strict();

export const LibraryFaqSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  category: z.string().trim().min(1).max(80),
  question: z.string().trim().min(4).max(300),
  synopsis: z.string().trim().min(1).max(800).optional(),
  answer: z.string().trim().min(1).max(20000),
  sources: z.array(LibraryFaqSourceSchema).min(1).max(12),
  updatedAt: z.string().datetime(),
  publishedAt: z.string().datetime(),
}).strict();

export const LibraryFaqCatalogSchema = z.object({
  updatedAt: z.string().datetime(),
  faqs: z.array(LibraryFaqSchema).max(100),
}).strict();

export const DirectorFaqSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  category: z.string().trim().min(1).max(80),
  question: z.string().trim().min(4).max(300),
  synopsis: z.string().trim().min(1).max(800).optional(),
  answer: z.string().trim().max(20000).optional(),
  sources: z.array(LibraryFaqSourceSchema).max(12).default([]),
  status: z.enum(["draft", "published"]),
  updatedAt: z.string().datetime(),
  generated: z.boolean().default(false),
}).strict();

export const DirectorFaqCatalogSchema = z.object({
  updatedAt: z.string().datetime(),
  faqs: z.array(DirectorFaqSchema).max(100),
}).strict();
