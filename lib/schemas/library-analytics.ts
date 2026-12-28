import { z } from "zod";

const DeviceSchema = z.enum(["mobile", "tablet", "desktop"]);
const PathSchema = z.string().regex(/^\/library(?:\/[^\s?#]*)?$/).max(300);
const ContentIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const ContentTitleSchema = z.string().trim().min(1).max(200);
const StreamContentTypeSchema = z.enum(["sermon", "music"]);
const ProgressPercentSchema = z.union([
  z.literal(25),
  z.literal(50),
  z.literal(75),
  z.literal(90),
]);

const CommonEventFields = {
  path: PathSchema,
  sessionId: z.string().uuid(),
  browserId: z.string().uuid().nullable().optional(),
};

const LibraryTrafficEventSchema = z.discriminatedUnion("eventType", [
  z.object({
    eventType: z.literal("page_view"),
    ...CommonEventFields,
    pageTitle: z.string().trim().min(1).max(300).optional(),
    source: z.string().trim().min(1).max(253),
    device: DeviceSchema,
  }).strict(),
  z.object({
    eventType: z.literal("book_open"),
    ...CommonEventFields,
    contentType: z.literal("book"),
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
  }).strict(),
  z.object({
    eventType: z.literal("reader_start"),
    ...CommonEventFields,
    contentType: z.literal("book"),
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
  }).strict(),
  z.object({
    eventType: z.literal("reader_progress"),
    ...CommonEventFields,
    contentType: z.literal("book"),
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
    progressPercent: ProgressPercentSchema,
  }).strict(),
  z.object({
    eventType: z.literal("video_open"),
    ...CommonEventFields,
    contentType: StreamContentTypeSchema,
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
  }).strict(),
  z.object({
    eventType: z.literal("video_start"),
    ...CommonEventFields,
    contentType: StreamContentTypeSchema,
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
  }).strict(),
  z.object({
    eventType: z.literal("video_progress"),
    ...CommonEventFields,
    contentType: StreamContentTypeSchema,
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
    progressPercent: ProgressPercentSchema,
  }).strict(),
  z.object({
    eventType: z.literal("short_open"),
    ...CommonEventFields,
    contentType: z.literal("short"),
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
  }).strict(),
  z.object({
    eventType: z.literal("short_start"),
    ...CommonEventFields,
    contentType: z.literal("short"),
    contentId: ContentIdSchema,
    contentTitle: ContentTitleSchema,
  }).strict(),
  z.object({
    eventType: z.literal("search"),
    ...CommonEventFields,
    hasResults: z.boolean(),
  }).strict(),
]);

export const LibraryTrafficEventInputSchema = z.preprocess((value) => {
  if (
    typeof value === "object"
    && value !== null
    && !("eventType" in value)
  ) {
    return { ...value, eventType: "page_view" };
  }
  return value;
}, LibraryTrafficEventSchema);

const DailyTrafficSchema = z.object({
  date: z.string(),
  pageViews: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
});

const TrafficGroupSchema = z.object({
  label: z.string(),
  pageViews: z.number().int().nonnegative(),
});

const ContentGroupSchema = z.object({
  label: z.string(),
  interactions: z.number().int().nonnegative(),
});

const ProgressSummarySchema = z.object({
  at25: z.number().int().nonnegative(),
  at50: z.number().int().nonnegative(),
  at75: z.number().int().nonnegative(),
  at90: z.number().int().nonnegative(),
});

export const LibraryTrafficSummarySchema = z.object({
  days: z.number().int().positive(),
  pageViews: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
  estimatedUniqueBrowsers: z.number().int().nonnegative(),
  byDay: z.array(DailyTrafficSchema),
  topPages: z.array(TrafficGroupSchema),
  topSources: z.array(TrafficGroupSchema),
  devices: z.array(TrafficGroupSchema),
  byCountry: z.array(TrafficGroupSchema),
  engagement: z.object({
    bookOpens: z.number().int().nonnegative(),
    readerStarts: z.number().int().nonnegative(),
    readingProgress: ProgressSummarySchema,
    videoOpens: z.number().int().nonnegative(),
    videoStarts: z.number().int().nonnegative(),
    videoProgress: ProgressSummarySchema,
    searches: z.number().int().nonnegative(),
    searchesWithResults: z.number().int().nonnegative(),
    searchesWithoutResults: z.number().int().nonnegative(),
    topBooksOpened: z.array(ContentGroupSchema),
    topSermonsPlayed: z.array(ContentGroupSchema),
    topMusicPlayed: z.array(ContentGroupSchema),
    topShortsPlayed: z.array(ContentGroupSchema),
  }).strict(),
}).strict();

export type LibraryTrafficEventInput = z.infer<typeof LibraryTrafficEventInputSchema>;
export type LibraryTrafficSummary = z.infer<typeof LibraryTrafficSummarySchema>;
