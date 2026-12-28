import { createHmac, randomUUID } from "node:crypto";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { z } from "zod";
import { env } from "@/lib/env";
import { makeR2Client } from "@/lib/r2-storage";
import {
  LibraryTrafficSummarySchema,
} from "@/lib/schemas/library-analytics";
import type {
  LibraryTrafficEventInput,
  LibraryTrafficSummary,
} from "@/lib/schemas/library-analytics";

const EVENT_PREFIX = "director/library-analytics/events";
const DeviceSchema = z.enum(["mobile", "tablet", "desktop"]);
const ProgressPercentSchema = z.union([
  z.literal(25),
  z.literal(50),
  z.literal(75),
  z.literal(90),
]);
const CountryCodeSchema = z.string().regex(/^[A-Z]{2}$/);

const StoredEventSchema = z.object({
  viewedAt: z.string().datetime(),
  path: z.string().regex(/^\/library(?:\/[^\s?#]*)?$/).max(300),
  eventType: z.enum([
    "page_view",
    "book_open",
    "reader_start",
    "reader_progress",
    "video_open",
    "video_start",
    "video_progress",
    "short_open",
    "short_start",
    "search",
  ]).default("page_view"),
  pageTitle: z.string().trim().min(1).max(300).optional(),
  sessionHash: z.string().regex(/^[a-f0-9]{64}$/),
  browserHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  countryCode: CountryCodeSchema.default("ZZ"),
  source: z.string().trim().min(1).max(253).optional(),
  device: DeviceSchema.optional(),
  contentType: z.enum(["book", "sermon", "music", "short"]).optional(),
  contentId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional(),
  contentTitle: z.string().trim().min(1).max(200).optional(),
  progressPercent: ProgressPercentSchema.optional(),
  hasResults: z.boolean().optional(),
}).strict();

function assertStorageConfigured(): void {
  if (
    !env.R2_ACCOUNT_ID
    || !env.R2_ACCESS_KEY_ID
    || !env.R2_SECRET_ACCESS_KEY
    || !env.R2_BUCKET_NAME
  ) {
    throw new Error("Configure Cloudflare R2 before collecting library traffic.");
  }
  if (!env.AUTH_PASSWORD || !env.AUTH_COOKIE_SECRET) {
    throw new Error("Configure Director authentication before collecting library traffic.");
  }
}

function sessionHash(sessionId: string): string {
  const secret = env.AUTH_COOKIE_SECRET;
  if (!secret) throw new Error("Configure Director authentication before collecting library traffic.");
  return createHmac("sha256", secret)
    .update(sessionId)
    .digest("hex");
}

function browserHash(browserId: string): string {
  const secret = env.AUTH_COOKIE_SECRET;
  if (!secret) throw new Error("Configure Director authentication before collecting library traffic.");
  return createHmac("sha256", secret)
    .update("browser:")
    .update(browserId)
    .digest("hex");
}

export async function recordLibraryTrafficEvent(
  input: LibraryTrafficEventInput,
  countryCode: string,
): Promise<void> {
  assertStorageConfigured();
  const viewedAt = new Date();
  const date = viewedAt.toISOString().slice(0, 10);
  const event = StoredEventSchema.parse({
    viewedAt: viewedAt.toISOString(),
    eventType: input.eventType,
    path: input.path,
    ...("pageTitle" in input && input.pageTitle ? { pageTitle: input.pageTitle } : {}),
    sessionHash: sessionHash(input.sessionId),
    ...(input.browserId ? { browserHash: browserHash(input.browserId) } : {}),
    countryCode: CountryCodeSchema.parse(countryCode),
    ...("source" in input ? { source: input.source } : {}),
    ...("device" in input ? { device: input.device } : {}),
    ...("contentType" in input ? { contentType: input.contentType } : {}),
    ...("contentId" in input ? { contentId: input.contentId } : {}),
    ...("contentTitle" in input ? { contentTitle: input.contentTitle } : {}),
    ...("progressPercent" in input ? { progressPercent: input.progressPercent } : {}),
    ...("hasResults" in input ? { hasResults: input.hasResults } : {}),
  });

  await makeR2Client().send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: `${EVENT_PREFIX}/${date}/${randomUUID()}.json`,
    Body: JSON.stringify(event),
    ContentType: "application/json",
    CacheControl: "private, no-store",
  }));
}

async function listEventKeys(
  client: ReturnType<typeof makeR2Client>,
  date: string,
): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;

  do {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: env.R2_BUCKET_NAME,
      Prefix: `${EVENT_PREFIX}/${date}/`,
      ContinuationToken: continuationToken,
    }));
    keys.push(...(result.Contents ?? []).flatMap((object) => object.Key ? [object.Key] : []));
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);

  return keys;
}

async function readEvent(client: ReturnType<typeof makeR2Client>, key: string) {
  const result = await client.send(new GetObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
  }));
  const body = await result.Body?.transformToString();
  if (!body) throw new Error(`Library traffic event ${key} is empty.`);
  return StoredEventSchema.parse(JSON.parse(body) as unknown);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapItem: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapItem(items[index]);
    }
  }));
  return results;
}

function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

type ContentSessions = { label: string; sessions: Set<string> };

function addContentSession(
  map: Map<string, ContentSessions>,
  event: { contentId?: string; contentTitle?: string; sessionHash: string },
): void {
  if (!event.contentId) return;
  const entry = map.get(event.contentId) ?? {
    label: event.contentTitle ?? event.contentId,
    sessions: new Set<string>(),
  };
  if (event.contentTitle) entry.label = event.contentTitle;
  entry.sessions.add(event.sessionHash);
  map.set(event.contentId, entry);
}

function rankContent(map: Map<string, ContentSessions>) {
  return [...map.values()]
    .map(({ label, sessions }) => ({ label, interactions: sessions.size }))
    .sort((a, b) => b.interactions - a.interactions || a.label.localeCompare(b.label))
    .slice(0, 10);
}

function formatPageLabel(
  path: string,
  pageTitle: string | undefined,
  contentTitles: Map<string, string>,
): string {
  const routeLabels: Record<string, string> = {
    "/library": "Library home",
    "/library/books": "Books",
    "/library/videos": "Sermons",
    "/library/faqs": "Pastoral answers",
    "/library/ask": "Ask the library",
    "/library/watch": "Watch & listen",
    "/library/music": "Music",
    "/library/trailers": "Trailers",
    "/library/shorts": "Shorts",
    "/library/my-list": "My reading list",
    "/library/about": "About",
    "/library/connect": "Contact",
    "/library/contact": "Contact",
    "/library/privacy": "Privacy",
    "/library/terms": "Terms of use",
  };
  const knownRoute = routeLabels[path];
  if (knownRoute) return knownRoute;

  const segments = path.split("/").filter(Boolean);
  if (segments.length === 2) {
    const bookTitle = contentTitles.get(`book:${segments[1]}`);
    if (bookTitle) return bookTitle;
  }
  if (segments.length === 3 && segments[2] === "read") {
    const bookTitle = contentTitles.get(`book:${segments[1]}`);
    if (bookTitle) return `Reader: ${bookTitle}`;
  }
  if (segments[1] === "videos" && segments.length > 2) {
    const title = contentTitles.get(`sermon:${segments[2]}`);
    if (title) return `Sermon: ${title}`;
  }
  if (segments[1] === "music" && segments.length > 2) {
    const title = contentTitles.get(`music:${segments[2]}`);
    if (title) return `Music: ${title}`;
  }
  if (segments[1] === "shorts" && segments.length > 2) {
    const title = contentTitles.get(`short:${segments[2]}`);
    if (title) return `Short: ${title}`;
  }

  const title = pageTitle
    ?.replace(/\s*\|\s*Pastor Josh Digital Library$/i, "")
    .trim();
  if (title) return title;

  const humanize = (value: string) => value
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
  if (segments.length === 2) return `Book: ${humanize(segments[1])}`;
  if (segments.length === 3 && segments[2] === "read") {
    return `Reader: ${humanize(segments[1])}`;
  }
  if (segments[1] === "videos" && segments.length > 2) return "Sermon video";
  if (segments[1] === "music" && segments.length > 2) return "Music video";
  return humanize(segments.at(-1) ?? "Library");
}

export async function readLibraryTraffic(days: number): Promise<LibraryTrafficSummary> {
  assertStorageConfigured();
  const client = makeR2Client();
  const today = new Date();
  const dates = Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() - (days - index - 1),
    ));
    return date.toISOString().slice(0, 10);
  });
  const keysByDay = await Promise.all(dates.map((date) => listEventKeys(client, date)));
  const allKeys = keysByDay.flat();
  const events = await mapWithConcurrency(allKeys, 16, (key) => readEvent(client, key));
  const pageViewsByDay = new Map(dates.map((date) => [date, 0]));
  const sessionsByDay = new Map(dates.map((date) => [date, new Set<string>()]));
  const sessions = new Set<string>();
  const browserProfiles = new Set<string>();
  const contentTitles = new Map<string, string>();
  for (const event of events) {
    if (event.contentType && event.contentId && event.contentTitle) {
      contentTitles.set(`${event.contentType}:${event.contentId}`, event.contentTitle);
    }
  }
  const pages = new Map<string, number>();
  const pageLabels = new Map<string, string>();
  const sources = new Map<string, number>();
  const devices = new Map<string, number>();
  const countries = new Map<string, number>();
  const bookOpens = new Set<string>();
  const readerStarts = new Set<string>();
  const booksOpenedByTitle = new Map<string, ContentSessions>();
  const sermonsPlayedByTitle = new Map<string, ContentSessions>();
  const musicPlayedByTitle = new Map<string, ContentSessions>();
  const shortsPlayedByTitle = new Map<string, ContentSessions>();
  const readingProgress = new Map<number, Set<string>>([
    [25, new Set()],
    [50, new Set()],
    [75, new Set()],
    [90, new Set()],
  ]);
  const videoOpens = new Set<string>();
  const videoStarts = new Set<string>();
  const videoProgress = new Map<number, Set<string>>([
    [25, new Set()],
    [50, new Set()],
    [75, new Set()],
    [90, new Set()],
  ]);
  let searches = 0;
  let searchesWithResults = 0;
  let searchesWithoutResults = 0;
  let pageViewCount = 0;

  for (const event of events) {
    const contentKey = event.contentId ? `${event.sessionHash}:${event.contentId}` : "";
    if (event.eventType === "book_open") {
      bookOpens.add(contentKey);
      addContentSession(booksOpenedByTitle, event);
    }
    if (event.eventType === "reader_start") readerStarts.add(contentKey);
    if (event.eventType === "reader_progress" && event.progressPercent) {
      readingProgress.get(event.progressPercent)?.add(contentKey);
    }
    if (event.eventType === "video_open") videoOpens.add(contentKey);
    if (event.eventType === "video_start") {
      videoStarts.add(contentKey);
      if (event.contentType === "sermon") addContentSession(sermonsPlayedByTitle, event);
      if (event.contentType === "music") addContentSession(musicPlayedByTitle, event);
    }
    if (event.eventType === "video_progress" && event.progressPercent) {
      videoProgress.get(event.progressPercent)?.add(contentKey);
    }
    if (event.eventType === "short_start") addContentSession(shortsPlayedByTitle, event);
    if (event.eventType === "search") {
      searches += 1;
      if (event.hasResults) searchesWithResults += 1;
      else searchesWithoutResults += 1;
    }
    if (event.eventType !== "page_view") continue;

    pageViewCount += 1;
    const date = event.viewedAt.slice(0, 10);
    pageViewsByDay.set(date, (pageViewsByDay.get(date) ?? 0) + 1);
    sessionsByDay.get(date)?.add(event.sessionHash);
    sessions.add(event.sessionHash);
    if (event.browserHash) browserProfiles.add(event.browserHash);
    increment(pages, event.path);
    if (!pageLabels.has(event.path) || event.pageTitle) {
      pageLabels.set(event.path, formatPageLabel(event.path, event.pageTitle, contentTitles));
    }
    if (event.source) increment(sources, event.source);
    if (event.device) increment(devices, event.device);
    increment(countries, event.countryCode === "ZZ" ? "Unknown" : event.countryCode);
  }

  const groups = (map: Map<string, number>) => [...map.entries()]
    .map(([label, pageViews]) => ({ label, pageViews }))
    .sort((a, b) => b.pageViews - a.pageViews || a.label.localeCompare(b.label))
    .slice(0, 10);
  const topPages = [...pages.entries()]
    .map(([path, pageViews]) => ({
      label: pageLabels.get(path) ?? formatPageLabel(path, undefined, contentTitles),
      pageViews,
    }))
    .sort((a, b) => b.pageViews - a.pageViews || a.label.localeCompare(b.label))
    .slice(0, 10);

  return LibraryTrafficSummarySchema.parse({
    days,
    pageViews: pageViewCount,
    sessions: sessions.size,
    estimatedUniqueBrowsers: browserProfiles.size,
    byDay: dates.map((date) => ({
      date,
      pageViews: pageViewsByDay.get(date) ?? 0,
      sessions: sessionsByDay.get(date)?.size ?? 0,
    })),
    topPages,
    topSources: groups(sources),
    devices: groups(devices),
    byCountry: groups(countries),
    engagement: {
      bookOpens: bookOpens.size,
      readerStarts: readerStarts.size,
      readingProgress: {
        at25: readingProgress.get(25)?.size ?? 0,
        at50: readingProgress.get(50)?.size ?? 0,
        at75: readingProgress.get(75)?.size ?? 0,
        at90: readingProgress.get(90)?.size ?? 0,
      },
      videoOpens: videoOpens.size,
      videoStarts: videoStarts.size,
      videoProgress: {
        at25: videoProgress.get(25)?.size ?? 0,
        at50: videoProgress.get(50)?.size ?? 0,
        at75: videoProgress.get(75)?.size ?? 0,
        at90: videoProgress.get(90)?.size ?? 0,
      },
      searches,
      searchesWithResults,
      searchesWithoutResults,
      topBooksOpened: rankContent(booksOpenedByTitle),
      topSermonsPlayed: rankContent(sermonsPlayedByTitle),
      topMusicPlayed: rankContent(musicPlayedByTitle),
      topShortsPlayed: rankContent(shortsPlayedByTitle),
    },
  });
}

export function getLibraryCountryCode(headers: Headers): string {
  if (!headers.get("cf-ray")) return "ZZ";
  const countryCode = headers.get("cf-ipcountry")?.trim().toUpperCase();
  return countryCode && /^[A-Z]{2}$/.test(countryCode) && countryCode !== "XX"
    ? countryCode
    : "ZZ";
}
