"use client";

import { z } from "zod";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BOOK_TEMPLATE_IDS, ChapterDraftSchema, EbookManifestSchema } from "@/lib/schemas/ebook";
import type { EbookManifest } from "@/lib/schemas/ebook";
import type { ChapterDraft } from "@/lib/schemas/ebook";
import type { EbookPipelineSnapshot } from "@/app/components/EbookPipeline";
import {
  createNexusLMChat,
  deleteNexusLMChat,
  getNexusLMChat,
  listNexusLMChats,
  renameNexusLMChat,
  saveNexusLMChat,
  type NexusLMChatAttachment,
  type NexusLMManuscript,
  type NexusLMManuscriptChapter,
  type NexusLMChatSummary,
} from "@/lib/nexuslm-chat-store";
import { NEXUSLM_WRITING_STYLES, type NexusLMWritingStyle } from "@/lib/nexuslm-writing-styles";
import { NEXUSLM_AGENTS, type NexusLMAgent } from "@/lib/nexuslm-agents";
import { isNexusLMLongFormRequest, NEXUSLM_RESPONSE_LENGTHS, sanitizeNexusLMText, type NexusLMResponseLength } from "@/lib/nexuslm-response";
import { safeNexusLMFilename, type NexusLMArtifactFormat } from "@/lib/nexuslm-artifacts";
import {
  explicitTranscriptSlotNumber,
  formatOutlineContinuation,
  getNextOutlineContinuation,
  includeWorkspaceFrontMatterItems,
  includeRequiredBackMatterItems,
  isOutlineContinuationAffirmative,
  isOutlineContinuationDecline,
  NexusLMBookOutlineSchema,
  parseOutlineChapterRequest,
  transcriptForExplicitSlot,
  type NexusLMBookOutline,
  type NexusLMOutlineContinuation,
} from "@/lib/nexuslm-book-outline";
import {
  buildManifestChangeEntries,
  clearEbookUndoSnapshot,
  loadEbookUndoSnapshot,
  saveEbookUndoSnapshot,
} from "@/lib/ebook-change-control";
import type { EbookChangeEntry, EbookUndoSnapshot } from "@/lib/ebook-change-control";
import {
  applyNexusLMBackMatter,
  applyNexusLMFrontMatter,
  NexusLMBackMatterFieldsSchema,
  NexusLMFrontMatterFieldsSchema,
  type NexusLMBackMatterFields,
  type NexusLMFrontMatterFields,
} from "@/lib/nexuslm-matter-mapping";

type NexusLMPanelProps = {
  conversationKey: string;
  manifest: EbookManifest | null;
  coverHtml?: string | null;
  pipelineSnapshot: EbookPipelineSnapshot | null;
  transcripts: Array<{ label: string; text: string }>;
  onManifestChange: (manifest: EbookManifest, summary: string) => void;
  onCoverGenerated: (coverImageUrl: string, coverHtml: string) => Promise<void>;
  onOpenManuscript: () => void;
};

type Mode = "ask" | "socratic" | "plan" | "outline" | "draft" | "edit";
type ContextMode = "auto" | "general" | "book";
type Persona = "editorial-coach" | "skeptical-reviewer" | "socratic-teacher" | "voice-guardian";
type Message = {
  role: "user" | "assistant" | "system";
  content: string;
  format?: "plain" | "markdown";
  attachments?: Array<{ id: string; name: string }>;
  coverImageUrl?: string;
};
type Source = { id: string; label: string; excerpt: string };
type ChatAttachment = NexusLMChatAttachment;
type PreviewDocument = Pick<ChatAttachment, "name" | "content" | "kind" | "previewDataUrl">;
type ArtifactDownloadFormat = NexusLMArtifactFormat;
type GeneralRequest = {
  instruction: string;
  mode: "ask" | "socratic" | "plan";
  attachments: ChatAttachment[];
  processEntireDocument: boolean;
  responseLength: NexusLMResponseLength;
};
type ManuscriptChapter = NexusLMManuscriptChapter;
type PendingMatter =
  | { kind: "frontMatter"; content: string; fields: NexusLMFrontMatterFields; transcriptLabel: string | null }
  | { kind: "backMatter"; content: string; fields: NexusLMBackMatterFields; transcriptLabel: string | null };
type LibraryPatch = {
  slug: string;
  title?: string;
  subtitle?: string;
  authorName?: string;
  synopsis?: string;
  coverAccent?: string;
};
type PendingEdit = {
  instruction: string;
  summary: string;
  confidence?: "high" | "medium" | "low";
  scope: "chapter" | "focused";
  transcriptLabel?: string;
  baseManifest: EbookManifest;
  proposedManifest: EbookManifest;
  changes: EbookChangeEntry[];
  selectedPaths: string[];
  manifestVersion: string;
  libraryPatch?: LibraryPatch;
  auditFindingKey?: string;
};
type AuditConceptDuplicate = {
  type: string;
  title: string;
  description: string;
  severity: "minor" | "major";
  locations: Array<{ location: string; excerpt: string }>;
  recommendation: string;
};
type AuditSimilarPair = {
  locationA: string;
  locationB: string;
  similarity: number;
  excerptA: string;
  excerptB: string;
};
type AuditRepetition = {
  phrase: string;
  count: number;
  reason: string | null;
  alternatives: string[];
  occurrences: Array<{ location: string; context: string }>;
};
type AuditOverusedWord = { word: string; count: number; frequency: string; alternatives: string[] };
type AuditStyleViolation = { location: string; ruleType: string; match: string; context: string; suggestion: string };
type AuditScriptureIssue = { location: string; issueType: string; reference: string; excerpt: string; recommendation: string };
type AuditContradiction = {
  type: string;
  description: string;
  locationA: string;
  excerptA: string;
  locationB: string;
  excerptB: string;
  severity: "minor" | "major";
  recommendation: string;
};
type BookAuditReport = {
  conceptDuplicates: AuditConceptDuplicate[];
  similarPairs: AuditSimilarPair[];
  repetitions: AuditRepetition[];
  overusedWords: AuditOverusedWord[];
  styleViolations: AuditStyleViolation[];
  scriptureIssues: AuditScriptureIssue[];
  contradictions: AuditContradiction[];
  readabilityMetrics: { overallFleschGrade: number; overallAvgSentenceLength: number };
  auditWarnings: string[];
  totalConceptDuplicates: number;
  totalSimilarPairs: number;
  totalRepetitionPhrases: number;
  totalOverusedWords: number;
  totalStyleViolations: number;
  totalScriptureIssues: number;
  totalContradictions: number;
};

type AuditRepairStatus = "preparing" | "proposed" | "applied" | "no-change" | "error";

function cleanAssistantLine(line: string): string {
  return sanitizeNexusLMText(line);
}

function readableError(error: unknown): string {
  const message = error instanceof Error ? error.message : "NexusLM could not complete the request.";
  try {
    const issues = JSON.parse(message) as Array<{ path?: string[]; message?: string }>;
    if (Array.isArray(issues) && issues.length > 0) {
      return issues.map((issue) => `${issue.path?.join(".") || "request"}: ${issue.message || "invalid value"}`).join("; ");
    }
  } catch {
    // Use the original message when it is not a serialized validation error.
  }
  return message;
}

const PERSONAS: Record<Persona, { label: string; description: string }> = {
  "editorial-coach": { label: "Editorial Coach", description: "Shape the strongest version of the book." },
  "skeptical-reviewer": { label: "Skeptical Reviewer", description: "Challenge claims, evidence, and structure." },
  "socratic-teacher": { label: "Socratic Teacher", description: "Ask questions that deepen the author's thinking." },
  "voice-guardian": { label: "Voice Guardian", description: "Protect the established voice and style." },
};

const MODES: Record<Mode, { label: string; prompt: string }> = {
  ask: { label: "Ask", prompt: "Answer using the loaded manuscript. State uncertainty clearly." },
  socratic: { label: "Socratic Vetting", prompt: "Do not rush to rewrite. Surface assumptions, gaps, contradictions, and probing questions." },
  plan: { label: "Plan Whole Book", prompt: "Design the whole book before drafting. Use every transcript slot to build a source-grounded architecture, chapter progression, and writing plan." },
  outline: { label: "Draft Book Outline", prompt: "Create a concise, source-grounded book outline with chapters, sections, and front/back matter scheduled after all chapters." },
  draft: { label: "Draft Chapter", prompt: "Write a complete chapter from the manuscript and transcript sources, then show the full draft for review." },
  edit: { label: "Edit / Enrich", prompt: "Propose precise manuscript improvements and apply only the requested changes." },
};

function isBookCreationRequest(instruction: string): boolean {
  return /\b(?:write|draft|compose|create|make|build|develop|produce)\s+(?:(?:me|for me)\s+)?(?:(?:a|the|my|this|whole|entire|complete|full)\s+){0,2}(?:book|manuscript)\b(?!\s+(?:report|review|summary)\b)/i.test(instruction)
    || /\b(?:turn|transform|adapt)\b[\s\S]{0,100}\binto\s+(?:a\s+)?(?:complete\s+)?book\b/i.test(instruction);
}

function isChapterRewriteRequest(instruction: string): boolean {
  const identifiesChapter = /\bchapter(?:\s+\d+)?\b/i.test(instruction);
  if (!identifiesChapter && /\boutline\b/i.test(instruction)) return false;
  const rewriteVerb = /\b(?:rewrite|redraft|redo|revise|regenerate|expand|lengthen|shorten|tighten|improve)\b/i.test(instruction);
  const identifiesDraft = /\b(?:chapter(?:\s+\d+)?|draft|it|this|that)\b/i.test(instruction);
  return (rewriteVerb && identifiesDraft && !/\boutline\b/i.test(instruction))
    || /\b(?:too short|too brief|needs? more detail|make it longer|make it shorter)\b/i.test(instruction);
}

function inferMode(instruction: string, selectedMode: Mode): Mode {
  const text = instruction.toLowerCase();
  if (/\b(outline|table of contents)\b/.test(text)) return "outline";
  if (isBookCreationRequest(instruction)) return "outline";
  if (/\b(plan|outline|architect|roadmap|structure|whole book|entire book|book arc)\b/.test(text)) return "plan";
  if (/\b(write|draft|compose|create)\b.*\bchapter\b|\bchapter\b.*\b(write|draft|compose|create)\b/.test(text)) return "draft";
  if (/\b(vet|challenge|question|assumption|contradiction|weak|gap|skeptic|critique)\b/.test(text)) return "socratic";
  if (/\b(edit|rewrite|revise|enrich|expand|shorten|tighten|change|improve|fix)\b/.test(text)) return "edit";
  return selectedMode === "ask" ? "ask" : selectedMode;
}

function isBookCoverRequest(instruction: string): boolean {
  return /\b(?:create|generate|design|make|produce|draw|render|edit|revise|redesign|refine|restyle|update|change|adjust|improve|modify|fix|polish|tweak)\b.{0,120}\b(?:book\s+)?cover\b|\b(?:book\s+)?cover\b.{0,120}\b(?:create|generate|design|make|produce|draw|render|edit|revise|redesign|refine|restyle|update|change|adjust|improve|modify|fix|polish|tweak)\b/i.test(instruction);
}

function isBookCoverEditRequest(instruction: string): boolean {
  const editAction = /\b(?:edit|revise|redesign|refine|restyle|update|change|adjust|improve|modify|fix|polish|tweak)\b/i;
  return editAction.test(instruction) && /\b(?:book\s+)?cover\b/i.test(instruction);
}

function isHtmlDocumentRequest(instruction: string): boolean {
  if (isBookCoverRequest(instruction)) return true;
  return /\b(?:html|webpage|web\s+page|website|landing\s+page)\b/i.test(instruction)
    && /\b(?:create|generate|design|make|produce|write|build|edit|revise|modify|refine|return|print|code)\b/i.test(instruction);
}

function isSaveBookCoverRequest(instruction: string, hasGeneratedCoverHtml: boolean): boolean {
  const action = /\b(?:save|store|use|set|apply|choose|select|keep|replace|put|take|pick|go\s+with|stick\s+with)\b/i;
  const refersToCover = /\b(?:book\s+)?cover\b/i.test(instruction);
  const refersToVersion = /\b(?:this|that|it|one|above|previous|last|first|second|third|fourth|fifth|edited|updated|revised|new|latest|selected|html)\b/i.test(instruction);
  const explicitSave = /\b(?:save|store)\b/i.test(instruction);
  return action.test(instruction) && (
    explicitSave && refersToCover
    || refersToCover && (hasGeneratedCoverHtml || refersToVersion)
    || hasGeneratedCoverHtml && refersToVersion
  );
}

function isAuditIntent(text: string): boolean {
  return /\b(audit|full[\s-]?audit|review\s+the\s+book|analyse|analyze|repetit|duplicat|overused\s+words?|similar\s+sections?|quality\s+check|book\s+report|flag\s+issues|check\s+(?:the\s+)?book|find\s+(issues|problems|errors|duplicates?)|sounds?\s+redundant|too\s+repetitive|check\s+for\s+(duplicates?|repetition|issues|problems))\b/i.test(text);
}

function formatAuditReport(report: BookAuditReport): string {
  const total = report.totalConceptDuplicates
    + report.totalSimilarPairs
    + report.totalRepetitionPhrases
    + report.totalOverusedWords
    + report.totalStyleViolations
    + report.totalScriptureIssues
    + report.totalContradictions;
  const lines = [
    "BOOK AUDIT COMPLETE",
    total === 0 ? "No significant issues found." : `${total} significant issue${total === 1 ? "" : "s"} flagged.`,
  ];
  if (report.conceptDuplicates.length > 0) {
    lines.push("", `CONCEPT DUPLICATES (${report.conceptDuplicates.length})`);
    for (const duplicate of report.conceptDuplicates.slice(0, 8)) {
      lines.push(`• ${duplicate.title} [${duplicate.severity}]`);
      lines.push(`  ${duplicate.locations.map((location) => location.location).join(" · ")}`);
    }
  }
  if (report.similarPairs.length > 0) {
    lines.push("", `SIMILAR SECTIONS (${report.similarPairs.length})`);
    for (const pair of report.similarPairs.slice(0, 8)) {
      lines.push(`• ${pair.locationA} ↔ ${pair.locationB} (${Math.round(pair.similarity * 100)}%)`);
    }
  }
  if (report.repetitions.length > 0) {
    lines.push("", `REPEATED PHRASES (${report.repetitions.length})`);
    for (const repetition of report.repetitions.slice(0, 8)) {
      lines.push(`• "${repetition.phrase}" ×${repetition.count}`);
    }
  }
  if (report.overusedWords.length > 0) {
    lines.push("", `OVERUSED WORDS (${report.overusedWords.length})`);
    for (const word of report.overusedWords.slice(0, 8)) {
      lines.push(`• "${word.word}" ×${word.count} (${word.frequency})`);
    }
  }
  if (report.styleViolations.length > 0) lines.push("", `STYLE ISSUES (${report.styleViolations.length})`);
  if (report.scriptureIssues.length > 0) lines.push("", `SCRIPTURE ISSUES (${report.scriptureIssues.length})`);
  if (report.contradictions.length > 0) {
    lines.push("", `CONTRADICTIONS (${report.contradictions.length})`);
    for (const issue of report.contradictions.slice(0, 8)) {
      lines.push(`• ${issue.description}`);
      lines.push(`  ${issue.locationA} ↔ ${issue.locationB}`);
      lines.push(`  Recommended fix: ${issue.recommendation}`);
    }
  }
  lines.push("", `Readability: grade ${report.readabilityMetrics.overallFleschGrade}, average sentence ${report.readabilityMetrics.overallAvgSentenceLength} words.`);
  for (const warning of report.auditWarnings) lines.push("", `PARTIAL AUDIT: ${warning}`);
  return lines.join("\n");
}

function isChapterWideEdit(instruction: string): boolean {
  return /\b(?:rewrite|edit|revise|fix|improve|correct|clean|polish|enrich|apply)\b[\s\S]{0,100}\bchapter\s+\d+\b|\bchapter\s+\d+\b[\s\S]{0,100}\b(?:rewrite|edit|revise|fix|improve|correct|clean|polish|enrich|apply)\b/i.test(instruction)
    && !/\bsection\s+\d+[.\s-]+\d+\b/i.test(instruction);
}

function compactHistory(history: Message[]): Array<{ role: "user" | "assistant"; content: string }> {
  return history
    .filter((message): message is Message & { role: "user" | "assistant" } => message.role !== "system")
    .slice(-14)
    .map((message) => ({
      role: message.role,
      content: message.content.length > 6000
        ? `${message.content.slice(0, 5600)}\n\n[Earlier response truncated from conversation history.]\n\n${message.content.slice(-300)}`
        : message.content,
    }));
}

function compactUserInstructions(history: Message[]): string[] {
  return history
    .filter((message) => message.role === "user" && message.content.trim())
    .map((message) => message.content.trim());
}

function initialMessage(manifest: EbookManifest | null): Message {
  return manifest
    ? { role: "system", content: `NexusLM is connected to “${manifest.bookTitle}”. Ask about the manuscript, challenge its thinking, or request a focused edit.` }
    : { role: "system", content: "NexusLM is ready for general conversation. Ask anything, attach a text, HTML, or PDF document, or connect a book when you want source-grounded manuscript help." };
}

function createEmptyManuscript(manifest: EbookManifest | null, pipelineSnapshot: EbookPipelineSnapshot | null): NexusLMManuscript {
  return {
    title: manifest?.bookTitle ?? pipelineSnapshot?.bookTitle ?? "Untitled manuscript",
    subtitle: manifest?.subtitle ?? "",
    authorName: manifest?.authorName ?? "NexusLM",
    template: "popular-nonfiction",
    chapters: [],
  };
}

function createEmptyManifest(conversationKey: string, pipelineSnapshot: EbookPipelineSnapshot | null): EbookManifest {
  return {
    jobId: conversationKey,
    bookTitle: pipelineSnapshot?.bookTitle ?? "Untitled book",
    subtitle: "",
    authorName: "the Author",
    frontMatter: {
      preface: "",
      introduction: "",
      conclusion: "",
      aboutAuthor: null,
      resourcesList: [],
      scriptureIndex: [],
    },
    chapters: [],
    totalWordCount: 0,
    allQuotes: [],
    generatedAt: new Date().toISOString(),
    selectedTemplate: "devotional",
    printSpec: {
      trimSize: "6x9",
      runningHeaders: true,
      bleed: false,
      cropMarks: false,
      editableProof: false,
      folioStyle: "center",
      frontMatterNumbering: "arabic",
      sectionOrnament: "rule",
      bodyTextAlign: "template",
      bodyFontFamily: "template",
      fontSizeScale: 1,
    },
  };
}

type ImportedHeading = {
  kind: "chapter" | "section";
  title: string;
};

function cleanImportedHeading(value: string): string {
  return value
    .replace(/^#{1,3}\s*/, "")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .replace(/^__(.+)__$/, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function importedHeadingFromLine(line: string, lineIndex: number): ImportedHeading | null {
  const trimmed = line.trim();
  if (!trimmed || /^```/.test(trimmed) || /^[-*_]{3,}$/.test(trimmed)) return null;

  const markdownHeading = trimmed.match(/^(#{1,3})\s+(.+)$/);
  const isStandaloneBold = /^\*\*.+\*\*$/.test(trimmed) || /^__.+__$/.test(trimmed);
  const isExplicitPlainHeading = /^(?:chapter|section|part)\b/i.test(trimmed);
  if (!markdownHeading && !isStandaloneBold && !isExplicitPlainHeading) {
    return null;
  }

  const candidate = cleanImportedHeading(markdownHeading?.[2] ?? trimmed);
  if (!candidate) return null;

  const chapterLabel = candidate.match(/^chapter\s+(?:\d+|[ivxlcdm]+|[a-z]+)(?:\s*[:.-]\s*|\s+)(.+)$/i);
  if (chapterLabel?.[1]?.trim()) {
    return { kind: "chapter", title: chapterLabel[1].trim().slice(0, 300) };
  }
  if (/^chapter\s+(?:\d+|[ivxlcdm]+|[a-z]+)$/i.test(candidate)) {
    return { kind: "chapter", title: candidate.slice(0, 300) };
  }

  const sectionLabel = candidate.match(/^(?:section|part)\s+(?:\d+|[ivxlcdm]+|[a-z]+)(?:\s*[:.-]\s*|\s+)(.+)$/i);
  if (sectionLabel?.[1]?.trim()) {
    return { kind: "section", title: sectionLabel[1].trim().slice(0, 300) };
  }
  if (/^(?:section|part)\s+(?:\d+|[ivxlcdm]+|[a-z]+)$/i.test(candidate)) {
    return { kind: "section", title: candidate.slice(0, 300) };
  }

  if (markdownHeading?.[1] === "#" || lineIndex === 0) {
    return { kind: "chapter", title: candidate.slice(0, 300) };
  }
  if (markdownHeading || isStandaloneBold) {
    if (/[.!?]$/.test(candidate) && !/^(?:section|part)\b/i.test(candidate)) return null;
    return { kind: "section", title: candidate.slice(0, 300) };
  }
  return null;
}

function extractChapterTitle(content: string, chapterNumber: number): string {
  const lines = content.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const heading = importedHeadingFromLine(line, index);
    if (heading?.kind === "chapter") return heading.title;
  }
  return `Chapter ${chapterNumber}`;
}

function parseResponseSections(content: string, chapterNumber: number): {
  title: string;
  sections: Array<{ heading: string; body: string }>;
} {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const sections: Array<{ heading: string; body: string }> = [];
  let currentHeading = "";
  let currentLines: string[] = [];
  let encounteredSectionHeading = false;
  let inCodeFence = false;
  let title = extractChapterTitle(content, chapterNumber);

  const flushSection = () => {
    const body = currentLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (body) sections.push({ heading: currentHeading, body });
    currentLines = [];
  };

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      currentLines.push(line);
      return;
    }

    const heading = inCodeFence ? null : importedHeadingFromLine(line, index);
    if (heading?.kind === "chapter" && !encounteredSectionHeading && !currentLines.join("\n").trim()) {
      title = heading.title;
      return;
    }
    if (heading?.kind === "section") {
      if (encounteredSectionHeading) {
        flushSection();
      } else if (currentLines.join("\n").trim()) {
        sections.push({ heading: "", body: currentLines.join("\n").replace(/\n{3,}/g, "\n\n").trim() });
        currentLines = [];
      }
      currentHeading = heading.title;
      encounteredSectionHeading = true;
      return;
    }

    if (/^[-*_]{3,}$/.test(trimmed) && (encounteredSectionHeading || !currentLines.join("\n").trim())) return;
    currentLines.push(line);
  });
  flushSection();

  const normalizedSections = sections.length > 0
    ? sections
    : [{ heading: "", body: content.trim() }];
  return {
    title,
    sections: normalizedSections.map((section, index) => ({
      heading: section.heading || (normalizedSections.length > 1 ? `Section ${index + 1}` : ""),
      body: section.body,
    })),
  };
}

function isPdfRequest(instruction: string): boolean {
  return /\b(?:generate|create|make|export|download|produce|format|turn|render)\b[\s\S]{0,100}\bpdf\b|\bpdf\b[\s\S]{0,100}\b(?:generate|create|make|export|download|produce|format|render)\b/i.test(instruction);
}

function formatChapterDraft(chapter: ChapterDraft): string {
  const sections = chapter.sections
    .map((section) => `${section.heading ? `## ${sanitizeNexusLMText(section.heading)}\n\n` : ""}${sanitizeNexusLMText(section.body)}`)
    .join("\n\n");
  return `# CHAPTER ${chapter.number}: ${sanitizeNexusLMText(chapter.title)}\n\n${chapter.intro ? `${sanitizeNexusLMText(chapter.intro)}\n\n` : ""}${sections}${chapter.forwardQuestion ? `\n\nForward question: ${sanitizeNexusLMText(chapter.forwardQuestion)}` : ""}`.trim();
}

function formatBookOutline(outline: NexusLMBookOutline): string {
  const backMatter = includeRequiredBackMatterItems(outline.backMatter);
  const chapters = outline.chapters.map((chapter) => [
    `### Chapter ${chapter.number}: ${chapter.title}`,
    chapter.purpose,
    ...chapter.sections.map((section) => `- ${section.heading}${section.targetWordCount > 0 ? ` (~${section.targetWordCount} words)` : ""}: ${section.purpose}`),
  ].join("\n")).join("\n\n");
  const matter = (title: string, items: NexusLMBookOutline["frontMatter"]) => [
    `## ${title}`,
    ...items.map((item) => `- ${item.title}: ${item.purpose}`),
  ].join("\n");
  return [
    `# Book outline: ${outline.bookTitle}`,
    outline.subtitle ? `_${outline.subtitle}_` : "",
    `**Core thesis:** ${outline.coreThesis}`,
    `**Target reader:** ${outline.targetReader}`,
    "## Chapters",
    chapters,
    matter("Front matter (written after all chapters)", outline.frontMatter),
    matter("Back matter (written after all chapters)", backMatter),
  ].filter(Boolean).join("\n\n");
}

function outlineTaskInstruction(continuation: NexusLMOutlineContinuation, outline: NexusLMBookOutline): string {
  const label = formatOutlineContinuation(continuation, outline);
  if (continuation.kind === "chapter") {
    return `Write ${label} now, following the saved book outline exactly.`;
  }
  return `Write ${label} now, after all outlined chapters are complete.`;
}

function manuscriptChaptersForMatter(
  manuscript: NexusLMManuscript,
  manifest: EbookManifest | null,
): Array<{ number: number; title: string; content: string }> {
  const chapters = new Map<number, { number: number; title: string; content: string }>();
  for (const chapter of manifest?.chapters ?? []) {
    chapters.set(chapter.number, { number: chapter.number, title: chapter.title, content: formatChapterDraft(chapter) });
  }
  for (const chapter of manuscript.chapters) {
    chapters.set(chapter.number, { number: chapter.number, title: chapter.title, content: chapter.content });
  }
  return [...chapters.values()].sort((left, right) => left.number - right.number);
}

function CopyMessageButton({ content }: { content: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setStatus("copied");
      window.setTimeout(() => setStatus("idle"), 1600);
    } catch {
      setStatus("failed");
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="min-h-12 rounded-lg border border-slate-700 px-3 text-[11px] font-semibold text-slate-400"
      aria-label="Copy response"
    >
      {status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy"}
    </button>
  );
}

function renderInlineMarkdown(text: string) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g).map((part, index) => {
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={`inline-code-${index}`} className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-200">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={`bold-${index}`} className="font-semibold text-slate-100">{part.slice(2, -2)}</strong>;
    }
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) {
      return <a key={`link-${index}`} href={link[2]} target="_blank" rel="noreferrer" className="text-cyan-300 underline underline-offset-2">{link[1]}</a>;
    }
    return part;
  });
}

function renderAssistantContent(content: string, markdown = false, onPreviewHtml?: (content: string) => void) {
  const lines = content.split("\n");
  const rendered: ReactNode[] = [];
  let codeLines: string[] = [];
  let codeLanguage = "";
  let inCodeBlock = false;

  const pushCodeBlock = (key: string) => {
    const code = codeLines.join("\n");
    const isHtmlCode = /^(?:html?|xhtml)$/i.test(codeLanguage) || looksLikeHtmlDocument(code);
    rendered.push(
      <div key={key} className="my-3 overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
        <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">{isHtmlCode ? "HTML" : codeLanguage || "Code"}</span>
          <div className="flex items-center gap-2">
            {isHtmlCode && onPreviewHtml && (
              <button
                type="button"
                onClick={() => onPreviewHtml(code)}
                className="min-h-12 rounded-lg border border-cyan-400/40 px-3 text-[11px] font-semibold text-cyan-200"
              >
                Preview
              </button>
            )}
            <CopyMessageButton content={code} />
          </div>
        </div>
        <pre className="overflow-x-auto p-4 text-xs leading-6 text-slate-200"><code>{code}</code></pre>
      </div>,
    );
    codeLines = [];
    codeLanguage = "";
  };

  lines.forEach((line, index) => {
    const raw = line.trim();
    if (raw.startsWith("```")) {
      if (inCodeBlock) {
        pushCodeBlock(`code-${index}`);
      } else {
        codeLanguage = raw.slice(3).trim().split(/\s+/)[0].toLowerCase();
      }
      inCodeBlock = !inCodeBlock;
      return;
    }
    if (markdown && inCodeBlock) {
      codeLines.push(line);
      return;
    }
    if (!raw) {
      rendered.push(<div key={`space-${index}`} className="h-3" aria-hidden="true" />);
      return;
    }

    const heading = raw.match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      const text = markdown ? heading[1] : cleanAssistantLine(heading[1]);
      rendered.push(text ? <h3 key={`heading-${index}`} className="mt-5 text-base font-semibold tracking-tight text-slate-100 first:mt-0">{markdown ? renderInlineMarkdown(text) : text}</h3> : null);
      return;
    }

    const cleaned = markdown ? raw.replace(/^>\s?/, "") : cleanAssistantLine(raw.replace(/^>\s?/, ""));
    if (!cleaned) return;
    if (raw.startsWith("> ")) {
      rendered.push(<blockquote key={`quote-${index}`} className="my-3 border-l-2 border-cyan-400/60 pl-4 text-slate-300">{markdown ? renderInlineMarkdown(cleaned) : cleaned}</blockquote>);
      return;
    }

    const listItem = cleaned.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/);
    rendered.push(
      <p key={`paragraph-${index}`} className={`leading-7 text-slate-300 ${listItem ? "pl-4" : ""}`}>
        {listItem ? `• ${markdown ? renderInlineMarkdown(listItem[1]) : listItem[1]}` : markdown ? renderInlineMarkdown(cleaned) : cleaned}
      </p>,
    );
  });

  if (inCodeBlock) pushCodeBlock("code-open");
  return rendered;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(`Could not create a preview for ${file.name}.`));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function looksLikeHtmlDocument(content: string): boolean {
  const start = content.replace(/^\uFEFF/, "").trimStart().slice(0, 4000);
  return /^<!doctype\s+html\b/i.test(start)
    || /^<html(?:\s[^>]*)?>/i.test(start)
    || (/<head(?:\s[^>]*)?>/i.test(start) && /<body(?:\s[^>]*)?>/i.test(content));
}

function extractGeneratedHtml(content: string): string | null {
  const codeBlockPattern = /```(?:html?|xhtml)?\s*\n([\s\S]*?)```/gi;
  for (const match of content.matchAll(codeBlockPattern)) {
    const candidate = match[1].trim();
    if (looksLikeHtmlDocument(candidate)) return candidate;
  }
  return looksLikeHtmlDocument(content) ? content.trim() : null;
}

function findGeneratedBookCoverHtml(messages: Message[], instruction: string): string | null {
  const covers: string[] = [];
  const htmlArtifacts: string[] = [];
  let previousUserRequest = "";
  for (const message of messages) {
    if (message.role === "user") {
      previousUserRequest = message.content;
      continue;
    }
    if (message.role !== "assistant") continue;
    const html = extractGeneratedHtml(message.content);
    if (!html) continue;
    htmlArtifacts.push(html);
    if (/\b(?:book\s+)?cover\b/i.test(previousUserRequest)) covers.push(html);
  }
  const candidates = covers.length > 0 ? covers : htmlArtifacts;
  if (candidates.length === 0) return null;

  const ordinalIndexes: Record<string, number> = {
    first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2,
    fourth: 3, "4th": 3, fifth: 4, "5th": 4,
  };
  const ordinal = instruction.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)\b/i)?.[1]?.toLowerCase();
  const explicitNumber = instruction.match(/\b(?:cover|design|version|option)\s*#?\s*(\d+)\b/i)?.[1];
  const index = ordinal ? ordinalIndexes[ordinal] : explicitNumber ? Number(explicitNumber) - 1 : candidates.length - 1;
  return Number.isInteger(index) && index >= 0 ? candidates[index] ?? null : null;
}

function extractFencedContent(content: string, languages: string[]): string | null {
  const pattern = new RegExp("```(?:" + languages.join("|") + ")\\s*\\n([\\s\\S]*?)```", "i");
  return content.match(pattern)?.[1]?.trim() ?? null;
}

function responseDownloadFormats(content: string): Array<"docx" | "pdf" | "md" | "txt" | "html" | "csv" | "xlsx" | "json"> {
  const formats: Array<"docx" | "pdf" | "md" | "txt" | "html" | "csv" | "xlsx" | "json"> = ["docx", "pdf", "md", "txt"];
  if (extractGeneratedHtml(content)) formats.push("html");
  const hasTable = Boolean(
    extractFencedContent(content, ["csv", "tsv", "xlsx", "excel"])
      || /(?:^|\n)\s*\|.+\|\s*\n\s*\|?\s*:?-{3,}/.test(content),
  );
  if (hasTable) formats.push("csv", "xlsx");
  if (extractFencedContent(content, ["json"]) || /^\s*[[{]/.test(content)) formats.push("json");
  return formats;
}

function artifactButtonLabel(format: ArtifactDownloadFormat): string {
  return format === "docx" ? "Word"
    : format === "xlsx" ? "Excel"
      : format === "html" ? "HTML"
        : format.toUpperCase();
}

function attachmentKind(attachment: Pick<ChatAttachment, "kind" | "content">): ChatAttachment["kind"] {
  return attachment.kind === "text" && looksLikeHtmlDocument(attachment.content)
    ? "html"
    : attachment.kind;
}

function DocumentPreview({
  attachment,
  onPrintHtml,
  onDownloadArtifact,
  exportingArtifact,
  fullscreen = false,
}: {
  attachment: PreviewDocument;
  onPrintHtml: (content: string) => void;
  onDownloadArtifact: (attachment: PreviewDocument, format: ArtifactDownloadFormat) => void;
  exportingArtifact: ArtifactDownloadFormat | null;
  fullscreen?: boolean;
}) {
  const kind = attachmentKind(attachment);
  const frameClassName = fullscreen
    ? "min-h-0 w-full flex-1 rounded-xl border border-slate-800 bg-white"
    : "h-[52dvh] min-h-[22rem] w-full rounded-xl border border-slate-800 bg-white";

  if (kind === "pdf") {
    return attachment.previewDataUrl ? (
      <iframe
        title={attachment.name}
        src={attachment.previewDataUrl}
        className={frameClassName}
      />
    ) : (
      <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm leading-6 text-amber-100">
        A preview is not available for this PDF in the current chat session.
      </p>
    );
  }

  if (kind === "html") {
    return (
      <div className={fullscreen ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2"}>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onPrintHtml(attachment.content)}
            className="min-h-12 rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-3 text-xs font-semibold text-cyan-200"
          >
            Print / Save PDF (exact)
          </button>
          {(["html", "docx", "pdf"] as const).map((format) => (
            <button
              key={format}
              type="button"
              onClick={() => onDownloadArtifact(attachment, format)}
              disabled={exportingArtifact !== null}
              className="min-h-12 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-300 disabled:opacity-40"
            >
              {exportingArtifact === format ? "Preparing..." : `Download ${format.toUpperCase()}`}
            </button>
          ))}
        </div>
        <iframe
          title={attachment.name}
          srcDoc={attachment.content}
          sandbox="allow-modals"
          className={frameClassName}
        />
      </div>
    );
  }

  return (
    <pre className={fullscreen
      ? "min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs leading-6 text-slate-300"
      : "h-[52dvh] min-h-[22rem] overflow-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs leading-6 text-slate-300"}>
      {attachment.content}
    </pre>
  );
}

export function NexusLMPanel({ conversationKey, manifest, coverHtml, pipelineSnapshot, transcripts, onManifestChange, onCoverGenerated, onOpenManuscript }: NexusLMPanelProps) {
  const [messages, setMessages] = useState<Message[]>([initialMessage(manifest)]);
  const [activeConversationKey, setActiveConversationKey] = useState(conversationKey);
  const [chatHistory, setChatHistory] = useState<NexusLMChatSummary[]>([]);
  const [showChatHistory, setShowChatHistory] = useState(false);
  const [showOutline, setShowOutline] = useState(false);
  const [input, setInput] = useState("");
  const [contextMode, setContextMode] = useState<ContextMode>("auto");
  const [mode, setMode] = useState<Mode>("ask");
  const [persona, setPersona] = useState<Persona>("editorial-coach");
  const [agent, setAgent] = useState<NexusLMAgent>("NexusChat");
  const [writingStyle, setWritingStyle] = useState<NexusLMWritingStyle>("book-prose");
  const [responseLength, setResponseLength] = useState<NexusLMResponseLength>("default");
  const [nexusLMTemperature, setNexusLMTemperature] = useState(0.3);
  const [loading, setLoading] = useState(false);
  const [canAbort, setCanAbort] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [processEntireDocument, setProcessEntireDocument] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [lastGeneralRequest, setLastGeneralRequest] = useState<GeneralRequest | null>(null);
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string | null>(null);
  const [generatedPreview, setGeneratedPreview] = useState<PreviewDocument | null>(null);
  const [manuscript, setManuscript] = useState<NexusLMManuscript>(() => createEmptyManuscript(manifest, pipelineSnapshot));
  const [pdfExporting, setPdfExporting] = useState(false);
  const [exportingArtifact, setExportingArtifact] = useState<ArtifactDownloadFormat | null>(null);
  const [showDocumentPreview, setShowDocumentPreview] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  const [sources, setSources] = useState<Source[]>([]);
  const [pendingEdit, setPendingEdit] = useState<PendingEdit | null>(null);
  const [pendingDraft, setPendingDraft] = useState<ChapterDraft | null>(null);
  const [pendingDraftSourceLabel, setPendingDraftSourceLabel] = useState<string | null>(null);
  const [pendingMatter, setPendingMatter] = useState<PendingMatter | null>(null);
  const [auditReport, setAuditReport] = useState<BookAuditReport | null>(null);
  const [auditRepairStatuses, setAuditRepairStatuses] = useState<Record<string, AuditRepairStatus>>({});
  const [auditPanelCollapsed, setAuditPanelCollapsed] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<EbookUndoSnapshot | null>(null);
  const [showProposalDiff, setShowProposalDiff] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [selectedTranscriptLabel, setSelectedTranscriptLabel] = useState("");
  const [showMobileContext, setShowMobileContext] = useState(false);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const generatedPreviewUrlRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeScopeRef = useRef(conversationKey);
  const historyLoadedRef = useRef(false);
  const hasBookContext = Boolean(manifest || transcripts.length > 0 || manuscript.outline);
  const useBookContext = contextMode === "book" || (contextMode === "auto" && hasBookContext);

  function clearGeneratedPreview(): void {
    if (generatedPreviewUrlRef.current) {
      URL.revokeObjectURL(generatedPreviewUrlRef.current);
      generatedPreviewUrlRef.current = null;
    }
    setGeneratedPreview(null);
  }

  function showGeneratedPreview(preview: PreviewDocument): void {
    if (generatedPreviewUrlRef.current) {
      URL.revokeObjectURL(generatedPreviewUrlRef.current);
      generatedPreviewUrlRef.current = null;
    }
    if (preview.previewDataUrl?.startsWith("blob:")) {
      generatedPreviewUrlRef.current = preview.previewDataUrl;
    }
    setGeneratedPreview(preview);
  }

  async function persistChatSnapshot(nextMessages: Message[], nextManuscript: NexusLMManuscript): Promise<void> {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    await saveNexusLMChat(activeConversationKey, nextMessages, {
      scope: conversationKey,
      attachments,
      manuscript: nextManuscript,
    });
    setChatHistory(await listNexusLMChats(conversationKey));
  }

  useEffect(() => () => {
    if (generatedPreviewUrlRef.current) URL.revokeObjectURL(generatedPreviewUrlRef.current);
  }, []);

  useEffect(() => {
    try {
      setActiveConversationKey(window.localStorage.getItem(`nexuslm-active-chat:${conversationKey}`) ?? conversationKey);
    } catch {
      setActiveConversationKey(conversationKey);
    }
  }, [conversationKey]);

  useEffect(() => {
    if (activeScopeRef.current !== conversationKey) {
      activeScopeRef.current = conversationKey;
      return;
    }
    if (activeConversationKey === conversationKey) return;
    try {
      window.localStorage.setItem(`nexuslm-active-chat:${conversationKey}`, activeConversationKey);
    } catch (error) {
      setAttachmentError(`Active chat could not be remembered: ${readableError(error)}`);
    }
  }, [activeConversationKey, conversationKey]);

  useEffect(() => {
    setUndoSnapshot(manifest?.jobId ? loadEbookUndoSnapshot(manifest.jobId) : null);
    setShowHistory(false);
  }, [manifest?.jobId]);

  const selectedTranscript = transcripts.find((transcript) => transcript.label === selectedTranscriptLabel) ?? transcripts[0] ?? null;
  useEffect(() => {
    let cancelled = false;
    historyLoadedRef.current = false;
    stickToBottomRef.current = true;
    setShowScrollToLatest(false);
    void getNexusLMChat(activeConversationKey)
      .then((archive) => {
        if (cancelled) return;
        setMessages(archive?.messages?.length ? archive.messages : [initialMessage(manifest)]);
        setAttachments(archive?.attachments ?? []);
        const restoredManuscript = archive?.manuscript ?? createEmptyManuscript(manifest, pipelineSnapshot);
        setManuscript(restoredManuscript.outline
          ? {
            ...restoredManuscript,
            outline: {
              ...restoredManuscript.outline,
              frontMatter: includeWorkspaceFrontMatterItems(),
              backMatter: includeRequiredBackMatterItems(restoredManuscript.outline.backMatter),
            },
          }
          : restoredManuscript);
        setMode(restoredManuscript.outline ? "outline" : "ask");
        setShowOutline(false);
        setPendingDraft(restoredManuscript.pendingDraft ?? null);
        setPendingDraftSourceLabel(restoredManuscript.pendingDraftSourceLabel ?? null);
        setPendingMatter(null);
        setProcessEntireDocument(false);
        setSelectedAttachmentId(archive?.attachments?.[0]?.id ?? null);
        clearGeneratedPreview();
        setShowDocumentPreview(false);
        setPreviewExpanded(false);
        setLastGeneralRequest(null);
        historyLoadedRef.current = true;
      })
      .catch((error) => {
        if (cancelled) return;
        historyLoadedRef.current = true;
        setAttachmentError(`Chat history could not be loaded: ${readableError(error)}`);
      });
    return () => { cancelled = true; };
  }, [activeConversationKey]);

  useEffect(() => {
    void listNexusLMChats(conversationKey)
      .then(setChatHistory)
      .catch((error) => setAttachmentError(`Chat history could not be listed: ${readableError(error)}`));
  }, [conversationKey]);

  useEffect(() => {
    if (!historyLoadedRef.current || !activeConversationKey) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void saveNexusLMChat(activeConversationKey, messages, {
        scope: conversationKey,
        attachments,
        manuscript,
      })
        .then(() => listNexusLMChats(conversationKey).then(setChatHistory))
        .catch((error) => setAttachmentError(`Chat history could not be saved: ${readableError(error)}`));
    }, 300);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [activeConversationKey, attachments, conversationKey, manuscript, messages]);

  useEffect(() => {
    if (selectedTranscriptLabel && transcripts.some((transcript) => transcript.label === selectedTranscriptLabel)) return;
    setSelectedTranscriptLabel(transcripts[0]?.label ?? "");
  }, [selectedTranscriptLabel, transcripts]);

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (!element || !stickToBottomRef.current) return;
      element.scrollTo({ top: element.scrollHeight });
      setShowScrollToLatest(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeConversationKey, messages, loading]);

  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea) return;
    const maxHeight = window.matchMedia("(min-width: 1024px)").matches ? 192 : 160;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [input]);

  function handleConversationScroll(): void {
    const element = scrollRef.current;
    if (!element) return;
    const atLatest = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
    stickToBottomRef.current = atLatest;
    setShowScrollToLatest(!atLatest && element.scrollHeight > element.clientHeight + 64);
  }

  function scrollToLatest(): void {
    const element = scrollRef.current;
    if (!element) return;
    stickToBottomRef.current = true;
    setShowScrollToLatest(false);
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }

  async function startNewConversation(): Promise<void> {
    if (loading) return;
    try {
      const id = await createNexusLMChat(conversationKey);
      historyLoadedRef.current = false;
      setActiveConversationKey(id);
      setMessages([initialMessage(manifest)]);
      setAttachments([]);
      setManuscript(createEmptyManuscript(manifest, pipelineSnapshot));
      setPendingDraft(null);
      setPendingDraftSourceLabel(null);
      setMode("ask");
      setShowOutline(false);
      setProcessEntireDocument(false);
      setSelectedAttachmentId(null);
      clearGeneratedPreview();
      setLastGeneralRequest(null);
      setAttachmentError(null);
      setShowDocumentPreview(false);
      setPreviewExpanded(false);
      setShowChatHistory(false);
    } catch (error) {
      setAttachmentError(`New chat could not be created: ${readableError(error)}`);
    }
  }

  function openSavedConversation(id: string): void {
    if (loading || id === activeConversationKey) {
      setShowChatHistory(false);
      return;
    }
    historyLoadedRef.current = false;
    setActiveConversationKey(id);
    clearGeneratedPreview();
    setShowDocumentPreview(false);
    setPreviewExpanded(false);
    setShowChatHistory(false);
  }

  async function removeSavedConversation(id: string): Promise<void> {
    if (loading) return;
    try {
      await deleteNexusLMChat(id);
      if (id === activeConversationKey) {
        await startNewConversation();
        return;
      }
      setChatHistory(await listNexusLMChats(conversationKey));
    } catch (error) {
      setAttachmentError(`Chat could not be deleted: ${readableError(error)}`);
    }
  }

  async function renameSavedConversation(chat: NexusLMChatSummary): Promise<void> {
    if (loading) return;
    const nextTitle = window.prompt("Name this chat", chat.title)?.trim();
    if (!nextTitle || nextTitle === chat.title) return;
    try {
      await renameNexusLMChat(chat.id, nextTitle);
      setChatHistory(await listNexusLMChats(conversationKey));
    } catch (error) {
      setAttachmentError(`Chat could not be renamed: ${readableError(error)}`);
    }
  }

  async function addFiles(fileList: FileList | File[]): Promise<void> {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    if (attachments.length + files.length > 8) {
      setAttachmentError("You can keep up to 8 documents in a chat.");
      return;
    }

    const accepted: ChatAttachment[] = [];
    for (const file of files) {
      const extension = file.name.toLowerCase().split(".").pop() ?? "";
      const isPdf = extension === "pdf" || file.type === "application/pdf";
      const isHtmlFilename = /\.(?:html?|xhtml)(?:\.txt)?$/i.test(file.name);
      const isHtml = isHtmlFilename || file.type === "text/html";
      const isText = file.type.startsWith("text/")
        || ["csv", "css", "json", "js", "jsx", "md", "tsx", "ts", "xml", "yaml", "yml", "srt", "log"].includes(extension);
      if (!isText && !isHtml && !isPdf) {
        setAttachmentError(`${file.name} is not supported yet. Use text, HTML, Markdown, or PDF documents.`);
        continue;
      }
      if ((!isPdf && file.size > 6_000_000) || (isPdf && file.size > 20_000_000)) {
        setAttachmentError(`${file.name} is too large. Text/HTML files may be up to 6 MB; PDFs may be up to 20 MB.`);
        continue;
      }
      try {
        let content = "";
        let previewDataUrl: string | undefined;
        if (isPdf) {
          const formData = new FormData();
          formData.append("file", file);
          const response = await fetch("/api/nexuslm/attachment", { method: "POST", body: formData });
          const payload = await response.json() as { text?: string; error?: string };
          if (!response.ok || !payload.text) {
            throw new Error(payload.error ?? `Could not extract text from ${file.name}.`);
          }
          content = payload.text;
          previewDataUrl = await readDataUrl(file);
        } else {
          content = await file.text();
        }
        if (!content.trim()) {
          setAttachmentError(`${file.name} is empty.`);
          continue;
        }
        const detectedKind = isPdf || !looksLikeHtmlDocument(content) ? (isPdf ? "pdf" : "text") : "html";
        accepted.push({
          id: `${file.name}-${file.lastModified}-${accepted.length}`,
          name: file.name,
          content,
          size: file.size,
          kind: isPdf ? "pdf" : isHtml || detectedKind === "html" ? "html" : "text",
          mimeType: file.type || (isPdf ? "application/pdf" : isHtml || detectedKind === "html" ? "text/html" : "text/plain"),
          previewDataUrl,
        });
      } catch (error) {
        setAttachmentError(`${file.name} could not be read: ${readableError(error)}`);
      }
    }

    if (accepted.length > 0) {
      const totalCharacters = [...attachments, ...accepted].reduce((total, attachment) => total + attachment.content.length, 0);
      if (totalCharacters > 12_000_000) {
        setAttachmentError("Attached document text is too large for one request. Keep the combined text at or below 12 MB.");
        return;
      }
      setAttachments((current) => [...current, ...accepted]);
      setSelectedAttachmentId((current) => current ?? accepted[0].id);
      setAttachmentError(null);
    }
  }

  function stopGenerating(): void {
    abortControllerRef.current?.abort();
  }

  const selectedAttachment = attachments.find((attachment) => attachment.id === selectedAttachmentId) ?? null;
  const previewDocument = generatedPreview ?? selectedAttachment;

  useEffect(() => {
    if (showDocumentPreview && previewDocument) return;
    setPreviewFullscreen(false);
  }, [previewDocument, showDocumentPreview]);

  useEffect(() => {
    if (!previewFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewFullscreen(false);
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [previewFullscreen]);

  function openAttachmentPreview(id: string): void {
    if (!attachments.some((attachment) => attachment.id === id)) return;
    clearGeneratedPreview();
    setSelectedAttachmentId(id);
    setShowDocumentPreview(true);
    setShowMobileContext(true);
  }

  function openGeneratedHtmlPreview(content: string): void {
    const preview: PreviewDocument = {
      name: "Generated HTML",
      content,
      kind: "html",
    };
    showGeneratedPreview(preview);
    setSelectedAttachmentId(null);
    setShowDocumentPreview(true);
    setPreviewExpanded(true);
    setShowMobileContext(true);
  }

  function addResponseAsChapter(content: string): void {
    const trimmed = content.trim();
    if (!trimmed) return;
    if (trimmed.length > 600_000) {
      setAttachmentError("This response is too large for one manuscript chapter. Save it as HTML or Markdown, then add a shorter section.");
      return;
    }
    const baseManifest = manifest ?? createEmptyManifest(conversationKey, pipelineSnapshot);
    const number = Math.max(
      baseManifest.chapters.reduce((highest, chapter) => Math.max(highest, chapter.number), 0),
      manuscript.chapters.reduce((highest, chapter) => Math.max(highest, chapter.number), 0),
    ) + 1;
    const parsedResponse = parseResponseSections(trimmed, number);
    const sections = parsedResponse.sections.map((section, index) => {
      const wordCount = section.body.split(/\s+/).filter(Boolean).length;
      return {
        chapterNumber: number,
        sectionNumber: index + 1,
        heading: section.heading,
        body: section.body,
        wordCount,
        status: "complete" as const,
      };
    });
    const wordCount = sections.reduce((total, section) => total + section.wordCount, 0);
    const chapter: ChapterDraft = {
      number,
      title: parsedResponse.title,
      intro: "",
      epigraph: "",
      sections,
      forwardQuestion: "",
      keyTakeaways: [],
      reflectionQuestions: [],
      totalWordCount: wordCount,
      status: "complete",
    };
    const chapters = [...baseManifest.chapters, chapter].sort((left, right) => left.number - right.number);
    const nextManifest = {
      ...baseManifest,
      chapters,
      totalWordCount: chapters.reduce((total, item) => total + (item.totalWordCount ?? 0), 0),
    };
    const parsed = EbookManifestSchema.safeParse(nextManifest);
    if (!parsed.success) {
      setAttachmentError("The response could not be added to Ebook Studio because the chapter data was invalid.");
      return;
    }
    const now = new Date().toISOString();
    const manuscriptChapter: ManuscriptChapter = {
      id: `nexuslm-chapter-${Date.now()}-${number}`,
      number,
      title: parsedResponse.title,
      content: trimmed,
      createdAt: now,
      updatedAt: now,
    };
    setManuscript((current) => ({
      ...current,
      chapters: [...current.chapters, manuscriptChapter].sort((left, right) => left.number - right.number),
    }));
    onManifestChange(parsed.data, `Chapter ${number} added to Ebook Studio and the NexusLM manuscript panel.`);
    onOpenManuscript();
    setAttachmentError(null);
  }

  function updateManuscriptField(field: "title" | "subtitle" | "authorName" | "template" | "htmlTemplate", value: string): void {
    setManuscript((current) => ({
      ...current,
      [field]: field === "template" ? value as NexusLMManuscript["template"] : value,
    }));
  }

  function updateManuscriptChapter(id: string, patch: Partial<Pick<ManuscriptChapter, "title" | "content">>): void {
    setManuscript((current) => ({
      ...current,
      chapters: current.chapters.map((chapter) => chapter.id === id
        ? { ...chapter, ...patch, updatedAt: new Date().toISOString() }
        : chapter),
    }));
  }

  function removeManuscriptChapter(id: string): void {
    setManuscript((current) => ({ ...current, chapters: current.chapters.filter((chapter) => chapter.id !== id) }));
  }

  function moveManuscriptChapter(id: string, direction: -1 | 1): void {
    setManuscript((current) => {
      const chapters = [...current.chapters].sort((a, b) => a.number - b.number);
      const index = chapters.findIndex((chapter) => chapter.id === id);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= chapters.length) return current;
      [chapters[index], chapters[nextIndex]] = [chapters[nextIndex], chapters[index]];
      const now = new Date().toISOString();
      return {
        ...current,
        chapters: chapters.map((chapter, chapterIndex) => ({
          ...chapter,
          number: chapterIndex + 1,
          updatedAt: now,
        })),
      };
    });
  }

  function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function printFrameDimensions(content: string): { width: string; height: string } {
    const pageRule = content.match(/@page\b[^{}]*\{([\s\S]*?)\}/i)?.[1] ?? "";
    const size = pageRule.match(/\bsize\s*:\s*([^;]+)/i)?.[1]?.trim().toLowerCase().replace(/\s+/g, " ");
    const namedSizes: Record<string, { width: string; height: string }> = {
      a4: { width: "8.27in", height: "11.69in" },
      letter: { width: "8.5in", height: "11in" },
      legal: { width: "8.5in", height: "14in" },
    };
    const oriented = size?.match(/^(a4|letter|legal)\s+(portrait|landscape)$/);
    if (oriented) {
      const named = namedSizes[oriented[1]];
      return oriented[2] === "landscape"
        ? { width: named.height, height: named.width }
        : named;
    }
    const named = size ? namedSizes[size] : undefined;
    if (named) return named;
    const lengths = size?.match(/^([\d.]+(?:in|cm|mm|px|pt))\s+([\d.]+(?:in|cm|mm|px|pt))$/);
    return lengths ? { width: lengths[1], height: lengths[2] } : { width: "8.27in", height: "11.69in" };
  }

  function printHtmlArtifact(content: string): void {
    const dimensions = printFrameDimensions(content);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-modals");
    frame.setAttribute("aria-hidden", "true");
    frame.style.position = "fixed";
    frame.style.left = "-10000px";
    frame.style.top = "0";
    frame.style.width = dimensions.width;
    frame.style.height = dimensions.height;
    frame.style.border = "0";
    frame.style.opacity = "0";
    frame.style.pointerEvents = "none";
    frame.onload = () => {
      window.setTimeout(() => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch (error) {
          setAttachmentError(`The browser could not open the HTML print dialog: ${readableError(error)}`);
        } finally {
          window.setTimeout(() => frame.remove(), 1000);
        }
      }, 150);
    };
    frame.srcdoc = content;
    document.body.appendChild(frame);
  }

  async function downloadHtmlArtifact(attachment: PreviewDocument, format: ArtifactDownloadFormat): Promise<void> {
    if (attachmentKind(attachment) !== "html" || !attachment.content.trim()) {
      setAttachmentError("An HTML design is required for this export.");
      return;
    }
    const title = attachment.name.replace(/\.(?:html?|xhtml)$/i, "").trim() || manuscript.title || "nexuslm-design";
    setExportingArtifact(format);
    setAttachmentError(null);
    try {
      if (format === "html") {
        downloadBlob(new Blob([attachment.content], { type: "text/html;charset=utf-8" }), `${safeNexusLMFilename(title)}.html`);
        return;
      }
      const response = await fetch("/api/nexuslm/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          title,
          subtitle: manuscript.subtitle,
          authorName: manuscript.authorName,
          template: manuscript.template,
          html: attachment.content,
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? `The ${format.toUpperCase()} export failed (${response.status}).`);
      }
      downloadBlob(await response.blob(), `${safeNexusLMFilename(title)}.${format}`);
    } catch (error) {
      setAttachmentError(`${format.toUpperCase()} export failed: ${readableError(error)}`);
    } finally {
      setExportingArtifact(null);
    }
  }

  async function downloadChatArtifact(content: string, format: ArtifactDownloadFormat): Promise<void> {
    if (!content.trim()) {
      setAttachmentError("There is no response content to download.");
      return;
    }
    const html = extractGeneratedHtml(content);
    const structuredContent = format === "xlsx" || format === "csv"
      ? extractFencedContent(content, ["csv", "tsv", "xlsx", "excel"]) ?? content
      : format === "json"
        ? extractFencedContent(content, ["json"]) ?? content
        : content;
    const title = manuscript.title || "nexuslm-response";
    setExportingArtifact(format);
    setAttachmentError(null);
    try {
      const response = await fetch("/api/nexuslm/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          title,
          subtitle: manuscript.subtitle,
          authorName: manuscript.authorName,
          template: manuscript.template,
          ...(html && (format === "docx" || format === "pdf" || format === "html")
            ? { html }
            : { content: structuredContent }),
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? `${artifactButtonLabel(format)} export failed (${response.status}).`);
      }
      downloadBlob(await response.blob(), `${safeNexusLMFilename(title)}.${format}`);
    } catch (error) {
      setAttachmentError(`${artifactButtonLabel(format)} export failed: ${readableError(error)}`);
    } finally {
      setExportingArtifact(null);
    }
  }

  async function exportManuscriptPdf(chapters?: ManuscriptChapter[]): Promise<void> {
    const exportChapters = chapters?.length
      ? chapters
      : manuscript.chapters.length > 0
        ? manuscript.chapters
        : (() => {
            const latest = messages.slice().reverse().find((message) => message.role === "assistant" && message.content.trim());
            if (!latest) return [];
            const number = 1;
            const now = new Date().toISOString();
            return [{
              id: `preview-${Date.now()}`,
              number,
              title: extractChapterTitle(latest.content, number),
              content: latest.content.trim(),
              createdAt: now,
              updatedAt: now,
            }];
          })();
    if (exportChapters.length === 0) {
      setAttachmentError("Write a response or add a chapter before generating a manuscript PDF.");
      return;
    }
    setPdfExporting(true);
    setAttachmentError(null);
    try {
      const response = await fetch("/api/nexuslm/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: manuscript.title,
          subtitle: manuscript.subtitle,
          authorName: manuscript.authorName,
          template: manuscript.template,
          chapters: exportChapters.map((chapter) => ({
            number: chapter.number,
            title: chapter.title,
            content: chapter.content,
          })),
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? `PDF generation failed (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      showGeneratedPreview({
        name: `${manuscript.title || "NexusLM manuscript"}.pdf`,
        content: "",
        kind: "pdf",
        previewDataUrl: url,
      });
      setShowDocumentPreview(true);
      setPreviewExpanded(true);
      setShowMobileContext(true);
    } catch (error) {
      setAttachmentError(readableError(error));
    } finally {
      setPdfExporting(false);
    }
  }

  async function streamGeneralResponse(
    instruction: string,
    activeMode: "ask" | "socratic" | "plan",
    nextMessages: Message[],
    requestAttachments: ChatAttachment[],
    shouldProcessEntireDocument: boolean,
    requestResponseLength: NexusLMResponseLength,
    preferHtml: boolean,
  ): Promise<void> {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setCanAbort(true);
    setMessages([...nextMessages, { role: "assistant", content: "", format: "markdown" }]);
    let answer = "";

    const updateAnswer = (content: string) => {
      setMessages((current) => {
        const last = current[current.length - 1];
        if (last?.role === "assistant" && last.format === "markdown") {
          return [...current.slice(0, -1), { ...last, content }];
        }
        return [...current, { role: "assistant", content, format: "markdown" }];
      });
    };

    try {
      const response = await fetch("/api/nexuslm/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          query: instruction,
          mode: activeMode,
          persona: PERSONAS[persona].label,
          agent,
          writingStyle,
          responseLength: requestResponseLength,
          preferHtml,
          llmTemperature: nexusLMTemperature,
          processEntireDocument: shouldProcessEntireDocument,
          attachments: requestAttachments.map(({ name, content, kind, mimeType }) => ({ name, content, kind, mimeType })),
          history: compactHistory(nextMessages),
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? `Request failed (${response.status})`);
      }
      if (!response.body) throw new Error("NexusLM returned no response stream.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        updateAnswer(answer);
      }
      answer += decoder.decode();
      updateAnswer(answer);
      if (!answer.trim()) throw new Error("NexusLM returned an empty response.");
      if (isPdfRequest(instruction)) {
        const htmlArtifact = extractGeneratedHtml(answer);
        if (htmlArtifact) {
          const htmlPreview: PreviewDocument = { name: "Generated HTML", content: htmlArtifact, kind: "html" };
          openGeneratedHtmlPreview(htmlArtifact);
          await downloadHtmlArtifact(htmlPreview, "pdf");
        } else {
          const number = manuscript.chapters.reduce((highest, chapter) => Math.max(highest, chapter.number), 0) + 1;
          const now = new Date().toISOString();
          await exportManuscriptPdf([...manuscript.chapters, {
            id: `preview-${Date.now()}`,
            number,
            title: extractChapterTitle(answer, number),
            content: answer.trim(),
            createdAt: now,
            updatedAt: now,
          }]);
        }
      }
    } catch (error) {
      const stopped = error instanceof DOMException && error.name === "AbortError";
      const status = stopped ? "Response stopped." : readableError(error);
      updateAnswer(answer.trim() ? `${answer}\n\n${status}` : status);
    } finally {
      abortControllerRef.current = null;
      setCanAbort(false);
    }
  }

  async function clearConversation() {
    try {
      await deleteNexusLMChat(activeConversationKey);
      await startNewConversation();
    } catch (error) {
      setAttachmentError(`Chat history could not be cleared: ${readableError(error)}`);
    }
  }

  function downloadLatestResponse(extension: "md" | "txt" | "html") {
    const latest = messages.slice().reverse().find((message) => message.role === "assistant");
    if (!latest?.content) return;
    const cleanAnswer = latest.format === "markdown" ? latest.content.trim() : sanitizeNexusLMText(latest.content);
    const title = (manifest?.bookTitle ?? pipelineSnapshot?.bookTitle ?? "nexuslm-response")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "nexuslm-response";
    const escapeHtml = (value: string) => value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#039;");
    const html = cleanAnswer.split(/\n\s*\n/).map((block) => {
      const escaped = escapeHtml(block).replace(/\n/g, "<br>");
      if (escaped.startsWith("### ")) return `<h3>${escaped.slice(4)}</h3>`;
      if (escaped.startsWith("## ")) return `<h2>${escaped.slice(3)}</h2>`;
      if (escaped.startsWith("# ")) return `<h1>${escaped.slice(2)}</h1>`;
      if (escaped.startsWith("&gt; ")) return `<blockquote>${escaped.slice(5)}</blockquote>`;
      return `<p>${escaped}</p>`;
    }).join("\n");
    const content = extension === "html"
      ? `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(manifest?.bookTitle ?? "NexusLM response")}</title><style>body{max-width:760px;margin:48px auto;padding:0 24px;font:18px/1.7 Georgia,serif;color:#172033}h1,h2,h3{line-height:1.2}blockquote{border-left:3px solid #0891b2;padding-left:16px;color:#475569}</style></head><body>${html}</body></html>`
      : cleanAnswer;
    const blob = new Blob([content], { type: extension === "html" ? "text/html" : extension === "md" ? "text/markdown" : "text/plain" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${title}-nexuslm.${extension}`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  function retryLastResponse(): void {
    if (!lastGeneralRequest || loading) return;
    void send(lastGeneralRequest.instruction, lastGeneralRequest.mode, "all", {
      retry: true,
      forceGeneral: true,
      requestAttachments: lastGeneralRequest.attachments,
      processEntireDocument: lastGeneralRequest.processEntireDocument,
      responseLength: lastGeneralRequest.responseLength,
    });
  }

  async function send(
    requestText?: string,
    requestMode?: Mode,
    draftTranscriptScope: "all" | "selected" = "all",
    options?: {
      retry?: boolean;
      forceGeneral?: boolean;
      forceBook?: boolean;
      requestAttachments?: ChatAttachment[];
      processEntireDocument?: boolean;
      responseLength?: NexusLMResponseLength;
    },
  ) {
    const displayInstruction = (requestText ?? input).trim();
    if (!displayInstruction || loading) return;
    const continuationTask = manuscript.outlineContinuation
      && isOutlineContinuationAffirmative(displayInstruction)
      ? manuscript.outlineContinuation
      : null;
    if (continuationTask && (pendingDraft || pendingMatter)) {
      setMessages((current) => [...current,
        { role: "user", content: displayInstruction },
        { role: "assistant", content: "Add the current draft or matter to the book before continuing the outline." },
      ]);
      setInput("");
      return;
    }
    if (manuscript.outlineContinuation && isOutlineContinuationDecline(displayInstruction)) {
      const nextLabel = manuscript.outline
        ? formatOutlineContinuation(manuscript.outlineContinuation, manuscript.outline)
        : "the next outlined section";
      setMessages((current) => [...current,
        { role: "user", content: displayInstruction },
        { role: "assistant", content: `Paused. ${nextLabel} is ready whenever you are. Reply “yes” or “continue” to resume.` },
      ]);
      setInput("");
      return;
    }
    const instruction = continuationTask && manuscript.outline
      ? outlineTaskInstruction(continuationTask, manuscript.outline)
      : displayInstruction;
    const coverSelectionAction = /\b(?:save|store|use|set|apply|choose|select|keep|replace|put|take|pick|go\s+with|stick\s+with)\b/i.test(instruction);
    const selectedCoverHtml = coverSelectionAction
      ? extractGeneratedHtml(instruction) ?? findGeneratedBookCoverHtml(messages, instruction)
      : null;
    const saveBookCoverRequest = isSaveBookCoverRequest(instruction, selectedCoverHtml !== null);
    const coverRequest = !options?.forceGeneral && !saveBookCoverRequest && useBookContext && isBookCoverRequest(instruction);
    if (saveBookCoverRequest && !manifest) {
      setMessages((current) => [...current,
        { role: "user", content: instruction },
        { role: "assistant", content: "Load the target book's completed manuscript before saving an HTML cover to it." },
      ]);
      setInput("");
      return;
    }
    if (saveBookCoverRequest && !selectedCoverHtml) {
      setMessages((current) => [...current,
        { role: "user", content: instruction },
        { role: "assistant", content: "I couldn't find a generated HTML book cover in this conversation. Generate one here first, or specify which earlier cover to save." },
      ]);
      setInput("");
      return;
    }
    if (coverRequest && !manifest) {
      setMessages((current) => [...current,
        { role: "user", content: instruction },
        { role: "assistant", content: "Load a completed manuscript before asking NexusLM to create its book cover." },
      ]);
      setInput("");
      return;
    }

    const automaticBookOutline = !continuationTask && !saveBookCoverRequest && !isBookCoverRequest(instruction)
      && transcripts.length > 0 && isBookCreationRequest(instruction);
    const requestedChapterNumber = Number(instruction.match(/\bchapter\s+(\d+)\b/i)?.[1]) || null;
    const rewriteTargetChapter = manuscript.outline && isChapterRewriteRequest(instruction)
      ? requestedChapterNumber ?? pendingDraft?.number ?? manuscript.lastDraftedChapterNumber ?? null
      : null;
    const activeMode = continuationTask
      ? "draft"
      : rewriteTargetChapter !== null ? "draft" : automaticBookOutline ? "outline" : requestMode ?? inferMode(instruction, mode);
    if (automaticBookOutline) setMode("outline");
    const requestResponseLength = options?.responseLength
      ?? (activeMode !== "draft" && activeMode !== "outline" && responseLength === "default" && isNexusLMLongFormRequest(instruction) ? "long-form" : responseLength);
    const requestUsesBook = continuationTask || options?.forceBook
      ? true
      : options?.forceGeneral ? false : automaticBookOutline || (useBookContext && hasBookContext);
    if (continuationTask && !manuscript.outline) {
      setMessages((current) => [...current,
        { role: "user", content: displayInstruction },
        { role: "assistant", content: "The saved book outline is unavailable. Draft a new outline before continuing." },
      ]);
      setInput("");
      return;
    }
    let draftSelectedTranscript: { label: string; text: string } | null = null;
    const requestedSlotNumber = activeMode === "draft" ? explicitTranscriptSlotNumber(displayInstruction) : null;
    if (requestUsesBook && (activeMode === "draft" || continuationTask)) {
      if (requestedSlotNumber !== null) {
        draftSelectedTranscript = transcriptForExplicitSlot(transcripts, requestedSlotNumber);
        if (!draftSelectedTranscript) {
          setMessages((current) => [...current,
            { role: "user", content: displayInstruction },
            { role: "assistant", content: `Transcript slot ${requestedSlotNumber} is not available. Choose a slot from the Transcript slots list; I did not use the highlighted slot as a fallback.` },
          ]);
          setInput("");
          return;
        }
        setSelectedTranscriptLabel(draftSelectedTranscript.label);
      } else if (continuationTask?.transcriptLabel) {
        draftSelectedTranscript = transcripts.find((transcript) => transcript.label === continuationTask.transcriptLabel) ?? null;
        if (!draftSelectedTranscript) {
          setMessages((current) => [...current,
            { role: "user", content: displayInstruction },
            { role: "assistant", content: `The saved transcript slot "${continuationTask.transcriptLabel}" is no longer available. Choose a transcript slot and ask me to continue.` },
          ]);
          setInput("");
          return;
        }
      } else if (rewriteTargetChapter !== null && manuscript.outlineTranscriptLabels?.[rewriteTargetChapter - 1]) {
        const transcriptLabel = manuscript.outlineTranscriptLabels[rewriteTargetChapter - 1];
        draftSelectedTranscript = transcripts.find((transcript) => transcript.label === transcriptLabel) ?? null;
        if (!draftSelectedTranscript) {
          setMessages((current) => [...current,
            { role: "user", content: displayInstruction },
            { role: "assistant", content: `The transcript slot "${transcriptLabel}" for chapter ${rewriteTargetChapter} is no longer available. Restore that source slot before redrafting the chapter.` },
          ]);
          setInput("");
          return;
        }
      } else if (activeMode === "draft" && draftTranscriptScope === "selected") {
        draftSelectedTranscript = selectedTranscript;
      }
    }
    const requestTranscripts = draftSelectedTranscript ? [draftSelectedTranscript] : transcripts;
    const effectiveTranscriptScope = draftSelectedTranscript ? "selected" : "all";
    if (requestUsesBook && activeMode === "edit" && !manifest) {
      setMessages((current) => [...current,
        { role: "user", content: displayInstruction },
        { role: "assistant", content: "Load or finish a manuscript before requesting an edit." },
      ]);
      return;
    }
    if (requestUsesBook && attachments.length > 0 && !options?.forceGeneral && !continuationTask && !options?.forceBook && !saveBookCoverRequest) {
      setMessages((current) => [...current,
        { role: "user", content: displayInstruction },
        { role: "assistant", content: "These attached documents are ready for general chat. Switch Context to General to process them, or remove the attachments to continue with the book." },
      ]);
      return;
    }

    const userMessage = `${displayInstruction}\n\n[Mode: ${MODES[activeMode].label}] [Persona: ${PERSONAS[persona].label}]`;
    const retryBase = options?.retry && messages[messages.length - 1]?.role === "assistant"
      ? messages.slice(0, -1)
      : messages;
    const requestAttachments = options?.requestAttachments ?? attachments;
    const shouldProcessEntireDocument = options?.processEntireDocument ?? processEntireDocument;
    const nextMessages = options?.retry
      ? retryBase
      : [...messages, {
        role: "user" as const,
        content: displayInstruction,
        attachments: requestUsesBook ? undefined : requestAttachments.map(({ id, name }) => ({ id, name })),
      }];
    stickToBottomRef.current = true;
    setMessages(nextMessages);
    setInput("");
    setLoading(true);

    try {
      if (saveBookCoverRequest && manifest && selectedCoverHtml) {
        const res = await fetch("/api/ebook/nexuslm/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: instruction,
            mode: "cover",
            persona: PERSONAS[persona].label,
            agent,
            writingStyle,
            responseLength: requestResponseLength,
            llmTemperature: nexusLMTemperature,
            book: {
              title: manifest.bookTitle,
              subtitle: manifest.subtitle,
              authorName: manifest.authorName,
              chapters: manifest.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title })),
            },
            sourceCoverHtml: selectedCoverHtml,
            transcripts: [],
          }),
        });
        const json: unknown = await res.json();
        const parsed = z.object({
          answer: z.string().min(1),
          coverImageUrl: z.string().url(),
          coverHtml: z.string().min(1).max(1_000_000),
        }).safeParse(json);
        if (!res.ok || !parsed.success) {
          const error = z.object({ error: z.string() }).safeParse(json);
          throw new Error(error.success ? error.data.error : `Saving the selected cover failed (HTTP ${res.status}).`);
        }
        await onCoverGenerated(parsed.data.coverImageUrl, parsed.data.coverHtml);
        setMessages((current) => [...current, {
          role: "assistant",
          content: parsed.data.answer,
          coverImageUrl: parsed.data.coverImageUrl,
        }]);
        return;
      }

      if (coverRequest && manifest) {
        const res = await fetch("/api/ebook/nexuslm/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: instruction,
            mode: "cover",
            persona: PERSONAS[persona].label,
            agent,
            writingStyle,
            responseLength: requestResponseLength,
            llmTemperature: nexusLMTemperature,
            book: {
              title: manifest.bookTitle,
              subtitle: manifest.subtitle,
              authorName: manifest.authorName,
              chapters: manifest.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title })),
            },
            manuscript: {
              frontMatter: manifest.frontMatter,
              chapters: manifest.chapters,
              backMatter: manifest.backMatter ?? null,
            },
            ...(isBookCoverEditRequest(instruction) && coverHtml ? { previousCoverHtml: coverHtml } : {}),
            transcripts,
            history: compactHistory(nextMessages),
          }),
        });
        const json: unknown = await res.json();
        const parsed = z.object({
          answer: z.string().min(1),
          coverImageUrl: z.string().url(),
          coverHtml: z.string().min(1).max(1_000_000),
        }).safeParse(json);
        if (!res.ok || !parsed.success) {
          const error = z.object({ error: z.string() }).safeParse(json);
          throw new Error(error.success ? error.data.error : `Cover generation failed (HTTP ${res.status}).`);
        }
        await onCoverGenerated(parsed.data.coverImageUrl, parsed.data.coverHtml);
        setMessages((current) => [...current, {
          role: "assistant",
          content: parsed.data.answer,
          coverImageUrl: parsed.data.coverImageUrl,
        }]);
        return;
      }

      if (requestUsesBook && manifest && isAuditIntent(instruction)) {
        setAuditRepairStatuses({});
        const res = await fetch("/api/ebook/audit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ manifest }),
        });
        const json = await res.json() as BookAuditReport & { error?: string };
        if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
        setAuditReport(json);
        setAuditPanelCollapsed(false);
        setMessages((current) => [...current, { role: "assistant", content: formatAuditReport(json) }]);
        return;
      }

      if (!requestUsesBook) {
        const generalMode = activeMode === "socratic" || activeMode === "plan" ? activeMode : "ask";
        const requestAttachmentsSnapshot = requestAttachments.map((attachment) => ({ ...attachment }));
        setLastGeneralRequest({
          instruction,
          mode: generalMode,
          attachments: requestAttachmentsSnapshot,
          processEntireDocument: shouldProcessEntireDocument,
          responseLength: requestResponseLength,
        });
        setSources([]);
        setAttachmentError(null);
        await streamGeneralResponse(instruction, generalMode, nextMessages, requestAttachmentsSnapshot, shouldProcessEntireDocument, requestResponseLength, isHtmlDocumentRequest(instruction));
        return;
      }

      if (activeMode === "outline") {
        const outlineChapterRequest = parseOutlineChapterRequest(instruction, transcripts.length);
        const res = await fetch("/api/ebook/nexuslm/outline", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bookTitle: manifest?.bookTitle ?? pipelineSnapshot?.bookTitle ?? manuscript.title,
            subtitle: manifest?.subtitle ?? manuscript.subtitle,
            authorName: manifest?.authorName ?? manuscript.authorName,
            chapterCount: outlineChapterRequest.chapterCount,
            oneChapterPerSlot: outlineChapterRequest.oneChapterPerSlot,
            responseLength: requestResponseLength,
            conversationInstructions: compactUserInstructions(nextMessages),
            transcripts,
          }),
        });
        const json = await res.json() as { outline?: unknown; error?: string };
        if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
        const parsed = NexusLMBookOutlineSchema.safeParse(json.outline);
        if (!parsed.success) throw new Error("NexusLM returned an invalid book outline.");
        const completedChapterNumbers = [
          ...manuscript.chapters.map((chapter) => chapter.number),
          ...(manifest?.chapters.map((chapter) => chapter.number) ?? []),
        ];
        const outlineTranscriptLabels = outlineChapterRequest.oneChapterPerSlot
          ? transcripts.map((transcript) => transcript.label)
          : undefined;
        const nextChapter = parsed.data.chapters.find((chapter) => !completedChapterNumbers.includes(chapter.number));
        const nextContinuation = getNextOutlineContinuation(
          parsed.data,
          completedChapterNumbers,
          manuscript.frontMatterText,
          manuscript.backMatterText,
          nextChapter && outlineTranscriptLabels
            ? outlineTranscriptLabels[nextChapter.number - 1] ?? null
            : null,
        );
        const updatedManuscript: NexusLMManuscript = {
          ...manuscript,
          outline: parsed.data,
          outlineTranscriptLabels,
          outlineContinuation: nextContinuation ?? undefined,
          lastDraftedChapterNumber: undefined,
        };
        const followUp = nextContinuation
          ? `\n\nThe outline is saved in the manuscript workspace. Ready to write ${formatOutlineContinuation(nextContinuation, parsed.data)}? Reply “yes” to begin.`
          : "\n\nThe outline is saved; all of its items are already present in the manuscript.";
        const updatedMessages: Message[] = [...nextMessages, {
          role: "assistant",
          content: `${formatBookOutline(parsed.data)}${followUp}`,
          format: "markdown",
        }];
        setManuscript(updatedManuscript);
        setMessages(updatedMessages);
        await persistChatSnapshot(updatedMessages, updatedManuscript);
        setShowMobileContext(true);
        return;
      }

      if (continuationTask && continuationTask.kind !== "chapter") {
        if (!manuscript.outline) throw new Error("The saved book outline is unavailable.");
        const chapters = manuscriptChaptersForMatter(manuscript, manifest);
        const res = await fetch("/api/ebook/nexuslm/matter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: continuationTask.kind,
            bookTitle: manifest?.bookTitle ?? manuscript.title,
            authorName: manifest?.authorName ?? manuscript.authorName,
            outline: manuscript.outline,
            chapters,
            allQuotes: manifest?.allQuotes ?? [],
            conversationInstructions: compactUserInstructions(nextMessages),
            transcripts: requestTranscripts,
            responseLength: requestResponseLength,
          }),
        });
        const json = await res.json() as {
          content?: unknown;
          matter?: { kind?: unknown; fields?: unknown };
          error?: string;
        };
        if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
        if (typeof json.content !== "string" || !json.content.trim()) throw new Error("NexusLM returned empty book matter.");
        const content = sanitizeNexusLMText(json.content);
        const transcriptLabel = draftSelectedTranscript?.label ?? continuationTask.transcriptLabel ?? null;
        if (json.matter?.kind !== continuationTask.kind) throw new Error("NexusLM returned matter for the wrong manuscript section.");
        if (continuationTask.kind === "frontMatter") {
          const parsedFields = NexusLMFrontMatterFieldsSchema.safeParse(json.matter.fields);
          if (!parsedFields.success) throw new Error("NexusLM returned front matter that does not match the manuscript fields.");
          setPendingMatter({ kind: "frontMatter", content, fields: parsedFields.data, transcriptLabel });
        } else {
          const parsedFields = NexusLMBackMatterFieldsSchema.safeParse(json.matter.fields);
          if (!parsedFields.success) throw new Error("NexusLM returned back matter that does not match the manuscript fields.");
          setPendingMatter({ kind: "backMatter", content, fields: parsedFields.data, transcriptLabel });
        }
        const completedLabel = continuationTask.kind === "frontMatter" ? "Front matter" : "Back matter";
        setMessages((current) => [...current, {
          role: "assistant",
          content: `## ${completedLabel}\n\n${content}\n\nReview and add this matter to the book to continue.`,
          format: "markdown",
        }]);
        return;
      }

      if (activeMode === "draft") {
        const chapterNumber = requestedChapterNumber ?? rewriteTargetChapter ?? 0;
        if (!chapterNumber) {
          setMessages((current) => [...current, { role: "assistant", content: "Tell me which chapter number to draft, for example: Write chapter 4 from the manuscript." }]);
          return;
        }
        const res = await fetch("/api/ebook/nexuslm/draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instruction,
            chapterNumber,
            persona: PERSONAS[persona].label,
            agent,
            writingStyle,
            responseLength: requestResponseLength,
            llmTemperature: nexusLMTemperature,
            book: {
              title: manifest?.bookTitle ?? pipelineSnapshot?.bookTitle ?? "Untitled book",
              chapters: manuscript.outline?.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title }))
                ?? manifest?.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title }))
                ?? [],
              manuscriptChapter: manifest?.chapters.find((chapter) => chapter.number === chapterNumber) ?? null,
            },
            outline: manuscript.outline ?? null,
            conversationInstructions: compactUserInstructions(nextMessages),
            transcripts: requestTranscripts,
            transcriptScope: effectiveTranscriptScope,
            selectedTranscriptLabel: draftSelectedTranscript?.label ?? null,
          }),
        });
        const json = await res.json() as { chapter?: unknown; error?: string };
        if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
        const parsed = ChapterDraftSchema.safeParse(json.chapter);
        if (!parsed.success) throw new Error("NexusLM returned an invalid chapter draft.");
        const updatedManuscript = {
          ...manuscript,
          lastDraftedChapterNumber: chapterNumber,
          pendingDraft: parsed.data,
          pendingDraftSourceLabel: draftSelectedTranscript?.label ?? null,
        };
        const updatedMessages: Message[] = [...nextMessages, { role: "assistant", content: formatChapterDraft(parsed.data) }];
        setManuscript(updatedManuscript);
        setPendingDraft(parsed.data);
        setPendingDraftSourceLabel(draftSelectedTranscript?.label ?? null);
        setMessages(updatedMessages);
        void persistChatSnapshot(updatedMessages, updatedManuscript).catch((error) => {
          setAttachmentError(`Chapter draft is ready, but chat progress could not be saved: ${readableError(error)}`);
        });
        return;
      }

      if (activeMode !== "edit") {
        const res = await fetch("/api/ebook/nexuslm/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: instruction,
            mode: activeMode,
            persona: PERSONAS[persona].label,
            agent,
            writingStyle,
            responseLength: requestResponseLength,
            llmTemperature: nexusLMTemperature,
            book: { title: manifest?.bookTitle ?? pipelineSnapshot?.bookTitle ?? "Untitled book", chapters: manifest?.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title })) ?? [] },
            manuscript: manifest ? { frontMatter: manifest.frontMatter, chapters: manifest.chapters, backMatter: manifest.backMatter ?? null } : null,
            transcripts,
            history: compactHistory(nextMessages),
          }),
        });
        const json = await res.json() as { answer?: string; sources?: Source[]; error?: string };
        if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
        setSources(json.sources ?? []);
        const answer = sanitizeNexusLMText(json.answer ?? "NexusLM returned no answer.");
        setMessages((current) => [...current, { role: "assistant", content: answer }]);
        return;
      }

      const res = await fetch("/api/ebook/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          manifest,
          instruction: `${MODES[activeMode].prompt}\nPersona: ${PERSONAS[persona].description}\n\nUser request:\n${userMessage}`,
          history: compactHistory(nextMessages),
          conversationInstructions: compactUserInstructions(nextMessages),
          responseLength: requestResponseLength,
          llmTemperature: nexusLMTemperature,
          pipeline: pipelineSnapshot ?? undefined,
          manifestVersion: (manifest as Record<string, unknown>).__version as string | undefined,
          transcriptSources: transcripts,
          selectedTranscriptLabel: selectedTranscript?.label,
          dryRun: true,
        }),
      });
      const json = await res.json() as {
        manifest?: unknown;
        patch?: unknown;
        summary?: string;
        confidence?: "high" | "medium" | "low";
        error?: string;
        clarificationNeeded?: string;
        needsClarification?: boolean;
        noChanges?: boolean;
        manifestVersion?: string;
        libraryPatch?: LibraryPatch;
      };
      if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
      if (json.needsClarification && json.clarificationNeeded) {
      setMessages((current) => [...current, { role: "assistant", content: sanitizeNexusLMText(json.clarificationNeeded!) }]);
        return;
      }

      if (activeMode === "edit") {
        const editManifest = manifest;
        if (!editManifest) throw new Error("Load a manuscript before requesting an edit.");
        if (!json.patch || !json.summary) throw new Error("NexusLM returned no editable proposal.");
        const parsed = EbookManifestSchema.safeParse(json.manifest);
        if (!parsed.success) throw new Error("NexusLM returned an invalid editable proposal.");
        const changes = buildManifestChangeEntries(editManifest, parsed.data);
        if (changes.length === 0) {
          setMessages((current) => [...current, { role: "assistant", content: "NexusLM generated no reviewable manuscript changes." }]);
          return;
        }
        setPendingEdit({
          instruction,
          summary: json.summary,
          confidence: json.confidence,
          scope: isChapterWideEdit(instruction) ? "chapter" : "focused",
          transcriptLabel: selectedTranscript?.label,
          baseManifest: editManifest,
          proposedManifest: parsed.data,
          changes,
          selectedPaths: changes.map((change) => change.path),
          manifestVersion: json.manifestVersion ?? "",
          libraryPatch: json.libraryPatch,
        });
        setMessages((current) => [...current, {
          role: "assistant",
          content: sanitizeNexusLMText(`Proposal ready for review: ${json.summary}\n\n${changes.length} change${changes.length === 1 ? "" : "s"} are waiting for your approval.`),
        }]);
        return;
      }

      setMessages((current) => [...current, {
        role: "assistant",
        content: sanitizeNexusLMText(json.summary ?? (json.noChanges ? "No manuscript changes were applied." : "NexusLM completed the request.")),
      }]);
    } catch (error) {
      setMessages((current) => [...current, { role: "assistant", content: readableError(error) }]);
    } finally {
      setLoading(false);
    }
  }

  function addPendingDraft() {
    if (!pendingDraft) return;
    const baseManifest: EbookManifest = manifest ?? {
      jobId: conversationKey,
      bookTitle: pipelineSnapshot?.bookTitle ?? "Untitled book",
      subtitle: "",
      authorName: "the Author",
      frontMatter: {
        preface: "",
        introduction: "",
        conclusion: "",
        aboutAuthor: null,
        resourcesList: [],
        scriptureIndex: [],
      },
      chapters: [],
      totalWordCount: 0,
      allQuotes: [],
      generatedAt: new Date().toISOString(),
      selectedTemplate: "devotional",
      printSpec: {
        trimSize: "6x9",
        runningHeaders: true,
        bleed: false,
        cropMarks: false,
        editableProof: false,
        folioStyle: "center",
        frontMatterNumbering: "arabic",
        sectionOrnament: "rule",
        bodyTextAlign: "template",
        bodyFontFamily: "template",
        fontSizeScale: 1,
      },
    };
    const chapters: EbookManifest["chapters"] = baseManifest.chapters.some((chapter) => chapter.number === pendingDraft.number)
      ? baseManifest.chapters.map((chapter) => chapter.number === pendingDraft.number ? pendingDraft : chapter)
      : [...baseManifest.chapters, pendingDraft].sort((a, b) => a.number - b.number);
    const totalWordCount = chapters.reduce((sum, chapter) => sum + (chapter.totalWordCount ?? 0), 0);
    const now = new Date().toISOString();
    const manuscriptChapter: ManuscriptChapter = {
      id: manuscript.chapters.find((chapter) => chapter.number === pendingDraft.number)?.id
        ?? `nexuslm-chapter-${Date.now()}-${pendingDraft.number}`,
      number: pendingDraft.number,
      title: pendingDraft.title,
      content: formatChapterDraft(pendingDraft),
      createdAt: manuscript.chapters.find((chapter) => chapter.number === pendingDraft.number)?.createdAt ?? now,
      updatedAt: now,
    };
    const manuscriptChapters = [
      ...manuscript.chapters.filter((chapter) => chapter.number !== pendingDraft.number),
      manuscriptChapter,
    ].sort((left, right) => left.number - right.number);
    const completedChapterNumbers = [
      ...chapters.map((chapter) => chapter.number),
      ...manuscriptChapters.map((chapter) => chapter.number),
    ];
    const nextOutlinedChapter = manuscript.outline?.chapters.find((chapter) => !completedChapterNumbers.includes(chapter.number));
    const nextContinuation = manuscript.outline
      ? getNextOutlineContinuation(
        manuscript.outline,
        completedChapterNumbers,
        manuscript.frontMatterText,
        manuscript.backMatterText,
        nextOutlinedChapter && manuscript.outlineTranscriptLabels
          ? manuscript.outlineTranscriptLabels[nextOutlinedChapter.number - 1] ?? null
          : null,
      )
      : null;
    onManifestChange({ ...baseManifest, chapters, totalWordCount }, `Chapter ${pendingDraft.number} added to the manuscript.`);
    const updatedManuscript: NexusLMManuscript = {
      ...manuscript,
      chapters: manuscriptChapters,
      outlineContinuation: nextContinuation ?? undefined,
      pendingDraft: undefined,
      pendingDraftSourceLabel: undefined,
    };
    const followUp = manuscript.outline
      ? nextContinuation
        ? ` Would you like me to write ${formatOutlineContinuation(nextContinuation, manuscript.outline)} next? Reply “yes” to continue.`
        : " All chapters and outlined front and back matter are complete."
      : "";
    const updatedMessages: Message[] = [...messages, {
      role: "assistant",
      content: `Chapter ${pendingDraft.number} added to the manuscript.${followUp}`,
    }];
    setManuscript(updatedManuscript);
    setMessages(updatedMessages);
    setPendingDraft(null);
    setPendingDraftSourceLabel(null);
    void persistChatSnapshot(updatedMessages, updatedManuscript).catch((error) => {
      setAttachmentError(`Chapter was added, but chat progress could not be saved: ${readableError(error)}`);
    });
  }

  function discardPendingDraft(): void {
    if (!pendingDraft) return;
    const updatedManuscript: NexusLMManuscript = {
      ...manuscript,
      pendingDraft: undefined,
      pendingDraftSourceLabel: undefined,
    };
    setPendingDraft(null);
    setPendingDraftSourceLabel(null);
    setManuscript(updatedManuscript);
    void persistChatSnapshot(messages, updatedManuscript).catch((error) => {
      setAttachmentError(`Draft was discarded, but chat progress could not be saved: ${readableError(error)}`);
    });
  }

  function addPendingMatter() {
    if (!pendingMatter || !manuscript.outline) return;
    try {
      const baseManifest = manifest ?? createEmptyManifest(conversationKey, pipelineSnapshot);
      const nextManifest = pendingMatter.kind === "frontMatter"
        ? {
          ...baseManifest,
          frontMatter: {
            ...applyNexusLMFrontMatter(
              baseManifest.frontMatter,
              pendingMatter.fields,
            ),
          },
        }
        : {
          ...baseManifest,
          backMatter: applyNexusLMBackMatter(
            baseManifest.backMatter,
            pendingMatter.fields,
          ),
        };
      const parsedManifest = EbookManifestSchema.safeParse(nextManifest);
      if (!parsedManifest.success) {
        setAttachmentError("The generated matter could not be added because the book data was invalid.");
        return;
      }

      const frontMatterText = pendingMatter.kind === "frontMatter" ? pendingMatter.content : manuscript.frontMatterText ?? "";
      const backMatterText = pendingMatter.kind === "backMatter" ? pendingMatter.content : manuscript.backMatterText ?? "";
      const completedChapterNumbers = [
        ...manuscript.chapters.map((chapter) => chapter.number),
        ...parsedManifest.data.chapters.map((chapter) => chapter.number),
      ];
      const nextContinuation = getNextOutlineContinuation(
        manuscript.outline,
        completedChapterNumbers,
        frontMatterText,
        backMatterText,
        manuscript.outlineContinuation?.kind === "chapter" && manuscript.outlineTranscriptLabels
          ? manuscript.outlineTranscriptLabels[manuscript.outlineContinuation.chapterNumber - 1] ?? null
          : null,
      );
      const updatedManuscript: NexusLMManuscript = {
        ...manuscript,
        frontMatterText,
        backMatterText,
        outlineContinuation: nextContinuation ?? undefined,
      };
      onManifestChange(
        parsedManifest.data,
        `${pendingMatter.kind === "frontMatter" ? "Front" : "Back"} matter added to the book.`,
      );
      const followUp = nextContinuation
        ? ` ${formatOutlineContinuation(nextContinuation, manuscript.outline)} is next. Reply “yes” to continue.`
        : " All chapters and outlined front and back matter are complete.";
      const updatedMessages: Message[] = [...messages, {
        role: "assistant",
        content: `${pendingMatter.kind === "frontMatter" ? "Front" : "Back"} matter added to the book.${followUp}`,
      }];
      setManuscript(updatedManuscript);
      setMessages(updatedMessages);
      setPendingMatter(null);
      setAttachmentError(null);
      void persistChatSnapshot(updatedMessages, updatedManuscript).catch((error) => {
        setAttachmentError(`Matter was added, but chat progress could not be saved: ${readableError(error)}`);
      });
    } catch (error) {
      setAttachmentError(`Generated matter could not be mapped to the manuscript fields: ${readableError(error)}`);
    }
  }

  function togglePendingPath(path: string): void {
    setPendingEdit((current) => {
      if (!current) return current;
      const selectedPaths = current.selectedPaths.includes(path)
        ? current.selectedPaths.filter((selectedPath) => selectedPath !== path)
        : [...current.selectedPaths, path];
      return { ...current, selectedPaths };
    });
  }

  async function proposeAuditRepair(findingKey: string, findingTitle: string): Promise<void> {
    if (!manifest || !auditReport || loading) return;
    setAuditRepairStatuses((current) => ({ ...current, [findingKey]: "preparing" }));
    setLoading(true);
    try {
      const base = EbookManifestSchema.safeParse(manifest);
      if (!base.success) throw new Error("The current manuscript is invalid and cannot be repaired.");
      const baseManifest = base.data;
      const res = await fetch("/api/ebook/apply-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          manifest: baseManifest,
          report: auditReport,
          appliedKeys: [findingKey],
          voiceDNA: manifest.voiceDNA ?? null,
        }),
      });
      const json = await res.json() as {
        proposedChapters?: unknown;
        proposedFrontMatter?: unknown;
        proposedBackMatter?: unknown;
        manifestVersion?: string;
        error?: string;
      };
      if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
      if (!json.manifestVersion) throw new Error("The audit proposal did not include a manuscript version.");
      const parsed = EbookManifestSchema.safeParse({
        ...baseManifest,
        chapters: json.proposedChapters,
        frontMatter: json.proposedFrontMatter,
        backMatter: json.proposedBackMatter,
      });
      if (!parsed.success) throw new Error("The audit returned an invalid proposed manuscript.");
      const changes = buildManifestChangeEntries(baseManifest, parsed.data);
      if (changes.length === 0) {
        setAuditRepairStatuses((current) => ({ ...current, [findingKey]: "no-change" }));
        setMessages((current) => [...current, {
          role: "assistant",
          content: `No safe manuscript change could be prepared for “${findingTitle}”. The finding remains unchanged.`,
        }]);
        return;
      }

      const instruction = `Apply exact audit repair for finding ${findingKey}: ${findingTitle}`;
      setPendingEdit({
        instruction,
        summary: `Review proposed audit repair: ${findingTitle}`,
        confidence: "high",
        scope: "focused",
        transcriptLabel: selectedTranscript?.label,
        baseManifest,
        proposedManifest: parsed.data,
        changes,
        selectedPaths: changes.map((change) => change.path),
        manifestVersion: json.manifestVersion,
        auditFindingKey: findingKey,
      });
      setAuditRepairStatuses((current) => ({ ...current, [findingKey]: "proposed" }));
      setMessages((current) => [...current, {
        role: "assistant",
        content: `An exact repair proposal for “${findingTitle}” is ready. Review the before/after changes below and apply the selected change to update the manuscript.`,
      }]);
    } catch (error) {
      setAuditRepairStatuses((current) => ({ ...current, [findingKey]: "error" }));
      setMessages((current) => [...current, { role: "assistant", content: readableError(error) }]);
    } finally {
      setLoading(false);
    }
  }

  function auditRepairButton(findingKey: string, findingTitle: string, toneClass: string): ReactNode {
    const status = auditRepairStatuses[findingKey];
    const label = status === "applied"
      ? "✓ Applied to manuscript"
      : status === "preparing"
        ? "Preparing exact fix…"
        : status === "proposed"
          ? "Proposal ready — review below"
          : status === "no-change"
            ? "No safe change — retry"
            : status === "error"
              ? "Retry exact fix"
              : "Propose exact fix";
    return (
      <button
        type="button"
        onClick={() => void proposeAuditRepair(findingKey, findingTitle)}
        disabled={loading || status === "preparing" || status === "proposed" || status === "applied"}
        aria-live="polite"
        className={`mt-2 min-h-12 rounded-xl px-3 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-70 ${toneClass}`}
      >
        {label}
      </button>
    );
  }

  async function applyPendingEdit(paths = pendingEdit?.selectedPaths ?? []): Promise<void> {
    if (!manifest || !pendingEdit || paths.length === 0 || loading) return;
    const auditFindingKey = pendingEdit.auditFindingKey;
    if (buildManifestChangeEntries(pendingEdit.baseManifest, manifest).length > 0) {
      if (auditFindingKey) setAuditRepairStatuses((current) => ({ ...current, [auditFindingKey]: "error" }));
      setPendingEdit(null);
      setMessages((current) => [...current, {
        role: "assistant",
        content: "Edit conflict: the manuscript changed while this proposal was open. Generate a new NexusLM preview.",
      }]);
      return;
    }
    setLoading(true);
    try {
      const summary = `Applied ${paths.length} of ${pendingEdit.changes.length} approved changes: ${pendingEdit.summary}`;
      const res = await fetch("/api/ebook/changes/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          manifest: pendingEdit.baseManifest,
          proposedManifest: pendingEdit.proposedManifest,
          selectedPaths: paths,
          manifestVersion: pendingEdit.manifestVersion,
          instruction: pendingEdit.instruction,
          summary,
        }),
      });
      const json = await res.json() as { manifest?: unknown; summary?: string; error?: string; manifestVersion?: string };
      if (res.status === 409) {
        if (auditFindingKey) setAuditRepairStatuses((current) => ({ ...current, [auditFindingKey]: "error" }));
        setMessages((current) => [...current, {
          role: "assistant",
          content: "Edit conflict: the manuscript changed while this proposal was open. Generate a new NexusLM preview.",
        }]);
        setPendingEdit(null);
        return;
      }
      if (!res.ok || json.error) throw new Error(json.error ?? `Request failed (${res.status})`);
      const parsed = EbookManifestSchema.safeParse(json.manifest);
      if (!parsed.success) throw new Error("NexusLM returned an invalid manuscript.");

      const snapshot: EbookUndoSnapshot = {
        timestamp: new Date().toISOString(),
        instruction: pendingEdit.instruction,
        summary,
        manifest: pendingEdit.baseManifest,
      };
      saveEbookUndoSnapshot(manifest.jobId, snapshot);
      const nextManifest = json.manifestVersion ? { ...parsed.data, __version: json.manifestVersion } : parsed.data;
      onManifestChange(nextManifest as EbookManifest, json.summary ?? "Manuscript updated.");
      setUndoSnapshot(snapshot);
      if (auditFindingKey) setAuditRepairStatuses((current) => ({ ...current, [auditFindingKey]: "applied" }));

      if (pendingEdit.libraryPatch) {
        const catalogRes = await fetch("/api/ebook/publish", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pendingEdit.libraryPatch),
        });
        if (!catalogRes.ok) {
          setMessages((current) => [...current, {
            role: "assistant",
            content: "The manuscript was updated, but published catalog metadata could not be synced.",
          }]);
        }
      }

      setMessages((current) => [...current, { role: "assistant", content: sanitizeNexusLMText(json.summary ?? summary) }]);
      setPendingEdit(null);
    } catch (error) {
      setMessages((current) => [...current, { role: "assistant", content: readableError(error) }]);
    } finally {
      setLoading(false);
    }
  }

  function rejectPendingEdit(): void {
    const findingKey = pendingEdit?.auditFindingKey;
    if (findingKey) {
      setAuditRepairStatuses((current) => {
        const next = { ...current };
        delete next[findingKey];
        return next;
      });
    }
    setPendingEdit(null);
  }

  function undoLastEdit(): void {
    if (!manifest || !undoSnapshot) return;
    onManifestChange(undoSnapshot.manifest, `Undid: ${undoSnapshot.summary}`);
    clearEbookUndoSnapshot(manifest.jobId);
    setUndoSnapshot(null);
    setMessages((current) => [...current, { role: "assistant", content: `Undid the last approved NexusLM change: ${undoSnapshot.summary}` }]);
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-shell-950 lg:flex-row">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col border-b border-slate-800 lg:border-b-0 lg:border-r" aria-label="NexusLM conversation">
        <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-3 sm:px-4">
          <p className="hidden text-xs font-semibold uppercase tracking-widest text-slate-500 sm:block">NexusLM conversation</p>
          <div className="flex items-center gap-2">
            {manuscript.outline && (
              <button
                type="button"
                onClick={() => setShowOutline(true)}
                className="min-h-12 rounded-xl border border-violet-300/40 px-3 text-xs font-semibold text-violet-100"
              >
                Book outline · {manuscript.outline.chapters.length}
              </button>
            )}
            <button type="button" onClick={() => void clearConversation()} className="min-h-12 px-2 text-xs font-semibold text-slate-500 lg:hidden">Clear</button>
            <button type="button" onClick={() => setShowMobileContext((current) => !current)} className="min-h-12 px-2 text-xs font-semibold text-cyan-300 lg:hidden">
              {showMobileContext ? "Hide workspace" : "Workspace"}
            </button>
          </div>
        </div>
        {showOutline && manuscript.outline && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-3 pb-20 lg:p-8" role="presentation">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="nexuslm-outline-dialog-title"
              className="flex max-h-[calc(100dvh-6rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-violet-300/40 bg-shell-950 shadow-2xl lg:max-h-[85dvh]"
            >
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 p-4">
                <div>
                  <h2 id="nexuslm-outline-dialog-title" className="text-sm font-bold text-violet-100">{manuscript.outline.bookTitle}</h2>
                  <p className="mt-1 text-xs text-slate-400">Saved book outline · {manuscript.outline.chapters.length} chapters</p>
                </div>
                <button type="button" onClick={() => setShowOutline(false)} className="min-h-12 min-w-12 rounded-xl border border-slate-700 text-sm font-semibold text-slate-200">
                  Close
                </button>
              </header>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" style={{ WebkitOverflowScrolling: "touch" }}>
                <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Core thesis</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-300">{manuscript.outline.coreThesis}</p>
                  <p className="mt-3 text-xs leading-5 text-slate-400">Target reader: {manuscript.outline.targetReader}</p>
                </section>
                {manuscript.outline.chapters.map((chapter) => (
                  <section key={chapter.number} className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-slate-100">Chapter {chapter.number}: {chapter.title}</h3>
                        <p className="mt-1 text-xs leading-5 text-slate-400">{chapter.purpose}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowOutline(false);
                          void send(`Rewrite chapter ${chapter.number} from its outlined purpose using its assigned transcript source. Replace the previous draft with a complete, well-developed chapter.`, "draft", "all", { forceBook: true });
                        }}
                        disabled={loading}
                        className="min-h-12 rounded-xl border border-violet-300/40 px-3 text-xs font-semibold text-violet-100 disabled:opacity-40"
                      >
                        Draft / rewrite
                      </button>
                    </div>
                    <ol className="mt-3 list-decimal space-y-2 pl-5">
                      {chapter.sections.map((section) => (
                        <li key={section.heading} className="text-xs leading-5 text-slate-300">
                          <span className="font-semibold text-violet-200">{section.heading}{section.targetWordCount > 0 ? ` (~${section.targetWordCount} words)` : ""}:</span> {section.purpose}
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
                <section className="grid gap-3 lg:grid-cols-2">
                  <div className="rounded-xl border border-slate-800 p-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Front matter · after chapters</h3>
                    {manuscript.outline.frontMatter.map((item) => <p key={item.title} className="mt-2 text-xs leading-5 text-slate-400">{item.title}: {item.purpose}</p>)}
                  </div>
                  <div className="rounded-xl border border-slate-800 p-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Back matter · after chapters</h3>
                    {manuscript.outline.backMatter.map((item) => <p key={item.title} className="mt-2 text-xs leading-5 text-slate-400">{item.title}: {item.purpose}</p>)}
                  </div>
                </section>
              </div>
              {manuscript.outlineContinuation && !pendingDraft && !pendingMatter && (
                <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 p-4">
                  <p className="text-xs text-slate-300">Next: {formatOutlineContinuation(manuscript.outlineContinuation, manuscript.outline)}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowOutline(false);
                      void send("yes");
                    }}
                    disabled={loading}
                    className="min-h-12 rounded-xl bg-violet-300 px-4 text-xs font-bold text-slate-950 disabled:opacity-40"
                  >
                    Continue outline
                  </button>
                </footer>
              )}
            </section>
          </div>
        )}
        <div
          ref={scrollRef}
          onScroll={handleConversationScroll}
          aria-busy={loading}
          className="relative min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-8 lg:py-7"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-5">
            {coverHtml && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-4 py-3">
                <p className="text-sm text-slate-300">Editable HTML cover saved with this book.</p>
                <button
                  type="button"
                  onClick={() => downloadBlob(
                    new Blob([coverHtml], { type: "text/html;charset=utf-8" }),
                    `${safeNexusLMFilename(manifest?.bookTitle || "book")}-cover.html`,
                  )}
                  className="min-h-12 rounded-lg border border-cyan-400/40 px-4 text-sm font-semibold text-cyan-200"
                >
                  Download HTML
                </button>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={`${message.role}-${index}`} className={message.role === "user"
                ? "max-w-[88%] self-end rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm leading-6 text-cyan-50"
                : message.role === "system"
                  ? "rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 text-sm leading-6 text-slate-400"
                  : "rounded-xl border border-slate-800 bg-slate-950/50 px-5 py-5 text-sm leading-7 shadow-[0_12px_40px_rgba(0,0,0,0.14)]"}>
                {message.role === "user" ? (
                  <>
                    <p className="whitespace-pre-wrap">{message.content}</p>
                    {message.attachments && message.attachments.length > 0 && (
                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        {message.attachments.map((attachment) => (
                          <button
                            key={attachment.id}
                            type="button"
                            onClick={() => openAttachmentPreview(attachment.id)}
                            className="min-h-12 max-w-full rounded-lg border border-cyan-500/30 px-3 text-[11px] font-semibold text-cyan-200"
                          >
                            {attachment.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setInput(message.content);
                          inputRef.current?.focus();
                        }}
                        className="min-h-12 rounded-lg border border-cyan-500/30 px-3 text-[11px] font-semibold text-cyan-200"
                      >
                        Edit
                      </button>
                    </div>
                  </>
                ) : message.role === "assistant" ? (
                  <>
                    {renderAssistantContent(message.content, message.format === "markdown", openGeneratedHtmlPreview)}
                    {message.coverImageUrl && (
                      <a href={message.coverImageUrl} target="_blank" rel="noreferrer" className="mt-4 block w-fit">
                        <img
                          src={message.coverImageUrl}
                          alt={`${manifest?.bookTitle ?? "Generated book"} cover`}
                          className="aspect-[2/3] w-40 rounded-lg border border-slate-700 object-cover shadow-xl sm:w-48"
                        />
                        <span className="mt-2 block text-xs text-cyan-200">Open full-size cover</span>
                      </a>
                    )}
                    {message.content.trim() && (
                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => addResponseAsChapter(message.content)}
                          disabled={loading}
                          className="min-h-12 rounded-lg border border-cyan-400/40 px-3 text-[11px] font-semibold text-cyan-200 disabled:opacity-40"
                        >
                          Add as chapter to Ebook Studio
                        </button>
                        {responseDownloadFormats(message.content).map((format) => (
                          <button
                            key={format}
                            type="button"
                            onClick={() => void downloadChatArtifact(message.content, format)}
                            disabled={exportingArtifact !== null}
                            className="min-h-12 rounded-lg border border-emerald-400/40 px-3 text-[11px] font-semibold text-emerald-200 disabled:opacity-40"
                          >
                            {exportingArtifact === format ? "Preparing..." : `Download ${artifactButtonLabel(format)}`}
                          </button>
                        ))}
                        {extractGeneratedHtml(message.content) && (
                          <button
                            type="button"
                            onClick={() => {
                              const html = extractGeneratedHtml(message.content);
                              if (html) openGeneratedHtmlPreview(html);
                            }}
                            className="min-h-12 rounded-lg border border-violet-400/40 px-3 text-[11px] font-semibold text-violet-200"
                          >
                            Preview design
                          </button>
                        )}
                        <CopyMessageButton content={message.content} />
                      </div>
                    )}
                  </>
                ) : message.content}
              </div>
            ))}
            {loading && (
              <div className="text-sm text-slate-500" role="status" aria-live="polite">
                {processEntireDocument ? "NexusLM is reading every document section..." : "NexusLM is thinking..."}
              </div>
            )}
          </div>
          {showScrollToLatest && (
            <button
              type="button"
              onClick={scrollToLatest}
              className="absolute bottom-4 right-4 z-10 flex min-h-12 min-w-12 items-center justify-center rounded-full border border-cyan-400/50 bg-slate-900/95 text-cyan-200 shadow-lg backdrop-blur-sm lg:right-8"
              aria-label="Jump to latest message"
              title="Jump to latest message"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-none stroke-current stroke-2">
                <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>

        <div className="shrink-0 bg-shell-950 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2 lg:px-8 lg:pb-5 lg:pt-3">
          <div className="mx-auto max-w-6xl">
            {undoSnapshot && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-amber-300">Last approved edit</p>
                  <p className="mt-1 text-xs leading-5 text-amber-100">{undoSnapshot.summary}</p>
                </div>
                <button type="button" onClick={undoLastEdit} disabled={loading} className="min-h-12 rounded-xl border border-amber-400/40 px-4 text-sm font-bold text-amber-200 disabled:opacity-40">
                  Undo
                </button>
              </div>
            )}
            {pendingDraft && (
              <div className="mb-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-4">
                <p className="text-xs font-bold uppercase tracking-widest text-cyan-300">Chapter draft ready</p>
                <p className="mt-2 text-sm leading-6 text-cyan-50">Chapter {pendingDraft.number}: {pendingDraft.title}</p>
                <p className="mt-1 text-xs text-cyan-200/70">Review the complete draft in the conversation, then add this version. After it is added, NexusLM will ask whether to write the next outlined item.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={addPendingDraft} disabled={loading} className="min-h-12 rounded-xl bg-cyan-300 px-4 text-sm font-bold text-slate-950 disabled:opacity-40">Add to manuscript</button>
                  <button type="button" onClick={discardPendingDraft} disabled={loading} className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-300 disabled:opacity-40">Discard draft</button>
                </div>
              </div>
            )}
            {pendingMatter && (
              <div className="mb-3 rounded-2xl border border-violet-400/30 bg-violet-950/30 p-4">
                <p className="text-xs font-bold uppercase tracking-widest text-violet-200">
                  {pendingMatter.kind === "frontMatter" ? "Front matter ready" : "Back matter ready"}
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-300">
                  Review it in the conversation, then add it to the book. It will appear in the book's {pendingMatter.kind === "frontMatter" ? "front matter" : "back matter"} and exports.
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={addPendingMatter} disabled={loading} className="min-h-12 rounded-xl bg-violet-300 px-4 text-sm font-bold text-slate-950 disabled:opacity-40">
                    Add to book
                  </button>
                  <button type="button" onClick={() => setPendingMatter(null)} disabled={loading} className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-300 disabled:opacity-40">
                    Discard
                  </button>
                </div>
              </div>
            )}
            {pendingEdit && (
              <div className="mb-3 max-h-[50dvh] overflow-y-auto rounded-2xl border border-cyan-500/30 bg-cyan-950/20 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-cyan-300">NexusLM change preview</p>
                    <p className="mt-2 text-sm leading-6 text-cyan-50">{pendingEdit.summary}</p>
                    <p className="mt-2 text-xs text-cyan-200/70">
                      {pendingEdit.changes.length} change{pendingEdit.changes.length === 1 ? "" : "s"} · Confidence: {pendingEdit.confidence ?? "high"}
                    </p>
                  </div>
                  <button type="button" onClick={() => setShowProposalDiff((current) => !current)} className="min-h-12 shrink-0 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-300">
                    {showProposalDiff ? "Hide diff" : "View diff"}
                  </button>
                </div>
                <div className="mt-3 space-y-2">
                  {pendingEdit.changes.map((change) => {
                    const selected = pendingEdit.selectedPaths.includes(change.path);
                    return (
                      <label key={change.path} className={`block rounded-xl border px-3 py-2 ${selected ? "border-cyan-500/40 bg-slate-900/80" : "border-slate-800 bg-slate-950/40 opacity-70"}`}>
                        <span className="flex items-start gap-3">
                          <input type="checkbox" checked={selected} onChange={() => togglePendingPath(change.path)} className="mt-1 h-6 w-6 shrink-0 accent-cyan-400" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold text-slate-200">{change.label}</span>
                            {showProposalDiff && (
                              <span className="mt-2 block space-y-2">
                                <span className="block overflow-x-auto rounded-lg border border-rose-500/20 bg-rose-950/20 p-2 text-[11px] leading-relaxed text-rose-200">
                                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-rose-400">Before</span>
                                  <span className="whitespace-pre-wrap">{change.before}</span>
                                </span>
                                <span className="block overflow-x-auto rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-2 text-[11px] leading-relaxed text-emerald-200">
                                  <span className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-emerald-400">After</span>
                                  <span className="whitespace-pre-wrap">{change.after}</span>
                                </span>
                              </span>
                            )}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void applyPendingEdit()} disabled={loading || pendingEdit.selectedPaths.length === 0} className="min-h-12 rounded-xl bg-cyan-300 px-4 text-sm font-bold text-slate-950 disabled:opacity-40">
                    Apply selected ({pendingEdit.selectedPaths.length})
                  </button>
                  <button type="button" onClick={() => void applyPendingEdit(pendingEdit.changes.map((change) => change.path))} disabled={loading} className="min-h-12 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 text-sm font-bold text-emerald-200 disabled:opacity-40">
                    Apply all
                  </button>
                  <button type="button" onClick={rejectPendingEdit} disabled={loading} className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-300 disabled:opacity-40">
                    Reject
                  </button>
                </div>
              </div>
            )}
            {auditReport && (
              <div className={`mb-3 rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4 ${auditPanelCollapsed ? "" : "max-h-[45dvh] overflow-y-auto"}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">NexusLM audit findings</p>
                    {!auditPanelCollapsed && (
                      <p className="mt-1 text-xs text-emerald-100/70">Select a finding to send a focused repair request through the preview workflow.</p>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => setAuditPanelCollapsed((collapsed) => !collapsed)}
                      aria-expanded={!auditPanelCollapsed}
                      aria-controls="nexuslm-audit-findings"
                      className="min-h-12 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-300"
                    >
                      {auditPanelCollapsed ? "Expand" : "Collapse"}
                    </button>
                    <button type="button" onClick={() => setAuditReport(null)} className="min-h-12 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-300">
                      Dismiss
                    </button>
                  </div>
                </div>
                {!auditPanelCollapsed && <div id="nexuslm-audit-findings" className="mt-3 space-y-2">
                  {auditReport.conceptDuplicates.map((duplicate, index) => (
                    <div key={`duplicate-${index}`} className="rounded-xl border border-rose-500/25 bg-rose-950/20 p-3">
                      <p className="text-xs font-semibold text-rose-200">{duplicate.title}</p>
                      <p className="mt-1 text-[11px] text-slate-400">{duplicate.locations.map((location) => location.location).join(" · ")}</p>
                      <p className="mt-2 text-xs text-slate-300">{duplicate.description}</p>
                      <p className="mt-2 text-xs text-emerald-200">Recommendation: {duplicate.recommendation}</p>
                      {auditRepairButton(`c-${index}`, duplicate.title, "bg-rose-400/15 text-rose-200")}
                    </div>
                  ))}
                  {auditReport.similarPairs.map((pair, index) => (
                    <div key={`similar-${index}`} className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3">
                      <p className="text-xs font-semibold text-amber-200">Similar sections · {Math.round(pair.similarity * 100)}%</p>
                      <p className="mt-1 text-[11px] text-slate-400">{pair.locationA} · {pair.locationB}</p>
                      <p className="mt-2 text-xs text-slate-400">{pair.excerptA}</p>
                      <p className="mt-1 text-xs text-slate-400">{pair.excerptB}</p>
                      {auditRepairButton(`p-${index}`, `${pair.locationA} and ${pair.locationB}`, "bg-amber-400/15 text-amber-200")}
                    </div>
                  ))}
                  {auditReport.repetitions.map((repetition, index) => (
                    <div key={`repetition-${index}`} className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-3">
                      <p className="text-xs font-semibold text-cyan-200">Repeated phrase · “{repetition.phrase}” ×{repetition.count}</p>
                      {repetition.reason && <p className="mt-1 text-xs text-slate-400">{repetition.reason}</p>}
                      {repetition.occurrences.map((occurrence, occurrenceIndex) => (
                        <p key={occurrenceIndex} className="mt-1 text-xs text-slate-400">{occurrence.location}: {occurrence.context}</p>
                      ))}
                      {auditRepairButton(`r-${index}`, `Repeated phrase “${repetition.phrase}”`, "bg-cyan-400/15 text-cyan-200")}
                    </div>
                  ))}
                  {auditReport.overusedWords.map((word, index) => (
                    <div key={`word-${index}`} className="rounded-xl border border-violet-500/25 bg-violet-950/20 p-3">
                      <p className="text-xs font-semibold text-violet-200">Overused word · “{word.word}” ×{word.count}</p>
                      <p className="mt-1 text-xs text-slate-400">Try: {word.alternatives.join(" · ") || "context-specific alternatives"}</p>
                      {auditRepairButton(`w-${index}`, `Overused word “${word.word}”`, "bg-violet-400/15 text-violet-200")}
                    </div>
                  ))}
                  {auditReport.contradictions.map((issue, index) => (
                    <div key={`contradiction-${index}`} className="rounded-xl border border-red-500/25 bg-red-950/20 p-3">
                      <p className="text-xs font-semibold text-red-200">{issue.type} contradiction · {issue.severity}</p>
                      <p className="mt-1 text-xs text-slate-300">{issue.description}</p>
                      <p className="mt-1 text-xs text-slate-400">{issue.locationA} · {issue.excerptA}</p>
                      <p className="mt-1 text-xs text-slate-400">{issue.locationB} · {issue.excerptB}</p>
                      <p className="mt-1 text-xs text-emerald-200">Recommendation: {issue.recommendation}</p>
                      {auditRepairButton(`d-${index}`, issue.description, "bg-red-400/15 text-red-200")}
                    </div>
                  ))}
                  {auditReport.scriptureIssues.map((issue, index) => (
                    <div key={`scripture-${index}`} className="rounded-xl border border-blue-500/25 bg-blue-950/20 p-3">
                      <p className="text-xs font-semibold text-blue-200">{issue.issueType} · {issue.reference}</p>
                      <p className="mt-1 text-xs text-slate-400">{issue.location}: {issue.excerpt}</p>
                      <p className="mt-1 text-xs text-emerald-200">Recommendation: {issue.recommendation}</p>
                      {auditRepairButton(`q-${index}`, `${issue.issueType}: ${issue.reference}`, "bg-blue-400/15 text-blue-200")}
                    </div>
                  ))}
                  {auditReport.styleViolations.map((issue, index) => (
                    <div key={`style-${index}`} className="rounded-xl border border-slate-600/50 bg-slate-900/70 p-3">
                      <p className="text-xs font-semibold text-slate-200">{issue.ruleType}: “{issue.match}”</p>
                      <p className="mt-1 text-xs text-slate-400">{issue.location}: {issue.context}</p>
                      <p className="mt-1 text-xs text-emerald-200">Suggestion: {issue.suggestion}</p>
                      {auditRepairButton(`s-${index}`, `Style issue “${issue.match}”`, "border border-slate-600 text-slate-200")}
                    </div>
                  ))}
                  {auditReport.auditWarnings.map((warning, index) => (
                    <p key={`audit-warning-${index}`} role="alert" className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-100">
                      Partial audit: {warning}
                    </p>
                  ))}
                </div>}
              </div>
            )}
            {lastGeneralRequest && !loading && (
              <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
                <p className="truncate text-xs text-slate-500">Retry the last general response</p>
                <button type="button" onClick={retryLastResponse} className="min-h-12 shrink-0 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300">
                  Retry
                </button>
              </div>
            )}
            <div
              className="rounded-2xl border border-slate-700 bg-slate-900 shadow-[0_8px_30px_rgba(0,0,0,0.22)] focus-within:border-cyan-400/60"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void addFiles(event.dataTransfer.files);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.csv,.json,.css,.js,.jsx,.ts,.tsx,.xml,.yaml,.yml,.srt,.log,.html,.htm,.pdf,text/*,application/pdf"
                multiple
                className="hidden"
                onChange={(event) => {
                  void addFiles(event.target.files ?? []);
                  event.currentTarget.value = "";
                }}
              />
              {attachments.length > 0 && (
                <div className="flex min-w-0 items-center gap-2 border-b border-slate-800 px-3 py-1.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
                    {attachments.map((attachment) => (
                      <div key={attachment.id} className="flex shrink-0 items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-xs text-cyan-100">
                        <button
                          type="button"
                          onClick={() => openAttachmentPreview(attachment.id)}
                          className="min-h-12 max-w-[12rem] truncate rounded-md px-2 text-left text-cyan-100"
                          title={`Preview ${attachment.name}`}
                        >
                          {attachment.name}
                        </button>
                        <button type="button" onClick={() => {
                          setAttachments((current) => current.filter((item) => item.id !== attachment.id));
                          setSelectedAttachmentId((current) => current === attachment.id ? (attachments.find((item) => item.id !== attachment.id)?.id ?? null) : current);
                        }} className="min-h-12 min-w-12 rounded-md text-cyan-300" aria-label={`Remove ${attachment.name}`}>
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={processEntireDocument}
                    onClick={() => setProcessEntireDocument((current) => !current)}
                    title="Read every document section for transcript-wide analysis"
                    className={`min-h-12 shrink-0 rounded-xl border px-3 text-xs font-bold ${processEntireDocument ? "border-cyan-400/60 bg-cyan-400/15 text-cyan-200" : "border-slate-700 text-slate-400"}`}
                  >
                    <span className="sm:hidden">All</span>
                    <span className="hidden sm:inline">Read all</span>
                    {processEntireDocument ? " · On" : " · Off"}
                  </button>
                </div>
              )}
              {attachmentError && (
                <p className="px-3 pt-2 text-xs text-amber-300" role="alert">{attachmentError}</p>
              )}
              <div className="px-2 pb-2 pt-2 lg:px-3">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onPaste={(event) => {
                    if (event.clipboardData.files.length > 0) {
                      event.preventDefault();
                      void addFiles(event.clipboardData.files);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={useBookContext ? "Ask NexusLM about your book, or switch to General..." : "Ask NexusLM anything..."}
                  aria-label="Message NexusLM"
                  disabled={loading}
                  rows={1}
                  className="block min-h-12 max-h-40 w-full resize-none overflow-y-hidden rounded-xl border-0 bg-transparent px-2 py-3 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-600 focus:ring-0 lg:max-h-48 lg:min-h-[4.5rem] lg:px-4"
                />
                <div className="mt-2 flex min-w-0 items-center gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
                    <span className="hidden shrink-0 px-1 text-[10px] font-bold uppercase tracking-widest text-slate-500 xl:block">Context</span>
                    <div className="flex shrink-0 rounded-xl border border-slate-800 bg-slate-950/70 p-1" role="group" aria-label="Conversation context">
                      {([
                        ["auto", "Auto"],
                        ["general", "General"],
                        ["book", "Book"],
                      ] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setContextMode(value)}
                          className={`min-h-12 shrink-0 rounded-lg px-2 text-xs font-semibold ${contextMode === value ? "bg-cyan-400/15 text-cyan-200" : "text-slate-500"}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <label className="sr-only" htmlFor="nexuslm-agent-composer">Nexus agent</label>
                    <select
                      id="nexuslm-agent-composer"
                      value={agent}
                      onChange={(event) => setAgent(event.target.value as NexusLMAgent)}
                      aria-label="Nexus agent"
                      className="min-h-12 w-[8rem] shrink-0 rounded-xl border border-slate-800 bg-slate-950/70 px-2 text-base text-slate-200 xl:w-[10rem]"
                    >
                      {Object.entries(NEXUSLM_AGENTS).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                    </select>
                  </div>
                  <details className="relative shrink-0">
                    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-center whitespace-nowrap rounded-xl border border-slate-800 bg-slate-950/70 px-3 text-xs font-semibold text-slate-300">
                      <span className="xl:hidden">More</span>
                      <span className="hidden xl:inline">Customize</span>
                    </summary>
                    <div className="absolute bottom-full right-0 z-40 mb-2 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-slate-700 bg-shell-950 p-4 shadow-2xl">
                      <div className="space-y-4">
                        <div>
                          <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500" htmlFor="nexuslm-persona-composer">Persona</label>
                          <select id="nexuslm-persona-composer" value={persona} onChange={(event) => setPersona(event.target.value as Persona)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200">
                            {Object.entries(PERSONAS).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500" htmlFor="nexuslm-writing-style-composer">Writing form</label>
                          <select id="nexuslm-writing-style-composer" value={writingStyle} onChange={(event) => setWritingStyle(event.target.value as NexusLMWritingStyle)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200">
                            {Object.entries(NEXUSLM_WRITING_STYLES).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500" htmlFor="nexuslm-response-length-composer">Response length</label>
                          <select id="nexuslm-response-length-composer" value={responseLength} onChange={(event) => setResponseLength(event.target.value as NexusLMResponseLength)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200">
                            {Object.entries(NEXUSLM_RESPONSE_LENGTHS).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                          </select>
                          <p className="mt-1 text-[11px] leading-5 text-slate-500">{NEXUSLM_RESPONSE_LENGTHS[responseLength].description}</p>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500" htmlFor="nexuslm-mode-composer">Mode</label>
                          <select id="nexuslm-mode-composer" value={mode} onChange={(event) => setMode(event.target.value as Mode)} className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200">
                            {Object.entries(MODES).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500" htmlFor="nexuslm-temperature-composer">Temperature</label>
                          <input
                            id="nexuslm-temperature-composer"
                            type="number"
                            min={0}
                            max={1}
                            step={0.01}
                            value={nexusLMTemperature}
                            onChange={(event) => {
                              const next = Number.parseFloat(event.target.value);
                              if (Number.isNaN(next)) return;
                              setNexusLMTemperature(Number(Math.min(1, Math.max(0, next)).toFixed(2)));
                            }}
                            className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200"
                          />
                        </div>
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Export latest</p>
                          <div className="mt-2 grid grid-cols-3 gap-2">
                            {(["md", "txt", "html"] as const).map((extension) => (
                              <button key={extension} type="button" onClick={() => downloadLatestResponse(extension)} disabled={!messages.some((message) => message.role === "assistant")} className="min-h-12 rounded-xl border border-slate-700 px-2 text-xs font-semibold text-slate-300 disabled:opacity-40">
                                {extension === "md" ? "MD" : extension.toUpperCase()}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </details>
                  <button type="button" onClick={() => fileInputRef.current?.click()} disabled={loading} className="min-h-12 min-w-12 shrink-0 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-300 disabled:opacity-40" aria-label="Attach a document">
                    +
                  </button>
                  <button
                    type="button"
                    onClick={() => (loading ? stopGenerating() : void send())}
                    disabled={loading ? !canAbort : !input.trim()}
                    className={`min-h-12 shrink-0 rounded-xl px-4 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40 ${loading && canAbort ? "border border-rose-400/40 bg-rose-500/10 text-rose-200" : "bg-cyan-400 text-slate-950"}`}
                  >
                    {loading ? (canAbort ? "Stop" : "Working...") : "Send"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <aside className={`${showMobileContext ? "relative block" : "hidden"} ${previewExpanded ? "max-h-[70dvh]" : "max-h-[48dvh]"} w-full shrink-0 overflow-y-auto border-t border-slate-800 bg-shell-950/95 p-4 shadow-2xl lg:static lg:block lg:max-h-none lg:border-t-0 lg:bg-shell-950 lg:p-5 lg:shadow-none ${previewExpanded ? "lg:w-[min(58vw,50rem)]" : "lg:w-[16rem] xl:w-[18rem]"}`}>
        <button
          type="button"
          onClick={() => setPreviewExpanded((current) => !current)}
          className="absolute left-2 top-1/2 z-30 hidden min-h-12 min-w-12 -translate-y-1/2 items-center justify-center rounded-full border border-slate-700 bg-shell-950 text-lg text-cyan-300 shadow-xl lg:flex"
          aria-label={previewExpanded ? "Collapse preview panel" : "Expand preview panel"}
          title={previewExpanded ? "Collapse preview panel" : "Expand preview panel"}
        >
          {previewExpanded ? "⤡" : "⤢"}
        </button>
        <div className="mb-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">NexusLM</p>
              <h2 className="mt-2 text-lg font-semibold text-slate-100">Workspace</h2>
              <p className="mt-2 text-xs leading-5 text-slate-500">Files, saved chats, previews, and manuscript assembly.</p>
            </div>
            <button type="button" onClick={() => void clearConversation()} className="min-h-12 shrink-0 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-400">Clear</button>
          </div>
        </div>

        <div className="mb-6 border-b border-slate-800 pb-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">Saved chats</p>
            <button type="button" onClick={() => void startNewConversation()} disabled={loading} className="min-h-12 rounded-xl bg-cyan-400 px-3 text-xs font-bold text-slate-950 disabled:opacity-40">
              New chat
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowChatHistory((current) => !current)}
            className="mt-2 flex min-h-12 w-full items-center justify-between rounded-xl border border-slate-700 px-3 text-left text-xs font-semibold text-slate-300"
          >
            <span>{chatHistory.length === 0 ? "No saved chats yet" : `${chatHistory.length} saved chat${chatHistory.length === 1 ? "" : "s"}`}</span>
            <span className="text-cyan-300">{showChatHistory ? "Hide" : "Show"}</span>
          </button>
          {showChatHistory && chatHistory.length > 0 && (
            <div className="mt-2 max-h-[35dvh] space-y-2 overflow-y-auto">
              {chatHistory.map((chat) => (
                <div key={chat.id} className={`rounded-xl border p-2 ${chat.id === activeConversationKey ? "border-cyan-400/50 bg-cyan-400/10" : "border-slate-800 bg-slate-900/60"}`}>
                  <button type="button" onClick={() => openSavedConversation(chat.id)} className="min-h-12 w-full truncate px-1 text-left text-sm font-semibold text-slate-200">
                    {chat.title}
                  </button>
                  <div className="flex items-center justify-between gap-2 px-1">
                    <p className="truncate text-[10px] text-slate-500">
                      {chat.messageCount} message{chat.messageCount === 1 ? "" : "s"} · {new Date(chat.updatedAt).toLocaleDateString()}
                    </p>
                    <div className="flex shrink-0 gap-1">
                      <button type="button" onClick={() => void renameSavedConversation(chat)} className="min-h-12 min-w-12 rounded-lg text-[10px] font-semibold text-slate-400" aria-label={`Rename ${chat.title}`}>Rename</button>
                      <button type="button" onClick={() => void removeSavedConversation(chat.id)} className="min-h-12 min-w-12 rounded-lg text-[10px] font-semibold text-rose-300" aria-label={`Delete ${chat.title}`}>Delete</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <details className="mb-6 border-b border-slate-800 pb-5">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-widest text-slate-500">Manuscript workspace</span>
            <span className="shrink-0 rounded-full border border-cyan-400/30 px-2 py-1 text-[10px] font-semibold text-cyan-200">
              {manuscript.chapters.length} chapters
            </span>
          </summary>
          <div className="pb-1">
            <p className="mt-2 text-xs leading-5 text-slate-500">Keep your manuscript details and optional HTML design here while NexusLM works directly from the loaded book.</p>
          <div className="mt-3 space-y-2">
            <input
              value={manuscript.title}
              onChange={(event) => updateManuscriptField("title", event.target.value)}
              aria-label="Manuscript title"
              placeholder="Manuscript title"
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200"
            />
            <input
              value={manuscript.subtitle}
              onChange={(event) => updateManuscriptField("subtitle", event.target.value)}
              aria-label="Manuscript subtitle"
              placeholder="Subtitle (optional)"
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200"
            />
            <input
              value={manuscript.authorName}
              onChange={(event) => updateManuscriptField("authorName", event.target.value)}
              aria-label="Manuscript author"
              placeholder="Author name"
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200"
            />
            <select
              value={manuscript.template}
              onChange={(event) => updateManuscriptField("template", event.target.value)}
              aria-label="PDF template"
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 text-base text-slate-200"
            >
              {BOOK_TEMPLATE_IDS.map((template) => (
                <option key={template} value={template}>{template.replace(/-/g, " ")}</option>
              ))}
            </select>
          </div>
          <section className="mt-4 rounded-xl border border-violet-400/30 bg-violet-950/20 p-3" aria-label="Book outline workspace">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-violet-200">Book outline</p>
                <p className="mt-1 text-[11px] leading-5 text-slate-400">
                  {manuscript.outline
                    ? `${manuscript.outline.chapters.length} chapters · front and back matter follow the chapters`
                    : "Draft a fresh outline from the transcript sources, separate from Plan Whole Book."}
                </p>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">Defaults to one chapter per transcript slot. Ask for a different chapter count or topic-based grouping to change it.</p>
              </div>
              <button
                type="button"
                onClick={() => void send("Draft a concise book outline with chapter sections and front/back matter scheduled after all chapters.", "outline", "all", { forceBook: true })}
                disabled={loading || Boolean(pendingDraft) || Boolean(pendingMatter)}
                className="min-h-12 rounded-xl border border-violet-300/40 px-3 text-xs font-semibold text-violet-100 disabled:opacity-40"
              >
                {manuscript.outline ? "Redraft outline" : "Draft outline"}
              </button>
            </div>
            {manuscript.outlineContinuation && manuscript.outline && !pendingDraft && !pendingMatter && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-violet-400/20 pt-3">
                <p className="text-xs leading-5 text-slate-300">
                  Next: {formatOutlineContinuation(manuscript.outlineContinuation, manuscript.outline)}
                </p>
                <button
                  type="button"
                  onClick={() => void send("yes")}
                  disabled={loading}
                  className="min-h-12 rounded-xl bg-violet-300 px-3 text-xs font-bold text-slate-950 disabled:opacity-40"
                >
                  Continue outline
                </button>
              </div>
            )}
          </section>
          <details className="mt-3 rounded-xl border border-slate-800 bg-slate-900/50">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3 text-xs font-semibold text-slate-300">
              <span>Custom HTML design</span>
              <span className="text-[10px] uppercase tracking-widest text-slate-500">{manuscript.htmlTemplate?.trim() ? "Saved" : "Optional"}</span>
            </summary>
            <div className="space-y-2 border-t border-slate-800 p-3">
              <p className="text-[11px] leading-5 text-slate-500">
                Paste a reusable HTML design from General mode. Keep <code className="text-cyan-200">{"{{CHAPTERS}}"}</code> where chapters belong. Optional tokens: <code className="text-cyan-200">{"{{BOOK_TITLE}}"}</code>, <code className="text-cyan-200">{"{{BOOK_SUBTITLE}}"}</code>, <code className="text-cyan-200">{"{{AUTHOR_NAME}}"}</code>, <code className="text-cyan-200">{"{{TOC}}"}</code>, <code className="text-cyan-200">{"{{FRONT_MATTER}}"}</code>, and <code className="text-cyan-200">{"{{BACK_MATTER}}"}</code>.
              </p>
              {generatedPreview && attachmentKind(generatedPreview) === "html" && (
                <button
                  type="button"
                  onClick={() => updateManuscriptField("htmlTemplate", generatedPreview.content)}
                  className="min-h-12 w-full rounded-xl border border-cyan-400/40 px-3 text-xs font-semibold text-cyan-200"
                >
                  Use current HTML preview as design
                </button>
              )}
              <textarea
                value={manuscript.htmlTemplate ?? ""}
                onChange={(event) => updateManuscriptField("htmlTemplate", event.target.value)}
                aria-label="Custom HTML book design"
                placeholder={'<!doctype html>...<main>{{CHAPTERS}}</main>...</html>'}
                className="min-h-48 w-full resize-y rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-base leading-6 text-slate-300"
                spellCheck={false}
              />
              {manuscript.htmlTemplate?.trim() && (
                <button
                  type="button"
                  onClick={() => updateManuscriptField("htmlTemplate", "")}
                  className="min-h-12 rounded-xl border border-rose-500/30 px-3 text-xs font-semibold text-rose-300"
                >
                  Clear custom design
                </button>
              )}
            </div>
          </details>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const latest = messages.slice().reverse().find((message) => message.role === "assistant" && message.content.trim());
                if (latest) addResponseAsChapter(latest.content);
              }}
              disabled={loading || !messages.some((message) => message.role === "assistant" && message.content.trim())}
              className="min-h-12 rounded-xl border border-cyan-400/40 px-3 text-xs font-semibold text-cyan-200 disabled:opacity-40"
            >
              Add latest response
            </button>
            <button
              type="button"
              onClick={() => void exportManuscriptPdf()}
              disabled={pdfExporting || loading}
              className="min-h-12 rounded-xl bg-cyan-300 px-3 text-xs font-bold text-slate-950 disabled:opacity-40"
            >
              {pdfExporting ? "Generating PDF..." : "Generate PDF"}
            </button>
          </div>
          {manuscript.chapters.length > 0 && (
            <div className="mt-3 space-y-3">
              {manuscript.chapters
                .slice()
                .sort((a, b) => a.number - b.number)
                .map((chapter, index) => (
                  <div key={chapter.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-slate-300">Chapter {chapter.number}</p>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" onClick={() => moveManuscriptChapter(chapter.id, -1)} disabled={index === 0} className="min-h-12 min-w-12 rounded-lg border border-slate-700 text-xs text-slate-400 disabled:opacity-30" aria-label={`Move ${chapter.title} up`}>↑</button>
                        <button type="button" onClick={() => moveManuscriptChapter(chapter.id, 1)} disabled={index === manuscript.chapters.length - 1} className="min-h-12 min-w-12 rounded-lg border border-slate-700 text-xs text-slate-400 disabled:opacity-30" aria-label={`Move ${chapter.title} down`}>↓</button>
                        <button type="button" onClick={() => removeManuscriptChapter(chapter.id)} className="min-h-12 min-w-12 rounded-lg border border-rose-500/30 text-xs text-rose-300" aria-label={`Remove ${chapter.title}`}>×</button>
                      </div>
                    </div>
                    <input
                      value={chapter.title}
                      onChange={(event) => updateManuscriptChapter(chapter.id, { title: event.target.value })}
                      aria-label={`Title for chapter ${chapter.number}`}
                      className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-slate-200"
                    />
                    <textarea
                      value={chapter.content}
                      onChange={(event) => updateManuscriptChapter(chapter.id, { content: event.target.value })}
                      aria-label={`Content for chapter ${chapter.number}`}
                      className="mt-2 h-32 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 p-3 text-base leading-6 text-slate-300"
                    />
                    <p className="mt-1 text-[10px] text-slate-500">{chapter.content.split(/\s+/).filter(Boolean).length.toLocaleString()} words · raw response preserved</p>
                  </div>
                ))}
            </div>
          )}
          </div>
        </details>

        {(attachments.length > 0 || generatedPreview) && (
          <div className="mb-6 border-b border-slate-800 pb-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">{generatedPreview ? "Preview" : "Documents"}</p>
              {previewDocument && (
                <button type="button" onClick={() => setShowDocumentPreview((current) => !current)} className="min-h-12 rounded-lg border border-slate-700 px-3 text-[11px] font-semibold text-cyan-300">
                  {showDocumentPreview ? "Hide preview" : "View preview"}
                </button>
              )}
            </div>
            <div className="mt-2 space-y-1">
              {generatedPreview && (
                <button
                  type="button"
                  onClick={() => {
                    setShowDocumentPreview(true);
                    setShowMobileContext(true);
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border border-cyan-400/50 bg-cyan-400/10 px-3 text-left text-xs text-cyan-100"
                >
                  <span className="truncate">{generatedPreview.name}</span>
                  <span className="shrink-0 uppercase text-[10px] text-slate-500">{generatedPreview.kind}</span>
                </button>
              )}
              {attachments.map((attachment) => (
                <button
                  key={attachment.id}
                  type="button"
                  onClick={() => openAttachmentPreview(attachment.id)}
                  className={`flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border px-3 text-left text-xs ${selectedAttachmentId === attachment.id ? "border-cyan-400/50 bg-cyan-400/10 text-cyan-100" : "border-slate-800 text-slate-400"}`}
                >
                  <span className="truncate">{attachment.name}</span>
                  <span className="shrink-0 uppercase text-[10px] text-slate-500">{attachmentKind(attachment)}</span>
                </button>
              ))}
            </div>
            {showDocumentPreview && previewDocument && (
              <div className="mt-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-semibold text-slate-300">{previewDocument.name}</p>
                  <div className="flex items-center gap-1">
                    {generatedPreview?.previewDataUrl && previewDocument === generatedPreview && (
                      <a
                        href={generatedPreview.previewDataUrl}
                        download={generatedPreview.name}
                        className="min-h-12 rounded-lg border border-cyan-400/40 px-3 py-3 text-[11px] font-semibold text-cyan-200"
                      >
                        Download
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewFullscreen(true)}
                      className="min-h-12 min-w-12 rounded-lg border border-cyan-400/40 px-3 text-[11px] font-semibold text-cyan-200"
                    >
                      Fullscreen
                    </button>
                    <button type="button" onClick={() => setPreviewExpanded((current) => !current)} className="min-h-12 rounded-lg border border-slate-700 px-3 text-[11px] font-semibold text-cyan-300 lg:hidden">
                      {previewExpanded ? "Collapse" : "Expand"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewFullscreen(false);
                        setShowDocumentPreview(false);
                      }}
                      className="min-h-12 min-w-12 rounded-lg text-slate-400"
                      aria-label="Close document preview"
                    >
                      ×
                    </button>
                  </div>
                </div>
                <DocumentPreview
                  attachment={previewDocument}
                  onPrintHtml={printHtmlArtifact}
                  onDownloadArtifact={(attachment, format) => void downloadHtmlArtifact(attachment, format)}
                  exportingArtifact={exportingArtifact}
                />
              </div>
            )}
          </div>
        )}

        {previewFullscreen && previewDocument && (
          <div
            className="fixed inset-0 z-50 h-dvh max-h-dvh overflow-hidden bg-slate-950/95 p-3 pb-[max(env(safe-area-inset-bottom),_5rem)] lg:p-6 lg:pb-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nexuslm-preview-fullscreen-title"
          >
            <div className="flex h-full max-h-full min-h-0 flex-col overflow-hidden rounded-none border border-slate-800 bg-shell-950 shadow-2xl lg:mx-auto lg:max-w-7xl lg:rounded-2xl">
              <div className="flex min-h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-800 px-3 lg:px-5">
                <p id="nexuslm-preview-fullscreen-title" className="truncate text-sm font-semibold text-slate-200">{previewDocument.name}</p>
                <button
                  type="button"
                  onClick={() => setPreviewFullscreen(false)}
                  className="min-h-12 min-w-12 rounded-xl border border-slate-700 text-lg text-slate-300"
                  aria-label="Close fullscreen document preview"
                >
                  ×
                </button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 lg:p-5">
                <DocumentPreview
                  attachment={previewDocument}
                  onPrintHtml={printHtmlArtifact}
                  onDownloadArtifact={(attachment, format) => void downloadHtmlArtifact(attachment, format)}
                  exportingArtifact={exportingArtifact}
                  fullscreen
                />
              </div>
            </div>
          </div>
        )}

        <details className="mt-6 border-t border-slate-800 pt-5">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-xs font-semibold uppercase tracking-widest text-slate-500">
            <span>Connected context</span>
            <span className="text-cyan-300">{manifest ? `${manifest.chapters.length} chapters` : "General"}</span>
          </summary>
          <div className="pt-2">
            <p className="text-sm text-slate-200">{manifest?.bookTitle ?? "No book loaded"}</p>
            {manifest && <p className="mt-1 text-xs text-slate-500">{manifest.chapters.length} chapters · {manifest.totalWordCount.toLocaleString()} words</p>}
            <p className="mt-3 text-xs text-slate-500">Pipeline: <span className="text-slate-300">{pipelineSnapshot?.stage ?? "not started"}</span></p>
            <p className="mt-3 text-xs text-slate-500">Manuscript: <span className="text-slate-300">{manifest ? `${manifest.chapters.length} written chapter${manifest.chapters.length === 1 ? "" : "s"}` : "not loaded"}</span></p>
            <p className="mt-1 text-xs text-slate-500">Transcript sources: <span className="text-slate-300">{transcripts.length}</span></p>
          </div>
        </details>

        {manifest?.changeLog && manifest.changeLog.length > 0 && (
          <div className="mt-6 border-t border-slate-800 pt-5">
            <button type="button" onClick={() => setShowHistory((current) => !current)} className="flex min-h-12 w-full items-center justify-between text-left text-xs font-semibold uppercase tracking-widest text-slate-500">
              <span>NexusLM change history</span>
              <span className="text-cyan-300">{showHistory ? "Hide" : `${manifest.changeLog.length} edits`}</span>
            </button>
            {showHistory && (
              <div className="mt-3 space-y-2">
                {[...manifest.changeLog].reverse().map((entry, index) => (
                  <div key={`${entry.timestamp}-${index}`} className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
                    <p className="text-xs leading-5 text-slate-200">{entry.summary}</p>
                    <p className="mt-1 text-[10px] text-slate-500">{new Date(entry.timestamp).toLocaleString()} · {entry.model.toUpperCase()}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <details className="mt-6 border-t border-slate-800 pt-5">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-xs font-semibold uppercase tracking-widest text-slate-500">
            <span>Transcript slots</span>
            <span className="text-cyan-300">{transcripts.length}</span>
          </summary>
          <div className="pt-2">
            {transcripts.length === 0 ? (
              <p className="text-xs leading-5 text-slate-600">No uploaded transcripts are available yet.</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {transcripts.map((transcript, index) => (
                    <button
                      key={transcript.label}
                      type="button"
                      onClick={() => setSelectedTranscriptLabel(transcript.label)}
                      className={`min-h-12 rounded-xl border px-3 text-left text-xs font-semibold ${selectedTranscript?.label === transcript.label ? "border-cyan-400/60 bg-cyan-400/10 text-cyan-300" : "border-slate-700 text-slate-400"}`}
                    >
                      Slot {index + 1} · {transcript.label}
                      <span className="mt-1 block font-normal text-slate-500">{transcript.text.trim().split(/\s+/).filter(Boolean).length.toLocaleString()} words</span>
                    </button>
                  ))}
                </div>
                {selectedTranscript && (
                  <>
                    <textarea readOnly value={selectedTranscript.text} aria-label={`${selectedTranscript.label} transcript`} className="mt-3 h-48 w-full resize-y rounded-xl border border-slate-800 bg-slate-900 p-3 text-base leading-5 text-slate-400" />
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => { setMode("draft"); void send(`Write a complete chapter from ${selectedTranscript.label} only. Shape the introduction and body freely from this slot's material.`, "draft", "selected"); }}
                        disabled={loading}
                        className="min-h-12 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 text-sm font-semibold text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Draft from {selectedTranscript.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setMode("draft"); void send("Write a complete chapter using all available transcript slots and the existing manuscript context. Choose the strongest material and shape the chapter freely.", "draft", "all"); }}
                        disabled={loading}
                        className="min-h-12 rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-3 text-sm font-semibold text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Draft from all slots
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </details>

        <details className="border-t border-slate-800 pt-5">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-xs font-semibold uppercase tracking-widest text-slate-500">
            <span>Sources consulted</span>
            <span className="text-cyan-300">{sources.length}</span>
          </summary>
          <div className="pt-2">
            {sources.length === 0 ? (
              <p className="text-xs leading-5 text-slate-600">Ask a question to see the manuscript and transcript excerpts NexusLM used.</p>
            ) : (
              <div className="space-y-3">
                {sources.map((source) => (
                  <article key={source.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                    <p className="text-xs font-semibold text-cyan-300">[{source.id}] {source.label}</p>
                    <p className="mt-1 line-clamp-5 text-xs leading-5 text-slate-400">{source.excerpt}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </details>
      </aside>
    </div>
  );
}
