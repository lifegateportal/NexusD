import { z } from "zod";
import { LibraryFaqCatalogSchema, LibraryFaqSourceSchema } from "@/lib/schemas/library-faq";

export const SermonPastoralQuestionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  category: z.string().trim().min(1).max(80),
  question: z.string().trim().min(4).max(300),
  startSeconds: z.number().finite().min(0),
  endSeconds: z.number().finite().min(0),
  selected: z.boolean(),
  synopsis: z.string().trim().min(1).max(800).optional(),
  answer: z.string().trim().max(20000).optional(),
  sources: z.array(LibraryFaqSourceSchema).max(12),
}).strict();

export const PastoralProcessingSettingsSchema = z.object({
  questionsPerVideo: z.number().int().min(1).max(20).default(6),
  answerMaxWords: z.number().int().min(50).max(1200).default(300),
  sourceClipMaxSeconds: z.number().int().min(60).max(600).default(300),
  organizationInstructions: z.string().trim().max(1200).default(""),
}).strict();

export const PastoralAgentChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(2000),
}).strict();

export const PastoralAgentChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  history: z.array(PastoralAgentChatMessageSchema).max(12).default([]),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
}).strict();

export const PastoralAgentChatResponseSchema = z.object({
  reply: z.string().trim().min(1).max(2000),
  settings: PastoralProcessingSettingsSchema,
  settingsChanged: z.boolean(),
}).strict();

export const SermonPastoralRecordSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  videoTitle: z.string().trim().min(1).max(200),
  videoUrl: z.string().url(),
  sermonStartSeconds: z.number().finite().min(0),
  sermonEndSeconds: z.number().finite().min(0),
  published: z.boolean().default(true),
  updatedAt: z.string().datetime(),
  questions: z.array(SermonPastoralQuestionSchema).max(20),
}).strict().refine(
  (record) => record.sermonEndSeconds > record.sermonStartSeconds,
  { message: "Sermon end must be after its start.", path: ["sermonEndSeconds"] },
);

export const SermonPastoralDashboardSchema = z.object({
  sermons: z.array(z.object({
    videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
    title: z.string().min(1),
    youtubeUrl: z.string().url(),
    sermonStartSeconds: z.number().finite().min(0),
    sermonEndSeconds: z.number().finite().min(0),
    processed: z.boolean(),
    questionCount: z.number().int().min(0),
    answeredCount: z.number().int().min(0),
  }).strict()).max(500),
  record: SermonPastoralRecordSchema.nullable(),
  processingSettings: PastoralProcessingSettingsSchema.default({}),
}).strict();

export const PastoralLibraryResearchSourceSchema = z.object({
  ref: z.string().regex(/^S(?:[1-9]\d{0,2})$/).max(4),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string().trim().min(1).max(200),
  excerpt: z.string().trim().min(1).max(3000),
  href: z.string().max(2000).refine((value) => value.startsWith("/library/videos/")),
  startSeconds: z.number().finite().min(0),
  endSeconds: z.number().finite().min(0),
}).strict().refine(
  (source) => source.endSeconds > source.startSeconds,
  { message: "A research source must have a positive time range.", path: ["endSeconds"] },
);

export const PastoralLibraryResearchIdSchema = z.string().uuid();

export const PastoralLibraryResearchSectionSchema = z.object({
  heading: z.string().trim().min(1).max(100),
  subtitle: z.string().trim().min(1).max(240).optional(),
  answer: z.string().trim().min(1).max(8000),
}).strict();

export const PastoralLibraryResearchSummarySchema = z.object({
  id: PastoralLibraryResearchIdSchema,
  question: z.string().trim().min(4).max(300),
  summary: z.string().trim().min(1).max(1200),
  sourceCount: z.number().int().min(1).max(80),
  matchedVideoCount: z.number().int().min(1).max(500),
  searchedSermonCount: z.number().int().min(1).max(500),
  createdAt: z.string().datetime(),
  published: z.boolean().default(false),
}).strict().refine(
  (item) => item.matchedVideoCount <= item.sourceCount
    && item.sourceCount <= item.searchedSermonCount,
  { message: "Pastoral research counts are inconsistent." },
);

export const PastoralLibraryResearchRecordSchema = z.object({
  id: PastoralLibraryResearchIdSchema,
  question: z.string().trim().min(4).max(300),
  summary: z.string().trim().min(1).max(1200),
  sections: z.array(PastoralLibraryResearchSectionSchema).min(1).max(10),
  sources: z.array(PastoralLibraryResearchSourceSchema).min(1).max(80),
  matchedVideoCount: z.number().int().min(1).max(500),
  searchedSermonCount: z.number().int().min(1).max(500),
  createdAt: z.string().datetime(),
}).strict().refine(
  (record) => record.matchedVideoCount === new Set(record.sources.map((source) => source.videoId)).size
    && record.matchedVideoCount <= record.searchedSermonCount,
  { message: "Pastoral research sources or scan counts are inconsistent." },
);

export const PastoralLibraryResearchIndexSchema = z.object({
  items: z.array(PastoralLibraryResearchSummarySchema).max(200),
}).strict();

export const PastoralTopicUpdateSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  questionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  category: z.string().trim().min(1).max(80),
}).strict();

export const PastoralTopicProposalSchema = z.object({
  assignments: z.array(z.object({
    videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
    questionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
    question: z.string().trim().min(4).max(300),
    previousCategory: z.string().trim().min(1).max(80),
    category: z.string().trim().min(1).max(80),
  }).strict()).max(10000),
}).strict();

export const PublishedPastoralAnswerCatalogSchema = LibraryFaqCatalogSchema;

export type SermonPastoralRecord = z.infer<typeof SermonPastoralRecordSchema>;
export type SermonPastoralQuestion = z.infer<typeof SermonPastoralQuestionSchema>;
export type PublishedPastoralAnswerCatalog = z.infer<typeof PublishedPastoralAnswerCatalogSchema>;
export type PastoralTopicProposal = z.infer<typeof PastoralTopicProposalSchema>;
export type PastoralProcessingSettings = z.infer<typeof PastoralProcessingSettingsSchema>;
export type PastoralAgentChatMessage = z.infer<typeof PastoralAgentChatMessageSchema>;
export type PastoralLibraryResearchSource = z.infer<typeof PastoralLibraryResearchSourceSchema>;
export type PastoralLibraryResearchSummary = z.infer<typeof PastoralLibraryResearchSummarySchema>;
export type PastoralLibraryResearchRecord = z.infer<typeof PastoralLibraryResearchRecordSchema>;
