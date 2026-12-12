import { z } from "zod";

const TopicResourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("book"), ref: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("video"), ref: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
  z.object({ kind: z.literal("pastoralAnswer"), ref: z.string().min(1) }).strict(),
]);

const BrandingSchema = z.object({
  title: z.string(),
  shortName: z.string(),
  tagline: z.string(),
  description: z.string(),
  accentColor: z.enum(["amber", "cyan", "emerald", "rose", "violet"]),
  colorMode: z.enum(["dark", "light"]),
  askLibraryEnabled: z.boolean(),
  heroLayout: z.enum(["cinematic", "split", "simple"]),
  simpleCoverLayer: z.enum(["behind", "foreground"]),
  featuredSermonIds: z.array(z.string()),
  featuredShortSlugs: z.array(z.string()),
  featuredBookSlugs: z.array(z.string()),
  topicCollections: z.array(z.object({
    id: z.string(),
    title: z.string(),
    description: z.string(),
    resources: z.array(TopicResourceSchema),
  }).strict()),
  sections: z.array(z.enum([
    "featuredSermons",
    "featuredShorts",
    "featuredBooks",
    "continueReading",
    "newReleases",
    "myList",
    "allBooks",
    "topicCollections",
  ])),
  coverImageUrl: z.string().url().nullable(),
  logoImageUrl: z.string().url().nullable(),
}).strict();

const BookSchema = z.object({
  slug: z.string(),
  title: z.string(),
  subtitle: z.string(),
  authorName: z.string(),
  publishedAt: z.string(),
  updatedAt: z.string(),
  wordCount: z.number(),
  chapterCount: z.number(),
  synopsis: z.string(),
  coverAccent: z.enum(["amber", "cyan", "emerald", "rose", "violet", "slate"]),
  template: z.string(),
  coverImageUrl: z.string().url().nullable().optional(),
  authorImageUrl: z.string().url().nullable().optional(),
}).strict();

const VideoSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string(),
  youtubeUrl: z.string().url(),
  addedAt: z.string(),
  playlists: z.array(z.string()),
  sermonStartSeconds: z.number().optional(),
  sermonEndSeconds: z.number().optional(),
}).strict();

const ShortSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  thumbnailUrl: z.string().url().optional(),
  sourceType: z.enum(["youtube", "upload"]),
  videoTitle: z.string().optional(),
  updatedAt: z.string(),
}).strict();

const FaqSchema = z.object({
  id: z.string(),
  category: z.string(),
  question: z.string(),
  synopsis: z.string().optional(),
  answer: z.string(),
  sources: z.array(z.object({
    ref: z.string(),
    kind: z.enum(["book", "video"]),
    title: z.string(),
    excerpt: z.string(),
    href: z.string(),
    videoId: z.string().optional(),
    startSeconds: z.number().optional(),
    endSeconds: z.number().optional(),
  }).strict()),
  updatedAt: z.string(),
  publishedAt: z.string(),
}).strict();

export const PublicLibraryFeedSchema = z.object({
  branding: BrandingSchema,
  books: z.object({ updatedAt: z.string(), books: z.array(BookSchema) }).strict(),
  videos: z.object({
    updatedAt: z.string(),
    videos: z.array(VideoSchema),
    playlistOrder: z.array(z.string()),
    playlistOrders: z.record(z.string(), z.array(z.string())),
  }).strict(),
  shorts: z.object({ updatedAt: z.string(), shorts: z.array(ShortSummarySchema) }).strict(),
  faqs: z.object({ updatedAt: z.string(), faqs: z.array(FaqSchema) }).strict(),
}).strict();

export const BookDetailSchema = z.object({
  slug: z.string(),
  title: z.string(),
  subtitle: z.string(),
  authorName: z.string(),
  coverImageUrl: z.string().url().nullable(),
  authorImageUrl: z.string().url().nullable(),
  introduction: z.string(),
  aboutAuthor: z.string().nullable(),
  totalWordCount: z.number(),
  chapters: z.array(z.object({
    number: z.number(),
    title: z.string(),
    sections: z.array(z.object({ heading: z.string(), body: z.string() }).strict()),
    forwardQuestion: z.string(),
    keyTakeaways: z.array(z.string()),
    reflectionQuestions: z.array(z.string()),
  }).strict()),
}).strict();

export const ShortDetailSchema = z.object({
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  thumbnailUrl: z.string().url().optional(),
  source: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("youtube"),
      videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
      videoTitle: z.string(),
    }).strict(),
    z.object({ type: z.literal("upload"), sourceUrl: z.string().url() }).strict(),
  ]),
  startSeconds: z.number(),
  endSeconds: z.number(),
  aspectRatio: z.string(),
  captions: z.array(z.object({
    startSeconds: z.number(),
    endSeconds: z.number(),
    text: z.string(),
  }).strict()),
}).strict();

export const AskResponseSchema = z.object({
  answer: z.string(),
  synopsis: z.string().optional(),
  sources: z.array(z.object({
    ref: z.string(),
    kind: z.enum(["book", "video"]),
    title: z.string(),
    excerpt: z.string(),
    href: z.string().optional(),
    videoId: z.string().optional(),
    startSeconds: z.number().optional(),
    endSeconds: z.number().optional(),
  }).strict()),
}).strict();

export type PublicLibraryFeed = z.infer<typeof PublicLibraryFeedSchema>;
export type PublicBook = PublicLibraryFeed["books"]["books"][number];
export type PublicVideo = PublicLibraryFeed["videos"]["videos"][number];
export type PublicShort = PublicLibraryFeed["shorts"]["shorts"][number];
export type PublicFaq = PublicLibraryFeed["faqs"]["faqs"][number];
export type BookDetail = z.infer<typeof BookDetailSchema>;
export type ShortDetail = z.infer<typeof ShortDetailSchema>;
