import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { env } from "@/lib/env";
import { libraryVideoHref } from "@/lib/library-video-url";
import {
  listPublishedPastoralResearchRecords,
  readPastoralProcessingSettings,
  readPastoralResearchRecord,
  savePastoralProcessingSettings,
  setPastoralResearchPublication,
} from "@/lib/pastoral-qa-store";
import {
  answerSermonQuestion,
  categorizePastoralQuestions,
  generateQuestionsForSermon,
  loadPublishedSermon,
} from "@/lib/pastoral-qa";
import { makeR2Client } from "@/lib/r2-storage";
import {
  LibraryFaqCatalogSchema,
  LibraryFaqSchema,
  LibraryFaqSourceSchema,
} from "@/lib/schemas/library-faq";
import {
  SermonPastoralDashboardSchema,
  SermonPastoralRecordSchema,
  SermonPastoralQuestionSchema,
  PastoralProcessingSettingsSchema,
  PastoralLibraryResearchIdSchema,
  PastoralTopicUpdateSchema,
  type PastoralLibraryResearchRecord,
  type SermonPastoralRecord,
} from "@/lib/schemas/pastoral-qa";
import { isSermonClip, LibraryVideoCatalogSchema } from "@/lib/schemas/library-video";

export const runtime = "nodejs";
export const maxDuration = 300;

const PRIVATE_PREFIX = "director/pastoral-qa/";
const PUBLIC_KEY = "published/pastoral-qa/index.json";
const LEGACY_MIGRATION_KEY = `${PRIVATE_PREFIX}faq-migration-v1.json`;
const LEGACY_PRIVATE_KEY = "director/faqs/index.json";
const LEGACY_PUBLIC_KEY = "published/faqs/index.json";
const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save-settings"),
    settings: PastoralProcessingSettingsSchema,
  }).strict(),
  z.object({
    action: z.literal("set-publication"),
    videoId: VideoIdSchema,
    published: z.boolean(),
  }).strict(),
  z.object({ action: z.literal("reset"), videoId: VideoIdSchema }).strict(),
  z.object({ action: z.literal("generate"), videoId: VideoIdSchema }).strict(),
  z.object({
    action: z.literal("answer"),
    videoId: VideoIdSchema,
    questionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
    includeBooks: z.boolean().default(false),
  }).strict(),
  z.object({
    action: z.literal("select"),
    videoId: VideoIdSchema,
    questionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
    selected: z.boolean(),
  }).strict(),
  z.object({
    action: z.literal("save-answer"),
    videoId: VideoIdSchema,
    questionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
    synopsis: z.string().trim().min(1).max(800),
    answer: z.string().trim().min(1).max(20000),
  }).strict(),
  z.object({
    action: z.literal("suggest-topics"),
    videoIds: z.array(VideoIdSchema).min(1).max(500)
      .refine((videoIds) => new Set(videoIds).size === videoIds.length, "Select each sermon only once."),
  }).strict(),
  z.object({
    action: z.literal("apply-topics"),
    assignments: z.array(PastoralTopicUpdateSchema).min(1).max(10000)
      .refine(
        (assignments) => new Set(assignments.map(({ videoId, questionId }) => `${videoId}:${questionId}`)).size === assignments.length,
        "A question can only have one topic assignment.",
      ),
  }).strict(),
  z.object({
    action: z.literal("publish"),
    researchReportIds: z.array(PastoralLibraryResearchIdSchema).max(200).optional()
      .refine((ids) => ids === undefined || new Set(ids).size === ids.length, "A research report can only be selected once."),
  }).strict(),
]);

function assertStorageConfigured(): void {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error("Configure Cloudflare R2 credentials and bucket in Nexus Director to manage pastoral answers.");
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
    if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) return null;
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

async function removeLegacyFaqCatalogs(): Promise<void> {
  if (await readJsonObject(LEGACY_MIGRATION_KEY)) return;
  await Promise.all([
    deleteObject(LEGACY_PRIVATE_KEY),
    deleteObject(LEGACY_PUBLIC_KEY),
  ]);
  await writeJsonObject(LEGACY_MIGRATION_KEY, { removedAt: new Date().toISOString() });
}

function recordKey(videoId: string): string {
  return `${PRIVATE_PREFIX}${videoId}.json`;
}

async function readRecord(videoId: string): Promise<SermonPastoralRecord | null> {
  const raw = await readJsonObject(recordKey(videoId));
  return raw ? SermonPastoralRecordSchema.parse(raw) : null;
}

async function listProcessedVideoIds(): Promise<string[]> {
  assertStorageConfigured();
  const client = makeR2Client();
  const videoIds = new Set<string>();
  let continuationToken: string | undefined;
  do {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: env.R2_BUCKET_NAME,
      Prefix: PRIVATE_PREFIX,
      ContinuationToken: continuationToken,
    }));
    for (const object of result.Contents ?? []) {
      const match = object.Key?.match(/^director\/pastoral-qa\/([A-Za-z0-9_-]{11})\.json$/);
      if (match) videoIds.add(match[1]);
    }
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);
  return [...videoIds];
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await mapper(items[current]);
    }
  }));
  return results;
}

function splitIntoBatches<T>(items: T[], batchSize: number): T[][] {
  const batches: T[][] = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    batches.push(items.slice(offset, offset + batchSize));
  }
  return batches;
}

async function buildDashboard(selectedVideoId?: string) {
  const base = env.R2_PUBLIC_URL?.replace(/\/$/, "");
  if (!base) throw new Error("The published library is not configured.");
  const response = await fetch(`${base}/published/videos/index.json`, { cache: "no-store" });
  if (response.status === 404) {
    return SermonPastoralDashboardSchema.parse({
      sermons: [],
      record: null,
      processingSettings: await readPastoralProcessingSettings(),
    });
  }
  if (!response.ok) throw new Error(`The published video catalog failed with HTTP ${response.status}.`);
  const catalog = LibraryVideoCatalogSchema.parse(await response.json() as unknown);
  const sermons = catalog.videos.flatMap((video) => {
    if (
      !isSermonClip(video)
      || video.sermonStartSeconds === undefined
      || video.sermonEndSeconds === undefined
    ) return [];
    return [{
      video,
      sermonStartSeconds: video.sermonStartSeconds,
      sermonEndSeconds: video.sermonEndSeconds,
    }];
  });
  const processedIds = new Set(await listProcessedVideoIds());
  const selectedRecord = selectedVideoId ? await readRecord(selectedVideoId) : null;
  const dashboard = SermonPastoralDashboardSchema.parse({
  sermons: sermons.map(({ video, sermonStartSeconds, sermonEndSeconds }) => {
    const record = selectedRecord?.videoId === video.videoId ? selectedRecord : null;
      return {
        videoId: video.videoId,
        title: video.title,
        youtubeUrl: video.youtubeUrl,
      sermonStartSeconds,
      sermonEndSeconds,
        processed: processedIds.has(video.videoId),
        questionCount: record?.questions.length ?? 0,
        answeredCount: record?.questions.filter((question) => question.answer).length ?? 0,
      };
    }),
    record: selectedRecord,
    processingSettings: await readPastoralProcessingSettings(),
  });
  return dashboard;
}

function questionId(videoId: string, question: string): string {
  const hash = createHash("sha256")
    .update(`${videoId}:${question.toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`)
    .digest("hex")
    .slice(0, 24);
  return `sermon-${hash}`;
}

function validateEditedCitations(text: string, allowed: Set<string>, label: string): void {
  const citations = [...text.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]);
  if (!citations.includes("S1") || citations.some((citation) => !allowed.has(citation))) {
    throw new Error(`The edited ${label} must cite the selected sermon and only its supplied sources.`);
  }
}

function mergePublishedAnswers(
  records: SermonPastoralRecord[],
  allowEmpty = false,
  researchRecords: PastoralLibraryResearchRecord[] = [],
) {
  const publishedAt = new Date().toISOString();
  const answers = records.flatMap((record) => record.questions
    .filter((question) => record.published && question.answer?.trim() && question.synopsis?.trim())
    .map((question) => ({ record, question })));
  if (!answers.length && !researchRecords.length && !allowEmpty) {
    throw new Error("Answer at least one question from a published sermon before publishing the reader document.");
  }

  const grouped = new Map<string, {
    id: string;
    category: string;
    question: string;
    synopsis: string[];
    answer: string[];
    sources: Array<z.infer<typeof LibraryFaqSourceSchema>>;
    publishedAt: string;
  }>();
  const separateAnswers: z.infer<typeof LibraryFaqSchema>[] = [];

  for (const { record, question } of answers) {
    const key = question.question.toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const group = grouped.get(key);
    if (!group) {
      grouped.set(key, {
        id: question.id,
        category: question.category,
        question: question.question,
        synopsis: [],
        answer: [],
        sources: [],
        publishedAt,
      });
    }
    const target = grouped.get(key)!;
    const sourceRefs = new Map<string, string>();
    let hasSourceOverflow = false;
    for (const source of question.sources) {
      if (source.kind === "video" && !source.videoId) {
        throw new Error(`The sermon source for "${question.question}" is missing its Library video ID.`);
      }
      const publishableSource = source.kind === "video" && source.videoId
        ? {
          ...source,
          excerpt: "",
          href: libraryVideoHref({
            videoId: source.videoId,
            startSeconds: source.startSeconds,
            endSeconds: source.endSeconds,
          }),
        }
        : source;
      const existing = target.sources.find((item) =>
        item.kind === publishableSource.kind && item.href === publishableSource.href,
      );
      if (existing) {
        sourceRefs.set(source.ref, existing.ref);
      } else if (target.sources.length < 12) {
        const nextSource = { ...publishableSource, ref: `S${target.sources.length + 1}` };
        target.sources.push(nextSource);
        sourceRefs.set(source.ref, nextSource.ref);
      } else {
        hasSourceOverflow = true;
      }
    }
    if (hasSourceOverflow) {
      separateAnswers.push(LibraryFaqSchema.parse({
        id: question.id,
        category: question.category,
        question: question.question,
        synopsis: question.synopsis,
        answer: question.answer,
        sources: question.sources.map((source) => source.kind === "video" && source.videoId
          ? {
            ...source,
            excerpt: "",
            href: libraryVideoHref({
              videoId: source.videoId,
              startSeconds: source.startSeconds,
              endSeconds: source.endSeconds,
            }),
          }
          : source),
        updatedAt: record.updatedAt,
        publishedAt,
      }));
      continue;
    }
    const remapCitations = (text: string) => text.replace(/\[(S\d+)\]/g, (citation) =>
      `[${sourceRefs.get(citation.slice(1, -1)) ?? citation.slice(1, -1)}]`,
    );
    target.synopsis.push(remapCitations(question.synopsis ?? ""));
    target.answer.push(remapCitations(question.answer ?? ""));
  }

  const merged = [...grouped.values()].map((item) => LibraryFaqSchema.parse({
    id: item.id,
    category: item.category,
    question: item.question,
    synopsis: item.synopsis.join("\n\n"),
    answer: item.answer.join("\n\n"),
    sources: item.sources,
    updatedAt: publishedAt,
    publishedAt,
  }));
  const researchAnswers = researchRecords.map((record) => {
    const citedRefs = new Set(
      [...`${record.summary} ${record.sections.map((section) => section.answer).join(" ")}`
        .matchAll(/\[(S\d+)\]/g)]
        .map((match) => match[1]),
    );
    const citedSources = record.sources.filter((source) => citedRefs.has(source.ref));
    if (!citedSources.length) {
      throw new Error(`The saved research answer "${record.question}" has no cited video sources to publish.`);
    }
    return LibraryFaqSchema.parse({
      id: `pastoral-research-${record.id.replace(/-/g, "")}`,
      answerType: "research",
      category: "Pastoral Research",
      question: record.question,
      synopsis: record.summary,
      answer: record.sections.map((section) => [
        `### ${section.heading}`,
        ...(section.subtitle ? [`*${section.subtitle}*`] : []),
        section.answer,
      ].join("\n\n")).join("\n\n"),
      sources: citedSources.map((source) => ({
        ref: source.ref,
        kind: "video",
        title: source.title,
        excerpt: source.excerpt,
        href: source.href,
        videoId: source.videoId,
        startSeconds: source.startSeconds,
        endSeconds: source.endSeconds,
      })),
      updatedAt: publishedAt,
      publishedAt,
    });
  });
  return LibraryFaqCatalogSchema.parse({
    updatedAt: publishedAt,
    faqs: [...researchAnswers, ...merged, ...separateAnswers],
  });
}

async function buildPublishedPastoralCatalog(
  excludedVideoId?: string,
  researchReportIds?: string[],
  allowEmpty = Boolean(excludedVideoId),
) {
  const base = env.R2_PUBLIC_URL?.replace(/\/$/, "");
  if (!base) throw new Error("The published library is not configured.");
  const publishedResponse = await fetch(`${base}/published/videos/index.json`, { cache: "no-store" });
  if (!publishedResponse.ok) {
    throw new Error(`The published video catalog failed with HTTP ${publishedResponse.status}.`);
  }
  const publishedCatalog = LibraryVideoCatalogSchema.parse(await publishedResponse.json() as unknown);
  const currentPublishedIds = new Set(publishedCatalog.videos
    .filter((video) => isSermonClip(video))
    .map((video) => video.videoId));
  const videoIds = (await listProcessedVideoIds()).filter((videoId) =>
    videoId !== excludedVideoId && currentPublishedIds.has(videoId),
  );
  const records = (await mapWithConcurrency(videoIds, 6, async (videoId) => readRecord(videoId)))
    .filter((record): record is SermonPastoralRecord => record !== null);
  const researchRecords = researchReportIds === undefined
    ? await listPublishedPastoralResearchRecords()
    : await Promise.all(researchReportIds.map(async (id) => {
      const record = await readPastoralResearchRecord(id);
      if (!record) throw new Error(`Selected pastoral research report ${id} is no longer saved.`);
      return record;
    }));
  return mergePublishedAnswers(records, allowEmpty, researchRecords);
}

export async function GET(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json({ error: "Configure Director authentication before processing sermons." }, { status: 503 });
  }
  try {
    await removeLegacyFaqCatalogs();
    const parsedVideoId = request.nextUrl.searchParams.get("videoId");
    if (parsedVideoId && !VideoIdSchema.safeParse(parsedVideoId).success) {
      return NextResponse.json({ error: "Invalid YouTube video ID." }, { status: 400 });
    }
    return NextResponse.json(await buildDashboard(parsedVideoId ?? undefined), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load sermon processing status." },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json({ error: "Configure Director authentication before processing sermons." }, { status: 503 });
  }
  let action: z.infer<typeof ActionSchema>;
  try {
    action = ActionSchema.parse(await request.json() as unknown);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid sermon processing request." },
      { status: 400 },
    );
  }

  try {
    await removeLegacyFaqCatalogs();
    if (action.action === "save-settings") {
      return NextResponse.json({
        settings: await savePastoralProcessingSettings(action.settings),
      }, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    if (action.action === "set-publication") {
      const record = await readRecord(action.videoId);
      if (!record) {
        return NextResponse.json({ error: "Process this sermon before changing its answer publication status." }, { status: 404 });
      }
      const updatedRecord = SermonPastoralRecordSchema.parse({
        ...record,
        published: action.published,
        updatedAt: new Date().toISOString(),
      });
      await writeJsonObject(recordKey(action.videoId), updatedRecord);
      const catalog = await buildPublishedPastoralCatalog(undefined, undefined, true);
      await writeJsonObject(PUBLIC_KEY, catalog, true);
      revalidatePath("/api/library/faqs");
      revalidatePath("/library/faqs");
      return NextResponse.json({
        published: updatedRecord.published,
        publishedCount: catalog.faqs.length,
        updatedAt: catalog.updatedAt,
      });
    }

    if (action.action === "reset") {
      const record = await readRecord(action.videoId);
      if (!record) {
        return NextResponse.json({ error: "This sermon has no generated questions to reset." }, { status: 404 });
      }
      const catalog = await buildPublishedPastoralCatalog(action.videoId);
      await writeJsonObject(PUBLIC_KEY, catalog, true);
      revalidatePath("/api/library/faqs");
      revalidatePath("/library/faqs");
      await deleteObject(recordKey(action.videoId));
      return NextResponse.json({
        deletedQuestionCount: record.questions.length,
        publishedAnswerCount: catalog.faqs.length,
        updatedAt: catalog.updatedAt,
      });
    }

    if (action.action === "generate") {
      const video = await loadPublishedSermon(action.videoId);
      const existing = await readRecord(action.videoId);
      const settings = await readPastoralProcessingSettings();
      const generated = await generateQuestionsForSermon(video, settings);
      const questions = [...(existing?.questions ?? [])];
      const existingById = new Map(questions.map((question, index) => [question.id, index]));
      for (const item of generated) {
        const id = questionId(action.videoId, item.question);
        const existingIndex = existingById.get(id);
        const prior = existingIndex === undefined ? undefined : questions[existingIndex];
        const next = SermonPastoralQuestionSchema.parse({
          id,
          category: item.category,
          question: item.question,
          startSeconds: item.startSeconds,
          endSeconds: item.endSeconds,
          selected: prior?.selected ?? false,
          ...(prior?.synopsis ? { synopsis: prior.synopsis } : {}),
          ...(prior?.answer ? { answer: prior.answer } : {}),
          sources: prior?.sources.map((source) => {
            if (source.kind !== "video" || (source.videoId && source.videoId !== video.videoId)) return source;
            const excerpt = video.segments
              .filter((segment) => segment.endSeconds > item.startSeconds && segment.startSeconds < item.endSeconds)
              .map((segment) => segment.text)
              .join(" ")
              .slice(0, 1200);
            return {
              ...source,
              videoId: video.videoId,
              excerpt,
              href: libraryVideoHref({
                videoId: video.videoId,
                startSeconds: item.startSeconds,
                endSeconds: item.endSeconds,
              }),
              startSeconds: item.startSeconds,
              endSeconds: item.endSeconds,
            };
          }) ?? [],
        });
        if (existingIndex !== undefined) questions[existingIndex] = next;
        else if (questions.length < 20) {
          existingById.set(id, questions.length);
          questions.push(next);
        }
      }
      const now = new Date().toISOString();
      const record = SermonPastoralRecordSchema.parse({
        videoId: video.videoId,
        videoTitle: video.title,
        videoUrl: video.youtubeUrl,
        sermonStartSeconds: video.sermonStartSeconds,
        sermonEndSeconds: video.sermonEndSeconds,
        published: existing?.published ?? true,
        updatedAt: now,
        questions,
      });
      await writeJsonObject(recordKey(video.videoId), record);
      return NextResponse.json(record);
    }

    if (action.action === "select" || action.action === "save-answer") {
      const record = await readRecord(action.videoId);
      if (!record) return NextResponse.json({ error: "Generate questions for this sermon first." }, { status: 404 });
      const question = record.questions.find((item) => item.id === action.questionId);
      if (!question) return NextResponse.json({ error: "The selected question is not part of this sermon." }, { status: 404 });
      if (action.action === "save-answer") {
        const allowed = new Set(question.sources.map((source) => source.ref));
        validateEditedCitations(action.synopsis, allowed, "synopsis");
        validateEditedCitations(action.answer, allowed, "answer");
      }
      const now = new Date().toISOString();
      const updated = SermonPastoralRecordSchema.parse({
        ...record,
        updatedAt: now,
        questions: record.questions.map((item) => {
          if (item.id !== question.id) return item;
          if (action.action === "select") return { ...item, selected: action.selected };
          return { ...item, synopsis: action.synopsis, answer: action.answer };
        }),
      });
      await writeJsonObject(recordKey(action.videoId), updated);
      return NextResponse.json(updated);
    }

    if (action.action === "answer") {
      const record = await readRecord(action.videoId);
      if (!record) return NextResponse.json({ error: "Generate questions for this sermon first." }, { status: 404 });
      const question = record.questions.find((item) => item.id === action.questionId);
      if (!question) return NextResponse.json({ error: "The selected question is not part of this sermon." }, { status: 404 });
      const video = await loadPublishedSermon(action.videoId);
      const answer = await answerSermonQuestion({
        video,
        question: question.question,
        startSeconds: question.startSeconds,
        endSeconds: question.endSeconds,
        includeBooks: action.includeBooks,
        settings: await readPastoralProcessingSettings(),
      });
      const now = new Date().toISOString();
      const updated = SermonPastoralRecordSchema.parse({
        ...record,
        updatedAt: now,
        questions: record.questions.map((item) => item.id === question.id
          ? {
            ...item,
            selected: true,
            synopsis: answer.synopsis,
            answer: answer.answer,
            sources: answer.sources,
          }
          : item),
      });
      await writeJsonObject(recordKey(action.videoId), updated);
      return NextResponse.json(updated);
    }

    if (action.action === "suggest-topics") {
      const records = (await mapWithConcurrency(action.videoIds, 4, async (videoId) => readRecord(videoId)))
        .filter((record): record is SermonPastoralRecord => record !== null);
      if (records.length !== action.videoIds.length) {
        throw new Error("One or more selected sermons have not been processed.");
      }
      const questions = records.flatMap((record) => record.questions
        .filter((question) => question.answer?.trim() && question.synopsis?.trim())
        .map((question) => ({
          ...question,
          videoId: record.videoId,
        })));
      if (!questions.length) {
        throw new Error("The selected sermons do not contain any answered questions to organize.");
      }
      if (questions.length > 10000) {
        throw new Error("The selected sermons contain more than 10,000 answered questions.");
      }
      const questionIds = new Set(questions.map((question) => question.id));
      if (questionIds.size !== questions.length) {
        throw new Error("The selected sermons contain duplicate pastoral question IDs.");
      }
      const categoryCounts = new Map<string, number>();
      for (const question of questions) {
        categoryCounts.set(question.category, (categoryCounts.get(question.category) ?? 0) + 1);
      }
      const existingCategories = [...categoryCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 75)
        .map(([category]) => category);
      const settings = await readPastoralProcessingSettings();
      const suggestions = (await mapWithConcurrency(
        splitIntoBatches(questions, 200),
        2,
        (batch) => categorizePastoralQuestions(batch, settings, existingCategories),
      )).flat();
      const categories = new Map(suggestions.map((suggestion) => [suggestion.questionId, suggestion.category]));
      return NextResponse.json({
        assignments: records.flatMap((record) => record.questions
          .filter((question) => question.answer?.trim() && question.synopsis?.trim())
          .map((question) => {
            const category = categories.get(question.id);
            if (!category) throw new Error(`The agent did not provide a topic for "${question.question}".`);
            return {
              videoId: record.videoId,
              questionId: question.id,
              question: question.question,
              previousCategory: question.category,
              category,
            };
          })),
      });
    }

    if (action.action === "apply-topics") {
      const assignmentGroups = new Map<string, Map<string, string>>();
      for (const assignment of action.assignments) {
        const questions = assignmentGroups.get(assignment.videoId) ?? new Map<string, string>();
        questions.set(assignment.questionId, assignment.category);
        assignmentGroups.set(assignment.videoId, questions);
      }
      const videoIds = [...assignmentGroups.keys()];
      const records = await mapWithConcurrency(videoIds, 4, async (videoId) => {
        const record = await readRecord(videoId);
        if (!record) throw new Error(`Sermon ${videoId} has not been processed.`);
        const updates = assignmentGroups.get(videoId)!;
        const knownQuestionIds = new Set(record.questions.map((question) => question.id));
        if ([...updates.keys()].some((questionId) => !knownQuestionIds.has(questionId))) {
          throw new Error(`A topic assignment refers to a question that no longer exists in sermon ${videoId}.`);
        }
        return SermonPastoralRecordSchema.parse({
          ...record,
          updatedAt: new Date().toISOString(),
          questions: record.questions.map((question) => {
            const category = updates.get(question.id);
            return category ? { ...question, category } : question;
          }),
        });
      });
      let savedCount = 0;
      try {
        for (const record of records) {
          await writeJsonObject(recordKey(record.videoId), record);
          savedCount += 1;
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : "unknown storage error";
        throw new Error(`Topic updates were saved for ${savedCount} of ${records.length} sermons before an error: ${detail}`);
      }
      return NextResponse.json({
        updatedVideoCount: records.length,
        updatedQuestionCount: action.assignments.length,
      });
    }

    const catalog = await buildPublishedPastoralCatalog(undefined, action.researchReportIds);
    await writeJsonObject(PUBLIC_KEY, catalog, true);
    revalidatePath("/api/library/faqs");
    revalidatePath("/library/faqs");
    if (action.researchReportIds !== undefined) {
      await setPastoralResearchPublication(action.researchReportIds);
    }
    const publishedResearchCount = action.researchReportIds?.length
      ?? (await listPublishedPastoralResearchRecords()).length;
    return NextResponse.json({
      publishedCount: catalog.faqs.length,
      publishedResearchCount,
      updatedAt: catalog.updatedAt,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Sermon processing failed." },
      { status: 502 },
    );
  }
}
