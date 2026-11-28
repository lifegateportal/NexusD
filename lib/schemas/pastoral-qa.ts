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

export const SermonPastoralRecordSchema = z.object({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  videoTitle: z.string().trim().min(1).max(200),
  videoUrl: z.string().url(),
  sermonStartSeconds: z.number().finite().min(0),
  sermonEndSeconds: z.number().finite().min(0),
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
  }).strict()).max(200),
}).strict();

export const PublishedPastoralAnswerCatalogSchema = LibraryFaqCatalogSchema;

export type SermonPastoralRecord = z.infer<typeof SermonPastoralRecordSchema>;
export type SermonPastoralQuestion = z.infer<typeof SermonPastoralQuestionSchema>;
export type PublishedPastoralAnswerCatalog = z.infer<typeof PublishedPastoralAnswerCatalogSchema>;
export type PastoralTopicProposal = z.infer<typeof PastoralTopicProposalSchema>;
