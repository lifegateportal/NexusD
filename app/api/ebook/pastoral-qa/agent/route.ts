import { NextRequest, NextResponse } from "next/server";
import {
  PastoralAgentChatRequestSchema,
  PastoralAgentChatResponseSchema,
} from "@/lib/schemas/pastoral-qa";
import {
  readPastoralProcessingSettings,
  savePastoralProcessingSettings,
  listPastoralQuestionRecords,
  readPastoralQuestionRecord,
} from "@/lib/pastoral-qa-store";
import {
  interpretPastoralProcessingRequest,
  loadPublishedSermon,
  sermonTextChunks,
} from "@/lib/pastoral-qa";
import { env } from "@/lib/env";
import { isSermonClip, LibraryVideoCatalogSchema } from "@/lib/schemas/library-video";

export const runtime = "nodejs";
export const maxDuration = 60;

function directorAuthIsConfigured(): boolean {
  return Boolean(process.env.AUTH_PASSWORD && process.env.AUTH_COOKIE_SECRET);
}

function termsIn(value: string): Set<string> {
  return new Set(value.toLocaleLowerCase().match(/[a-z0-9']+/g)?.filter((term) => term.length > 2) ?? []);
}

async function buildAssistantContext(message: string, videoId?: string): Promise<string> {
  const includeBoard = /\b(all|library|across|every|processed|group|groups|organize|organise|category|categories|collection|board)\b/i.test(message);
  let records: Awaited<ReturnType<typeof listPastoralQuestionRecords>> = [];
  if (includeBoard) {
    const base = env.R2_PUBLIC_URL?.replace(/\/$/, "");
    if (!base) throw new Error("The published library is not configured.");
    const catalogResponse = await fetch(`${base}/published/videos/index.json`, { cache: "no-store" });
    if (catalogResponse.status !== 404) {
      if (!catalogResponse.ok) throw new Error(`The published video catalog failed with HTTP ${catalogResponse.status}.`);
      const catalog = LibraryVideoCatalogSchema.parse(await catalogResponse.json() as unknown);
      const publishedIds = new Set(catalog.videos.filter(isSermonClip).map((video) => video.videoId));
      records = (await listPastoralQuestionRecords())
        .filter((record) => publishedIds.has(record.videoId));
    }
  }
  const selectedRecord = videoId
    ? records.find((record) => record.videoId === videoId)
      ?? (includeBoard ? null : await readPastoralQuestionRecord(videoId))
    : null;
  const selectedVideo = videoId ? await loadPublishedSermon(videoId) : null;
  const selectedTranscript = selectedVideo
    ? sermonTextChunks(selectedVideo).flatMap((chunk) => chunk.segments).map((segment) =>
      `[${segment.startSeconds.toFixed(1)}-${segment.endSeconds.toFixed(1)}] ${segment.text}`,
    ).join("\n")
    : "";
  const answeredQuestions = records.flatMap((record) => record.questions
    .filter((question) => question.answer?.trim())
    .map((question) => ({ record, question })));
  const categoryCounts = new Map<string, number>();
  for (const { question } of answeredQuestions) {
    categoryCounts.set(question.category, (categoryCounts.get(question.category) ?? 0) + 1);
  }
  const terms = termsIn(message);
  const relevantAnswers = answeredQuestions.map(({ record, question }) => ({
    videoTitle: record.videoTitle,
    category: question.category,
    question: question.question,
    answer: question.answer ?? "",
    score: [...terms].reduce((score, term) =>
      score + Number(`${record.videoTitle} ${question.category} ${question.question} ${question.synopsis ?? ""} ${question.answer ?? ""}`
        .toLocaleLowerCase().includes(term)), 0),
  })).sort((a, b) => b.score - a.score).filter((item) => item.score > 0).slice(0, 20);
  const boardExamples = relevantAnswers.length
    ? relevantAnswers
    : answeredQuestions.slice(0, 20).map(({ record, question }) => ({
      videoTitle: record.videoTitle,
      category: question.category,
      question: question.question,
      answer: (question.answer ?? "").slice(0, 1600),
      score: 0,
    }));

  return JSON.stringify({
    selectedVideo: selectedVideo && {
      title: selectedVideo.title,
      transcript: selectedTranscript,
      questionsAndAnswers: selectedRecord?.questions.map((question) => ({
        category: question.category,
        question: question.question,
        synopsis: question.synopsis ?? "",
        answer: question.answer ?? "Not answered yet.",
        sources: question.sources.map(({ kind, title, excerpt, href }) => ({ kind, title, excerpt, href })),
      })) ?? [],
    },
    processedLibrary: includeBoard ? {
      processedSermonCount: records.length,
      answeredQuestionCount: answeredQuestions.length,
      groupCounts: [...categoryCounts.entries()]
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
      relevantAnswers: boardExamples.map(({ videoTitle, category, question, answer }) => ({
        videoTitle,
        category,
        question,
        answer: answer.slice(0, 1600),
      })),
    } : null,
  });
}

export async function POST(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json(
      { error: "Configure Director authentication before using the pastoral processing assistant." },
      { status: 503 },
    );
  }

  let input: ReturnType<typeof PastoralAgentChatRequestSchema.parse>;
  try {
    input = PastoralAgentChatRequestSchema.parse(await request.json() as unknown);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid assistant message." },
      { status: 400 },
    );
  }

  try {
    const currentSettings = await readPastoralProcessingSettings();
    const interpretation = await interpretPastoralProcessingRequest({
      message: input.message,
      history: input.history,
      settings: currentSettings,
      context: await buildAssistantContext(input.message, input.videoId),
    });
    const settingsChanged = Boolean(
      interpretation.settings
      && JSON.stringify(interpretation.settings) !== JSON.stringify(currentSettings),
    );
    const settings = settingsChanged && interpretation.settings
      ? await savePastoralProcessingSettings(interpretation.settings)
      : currentSettings;
    const response = PastoralAgentChatResponseSchema.parse({
      reply: interpretation.reply,
      settings,
      settingsChanged,
    });
    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "The pastoral processing assistant failed." },
      { status: 502 },
    );
  }
}
