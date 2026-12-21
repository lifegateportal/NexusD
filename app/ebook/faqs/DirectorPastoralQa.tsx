"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { libraryVideoHref } from "@/lib/library-video-url";
import {
  PastoralAgentChatMessageSchema,
  PastoralAgentChatResponseSchema,
  PastoralTopicProposalSchema,
  SermonPastoralDashboardSchema,
  SermonPastoralRecordSchema,
  PastoralProcessingSettingsSchema,
  PastoralLibraryResearchRecordSchema,
  PastoralLibraryResearchSummarySchema,
  type PastoralProcessingSettings,
  type PastoralLibraryResearchRecord,
  type PastoralLibraryResearchSummary,
  type SermonPastoralQuestion,
} from "@/lib/schemas/pastoral-qa";

type Dashboard = z.infer<typeof SermonPastoralDashboardSchema>;
type RecordState = z.infer<typeof SermonPastoralRecordSchema>;
type TopicProposal = z.infer<typeof PastoralTopicProposalSchema>;
type AgentChatMessage = z.infer<typeof PastoralAgentChatMessageSchema>;
type PastoralResearchSource = PastoralLibraryResearchRecord["sources"][number];
type SettingsDraft = {
  questionsPerVideo: string;
  answerMaxWords: string;
  sourceClipMaxSeconds: string;
  organizationInstructions: string;
};

const ErrorSchema = z.object({ error: z.string() });
const SermonFilterSchema = z.enum(["all", "unprocessed", "processed"]);
const ApplyTopicsResponseSchema = z.object({
  updatedVideoCount: z.number().int().min(0),
  updatedQuestionCount: z.number().int().min(0),
}).strict();

async function responseError(response: Response, body: unknown): Promise<Error> {
  const parsed = ErrorSchema.safeParse(body);
  return new Error(parsed.success ? parsed.data.error : `Request failed (HTTP ${response.status}).`);
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60);
  const remaining = total % 60;
  if (hours) return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function settingsDraftFrom(settings: PastoralProcessingSettings): SettingsDraft {
  return {
    questionsPerVideo: String(settings.questionsPerVideo),
    answerMaxWords: String(settings.answerMaxWords),
    sourceClipMaxSeconds: String(settings.sourceClipMaxSeconds),
    organizationInstructions: settings.organizationInstructions,
  };
}

export default function DirectorPastoralQa() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [selectedTopicVideoIds, setSelectedTopicVideoIds] = useState<string[]>([]);
  const [topicProposal, setTopicProposal] = useState<TopicProposal | null>(null);
  const [topicProposalPage, setTopicProposalPage] = useState(0);
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft>({
    questionsPerVideo: "",
    answerMaxWords: "",
    sourceClipMaxSeconds: "",
    organizationInstructions: "",
  });
  const [agentMessages, setAgentMessages] = useState<AgentChatMessage[]>([]);
  const [agentInput, setAgentInput] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [researchQuestion, setResearchQuestion] = useState("");
  const [researchItems, setResearchItems] = useState<PastoralLibraryResearchSummary[]>([]);
  const [researchListAvailable, setResearchListAvailable] = useState(false);
  const [selectedResearch, setSelectedResearch] = useState<PastoralLibraryResearchRecord | null>(null);
  const [researchBusy, setResearchBusy] = useState(false);
  const [researchLoading, setResearchLoading] = useState(true);
  const [researchError, setResearchError] = useState("");
  const [researchNotice, setResearchNotice] = useState("");
  const [search, setSearch] = useState("");
  const [sermonFilter, setSermonFilter] = useState<"all" | "unprocessed" | "processed">("all");
  const [includeBooks, setIncludeBooks] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState("");
  const [dirtyIds, setDirtyIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadDashboard = useCallback(async (videoId?: string) => {
    const query = videoId ? `?videoId=${encodeURIComponent(videoId)}` : "";
    const response = await fetch(`/api/ebook/pastoral-qa${query}`, { cache: "no-store" });
    const body: unknown = await response.json();
    if (!response.ok) throw await responseError(response, body);
    const parsed = SermonPastoralDashboardSchema.safeParse(body);
    if (!parsed.success) throw new Error("Nexus Director returned an invalid sermon processing list.");
    setDashboard(parsed.data);
    setSettingsDraft((current) => current.questionsPerVideo
      ? current
      : settingsDraftFrom(parsed.data.processingSettings));
    setSelectedVideoId((current) => videoId ?? current ?? parsed.data.sermons[0]?.videoId ?? "");
    const processedIds = new Set(parsed.data.sermons.filter((sermon) => sermon.processed).map((sermon) => sermon.videoId));
    setSelectedTopicVideoIds((current) => current.filter((id) => processedIds.has(id)));
    setDirtyIds({});
    return parsed.data;
  }, []);

  useEffect(() => {
    loadDashboard()
      .then((data) => {
        const firstSermon = data.sermons[0]?.videoId;
        if (firstSermon) return loadDashboard(firstSermon);
        return undefined;
      })
      .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not load published sermons."))
      .finally(() => setLoading(false));
  }, [loadDashboard]);

  useEffect(() => {
    let active = true;
    fetch("/api/ebook/pastoral-qa/research", { cache: "no-store" })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok) throw await responseError(response, body);
        const parsed = z.object({
          items: z.array(PastoralLibraryResearchSummarySchema).max(200),
        }).strict().safeParse(body);
        if (!parsed.success) throw new Error("Saved pastoral research returned an invalid format.");
        if (active) {
          setResearchItems(parsed.data.items);
          setResearchListAvailable(true);
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setResearchListAvailable(false);
          setResearchError(loadError instanceof Error ? loadError.message : "Could not load saved research.");
        }
      })
      .finally(() => {
        if (active) setResearchLoading(false);
      });
    return () => { active = false; };
  }, []);

  const record = dashboard?.record ?? null;
  const selectedSermon = dashboard?.sermons.find((sermon) => sermon.videoId === selectedVideoId);
  const visibleSermons = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (dashboard?.sermons ?? []).filter((sermon) =>
      (!needle || sermon.title.toLocaleLowerCase().includes(needle))
      && (sermonFilter === "all" || sermon.processed === (sermonFilter === "processed")),
    );
  }, [dashboard?.sermons, search, sermonFilter]);
  const sermonOptions = selectedSermon && !visibleSermons.some((sermon) => sermon.videoId === selectedSermon.videoId)
    ? [selectedSermon, ...visibleSermons]
    : visibleSermons;
  const visibleProcessedSermons = (dashboard?.sermons ?? []).filter((sermon) =>
    sermon.processed
    && (!search.trim() || sermon.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),
  );

  async function postAction(input: unknown): Promise<unknown> {
    const response = await fetch("/api/ebook/pastoral-qa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const body: unknown = await response.json();
    if (!response.ok) throw await responseError(response, body);
    return body;
  }

  async function sendAgentMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = agentInput.trim();
    if (!message || agentBusy) return;
    const history = agentMessages.slice(-8);
    const userMessage: AgentChatMessage = { role: "user", content: message };
    setAgentMessages((current) => [...current, userMessage].slice(-12));
    setAgentInput("");
    setAgentBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/ebook/pastoral-qa/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history, ...(selectedVideoId ? { videoId: selectedVideoId } : {}) }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw await responseError(response, body);
      const parsed = PastoralAgentChatResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error("The processing assistant returned an invalid response.");
      setDashboard((current) => current
        ? { ...current, processingSettings: parsed.data.settings }
        : current);
      setSettingsDraft(settingsDraftFrom(parsed.data.settings));
      const assistantMessage: AgentChatMessage = { role: "assistant", content: parsed.data.reply };
      setAgentMessages((current) => [
        ...current,
        assistantMessage,
      ].slice(-12));
      if (parsed.data.settingsChanged) setNotice("Processing preferences saved. They will guide future generation and topic suggestions.");
    } catch (agentError) {
      setError(agentError instanceof Error ? agentError.message : "Could not contact the processing assistant.");
    } finally {
      setAgentBusy(false);
    }
  }

  async function researchPublishedSermons(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedQuestion = z.string().trim().min(4).max(300).safeParse(researchQuestion);
    if (!parsedQuestion.success || researchBusy) {
      setResearchError(parsedQuestion.success ? "Wait for the current research request to finish." : "Enter a question between 4 and 300 characters.");
      return;
    }
    setResearchBusy(true);
    setResearchError("");
    setResearchNotice("");
    try {
      const response = await fetch("/api/ebook/pastoral-qa/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: parsedQuestion.data }),
      });
      const body: unknown = await response.json();
      if (!response.ok) throw await responseError(response, body);
      const parsed = z.object({ item: PastoralLibraryResearchRecordSchema }).strict().safeParse(body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const path = issue?.path.length ? issue.path.join(".") : "response";
        throw new Error(`The research was saved, but this page could not read its ${path}. Refresh the page and open it from Saved research questions.`);
      }
      const item = parsed.data.item;
      const summary = PastoralLibraryResearchSummarySchema.parse({
        id: item.id,
        question: item.question,
        summary: item.summary,
        sourceCount: item.sources.length,
        matchedVideoCount: item.matchedVideoCount,
        searchedSermonCount: item.searchedSermonCount,
        createdAt: item.createdAt,
      });
      setSelectedResearch(item);
      setResearchItems((current) => [summary, ...current.filter((saved) => saved.id !== item.id)]);
      setResearchQuestion("");
      setResearchNotice("Answer saved with its published-sermon sources.");
    } catch (requestError) {
      setResearchError(requestError instanceof Error ? requestError.message : "Could not analyze published sermons.");
    } finally {
      setResearchBusy(false);
    }
  }

  async function openPastoralResearch(id: string) {
    if (selectedResearch?.id === id) {
      setSelectedResearch(null);
      return;
    }
    setResearchBusy(true);
    setResearchError("");
    setResearchNotice("");
    try {
      const response = await fetch(`/api/ebook/pastoral-qa/research?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const body: unknown = await response.json();
      if (!response.ok) throw await responseError(response, body);
      const parsed = z.object({ item: PastoralLibraryResearchRecordSchema }).strict().safeParse(body);
      if (!parsed.success) throw new Error("The saved pastoral research report is invalid.");
      setSelectedResearch(parsed.data.item);
    } catch (requestError) {
      setResearchError(requestError instanceof Error ? requestError.message : "Could not open this research report.");
    } finally {
      setResearchBusy(false);
    }
  }

  async function deletePastoralResearch(id: string, question: string) {
    if (!window.confirm(`Permanently delete the saved research for "${question}"? This cannot be undone.`)) return;
    setResearchBusy(true);
    setResearchError("");
    setResearchNotice("");
    try {
      const response = await fetch(`/api/ebook/pastoral-qa/research?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const body: unknown = await response.json();
      if (!response.ok) throw await responseError(response, body);
      const parsed = z.object({ deleted: z.literal(true) }).strict().safeParse(body);
      if (!parsed.success) throw new Error("Deleting the research report returned an invalid response.");
      setResearchItems((current) => current.filter((item) => item.id !== id));
      setSelectedResearch((current) => current?.id === id ? null : current);
      setResearchNotice("Saved pastoral research deleted.");
    } catch (deleteError) {
      setResearchError(deleteError instanceof Error ? deleteError.message : "Could not delete the research report.");
    } finally {
      setResearchBusy(false);
    }
  }

  async function saveProcessingSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedSettings = PastoralProcessingSettingsSchema.safeParse({
      questionsPerVideo: Number(settingsDraft.questionsPerVideo),
      answerMaxWords: Number(settingsDraft.answerMaxWords),
      sourceClipMaxSeconds: Number(settingsDraft.sourceClipMaxSeconds),
      organizationInstructions: settingsDraft.organizationInstructions,
    });
    if (!parsedSettings.success) {
      setError(parsedSettings.error.issues[0]?.message ?? "Enter valid processing preferences.");
      return;
    }
    setBusy("settings");
    setError("");
    setNotice("");
    try {
      const body = await postAction({ action: "save-settings", settings: parsedSettings.data });
      const saved = z.object({ settings: PastoralProcessingSettingsSchema }).safeParse(body);
      if (!saved.success) throw new Error("Saving the processing preferences returned an invalid response.");
      setDashboard((current) => current
        ? { ...current, processingSettings: saved.data.settings }
        : current);
      setSettingsDraft(settingsDraftFrom(saved.data.settings));
      setNotice("Processing preferences saved. They will guide future generation and topic suggestions.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save processing preferences.");
    } finally {
      setBusy("");
    }
  }

  async function refreshRecord(videoId = selectedVideoId) {
    const next = await loadDashboard(videoId);
    return next.record;
  }

  async function chooseSermon(videoId: string) {
    setSelectedVideoId(videoId);
    setError("");
    setNotice("");
    setLoading(true);
    try {
      await loadDashboard(videoId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this sermon.");
    } finally {
      setLoading(false);
    }
  }

  async function generateQuestions() {
    if (!selectedVideoId) return;
    setBusy("questions");
    setProgress("Reading the full sermon transcript in sections…");
    setError("");
    setNotice("");
    try {
      const body = await postAction({ action: "generate", videoId: selectedVideoId });
      const parsed = SermonPastoralRecordSchema.safeParse(body);
      if (!parsed.success) throw new Error("Question generation returned an invalid sermon record.");
      setDashboard((current) => current && ({ ...current, record: parsed.data }));
      setNotice(`Updated questions for this sermon. ${parsed.data.questions.length} question${parsed.data.questions.length === 1 ? "" : "s"} are currently stored; new generation follows your saved per-video limit.`);
    } catch (generationError) {
      setError(generationError instanceof Error ? generationError.message : "Could not generate sermon questions.");
    } finally {
      setBusy("");
      setProgress("");
    }
  }

  async function resetSelectedVideo() {
    if (!selectedVideoId) return;
    const questionCount = record?.questions.length ?? 0;
    const confirmed = window.confirm(
      `Delete all ${questionCount} generated questions and answers for "${selectedSermon?.title ?? "this sermon"}" and remove its answers from the published reader page? This cannot be undone.`,
    );
    if (!confirmed) return;
    setBusy("reset");
    setError("");
    setNotice("");
    try {
      const body = z.object({
        deletedQuestionCount: z.number().int().min(0),
        publishedAnswerCount: z.number().int().min(0),
        updatedAt: z.string().datetime(),
      }).parse(await postAction({ action: "reset", videoId: selectedVideoId }));
      await loadDashboard(selectedVideoId);
      setNotice(
        `Deleted ${body.deletedQuestionCount} generated question${body.deletedQuestionCount === 1 ? "" : "s"} and rebuilt the public document with ${body.publishedAnswerCount} remaining answers. Generate questions to start this sermon over.`,
      );
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Could not reset this processed sermon.");
    } finally {
      setBusy("");
    }
  }

  async function setSelectedSermonPublication(published: boolean) {
    if (!selectedVideoId || !record || busy) return;
    setBusy("sermon-publication");
    setError("");
    setNotice("");
    try {
      const body = z.object({
        published: z.boolean(),
        publishedCount: z.number().int().min(0),
        updatedAt: z.string().datetime(),
      }).parse(await postAction({
        action: "set-publication",
        videoId: selectedVideoId,
        published,
      }));
      setDashboard((current) => current?.record?.videoId === selectedVideoId
        ? {
          ...current,
          record: { ...current.record, published: body.published, updatedAt: body.updatedAt },
        }
        : current);
      setNotice(published
        ? `Published answers from “${selectedSermon?.title ?? "this sermon"}”. ${body.publishedCount} combined answers are now public.`
        : `Unpublished all answers from “${selectedSermon?.title ?? "this sermon"}”. The processed answers are retained; ${body.publishedCount} combined answers remain public.`);
    } catch (publicationError) {
      setError(publicationError instanceof Error ? publicationError.message : "Could not update this sermon’s publication status.");
    } finally {
      setBusy("");
    }
  }

  async function setQuestionSelected(question: SermonPastoralQuestion, selected: boolean) {
    if (!selectedVideoId) return;
    setDashboard((current) => current?.record ? ({
      ...current,
      record: {
        ...current.record,
        questions: current.record.questions.map((item) => item.id === question.id ? { ...item, selected } : item),
      },
    }) : current);
    setError("");
    setBusy(`selection-${question.id}`);
    try {
      const body = await postAction({
        action: "select",
        videoId: selectedVideoId,
        questionId: question.id,
        selected,
      });
      const parsed = SermonPastoralRecordSchema.safeParse(body);
      if (!parsed.success) throw new Error("Saving the question selection returned an invalid record.");
      setDashboard((current) => current && ({ ...current, record: parsed.data }));
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : "Could not save this selection.");
      await refreshRecord().catch(() => undefined);
    } finally {
      setBusy("");
    }
  }

  async function answerQuestions(questions: SermonPastoralQuestion[]) {
    if (!selectedVideoId || questions.length === 0) {
      setError("Select at least one generated question to answer.");
      return;
    }
    setBusy("answers");
    setError("");
    setNotice("");
    let completed = 0;
    try {
      for (const question of questions) {
        setProgress(`Answering question ${completed + 1} of ${questions.length}…`);
        const body = await postAction({
          action: "answer",
          videoId: selectedVideoId,
          questionId: question.id,
          includeBooks,
        });
        const parsed = SermonPastoralRecordSchema.safeParse(body);
        if (!parsed.success) throw new Error("Answer generation returned an invalid sermon record.");
        setDashboard((current) => current && ({ ...current, record: parsed.data }));
        completed += 1;
      }
      setNotice(`Generated ${completed} pastoral answer${completed === 1 ? "" : "s"} from this sermon.`);
    } catch (answerError) {
      setError(answerError instanceof Error
        ? `${answerError.message}${completed ? ` ${completed} answer(s) were saved; retry to continue.` : ""}`
        : "Could not generate the selected answers.");
    } finally {
      setBusy("");
      setProgress("");
    }
  }

  async function saveAnswer(question: SermonPastoralQuestion) {
    if (!selectedVideoId || !question.synopsis?.trim() || !question.answer?.trim()) return;
    setBusy(question.id);
    setError("");
    setNotice("");
    try {
      const body = await postAction({
        action: "save-answer",
        videoId: selectedVideoId,
        questionId: question.id,
        synopsis: question.synopsis,
        answer: question.answer,
      });
      const parsed = SermonPastoralRecordSchema.safeParse(body);
      if (!parsed.success) throw new Error("Saving the edited answer returned an invalid record.");
      setDashboard((current) => current && ({ ...current, record: parsed.data }));
      setDirtyIds((current) => ({ ...current, [question.id]: false }));
      setNotice("Answer edits saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the answer.");
    } finally {
      setBusy("");
    }
  }

  async function publishAllAnswers() {
    setBusy("publish");
    setError("");
    setNotice("");
    try {
      const body = z.object({
        publishedCount: z.number().int().min(0),
        publishedResearchCount: z.number().int().min(0),
        updatedAt: z.string().datetime(),
      }).parse(await postAction({ action: "publish" }));
      setNotice(`Published ${body.publishedCount} combined answers, including ${body.publishedResearchCount} previously published research reports.`);
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Could not publish the reader document.");
    } finally {
      setBusy("");
    }
  }

  async function setResearchPublication(item: PastoralLibraryResearchSummary) {
    if (researchBusy || busy || !researchListAvailable) return;
    const currentPublishedIds = researchItems.filter((saved) => saved.published).map((saved) => saved.id);
    const nextPublishedIds = item.published
      ? currentPublishedIds.filter((id) => id !== item.id)
      : [item.id, ...currentPublishedIds.filter((id) => id !== item.id)];
    setResearchBusy(true);
    setResearchError("");
    setResearchNotice("");
    try {
      const body = z.object({
        publishedCount: z.number().int().min(0),
        publishedResearchCount: z.number().int().min(0),
        updatedAt: z.string().datetime(),
      }).parse(await postAction({
        action: "publish",
        researchReportIds: nextPublishedIds,
      }));
      const publishedIds = new Set(nextPublishedIds);
      setResearchItems((current) => current.map((saved) => ({
        ...saved,
        published: publishedIds.has(saved.id),
      })));
      setResearchNotice(
        `${item.published ? "Unpublished" : "Published"} “${item.question}” ${item.published ? "from" : "to"} the public reader (${body.publishedResearchCount} research answers currently published).`,
      );
    } catch (publishError) {
      setResearchError(publishError instanceof Error ? publishError.message : "Could not publish this research answer.");
    } finally {
      setResearchBusy(false);
    }
  }

  function toggleTopicVideo(videoId: string, selected: boolean) {
    setError("");
    setTopicProposal(null);
    setTopicProposalPage(0);
    setSelectedTopicVideoIds((current) => selected
      ? [...new Set([...current, videoId])]
      : current.filter((id) => id !== videoId));
  }

  function selectVisibleTopicVideos(selected: boolean) {
    const visibleIds = new Set(visibleProcessedSermons.map((sermon) => sermon.videoId));
    const nextSelection = selected
      ? [...new Set([...selectedTopicVideoIds, ...visibleIds])]
      : selectedTopicVideoIds.filter((id) => !visibleIds.has(id));
    setError("");
    setTopicProposal(null);
    setTopicProposalPage(0);
    setSelectedTopicVideoIds(nextSelection);
  }

  async function suggestTopics() {
    if (!selectedTopicVideoIds.length) {
      setError("Select at least one processed sermon to organize.");
      return;
    }
    setBusy("topics");
    setProgress("Comparing the selected questions and answers to suggest shared topics…");
    setError("");
    setNotice("");
    setTopicProposal(null);
    try {
      const body = await postAction({ action: "suggest-topics", videoIds: selectedTopicVideoIds });
      const parsed = PastoralTopicProposalSchema.safeParse(body);
      if (!parsed.success) throw new Error("Topic suggestions returned an invalid format.");
      setTopicProposal(parsed.data);
      setTopicProposalPage(0);
      const changedCount = parsed.data.assignments.filter((item) => item.category !== item.previousCategory).length;
      setNotice(changedCount
        ? `The agent suggested topic changes for ${changedCount} question${changedCount === 1 ? "" : "s"}. Review them before applying.`
        : "The agent found no topic changes to suggest.");
    } catch (suggestionError) {
      setError(suggestionError instanceof Error ? suggestionError.message : "Could not suggest answer topics.");
    } finally {
      setBusy("");
      setProgress("");
    }
  }

  async function applyTopicSuggestions() {
    if (!topicProposal) return;
    const changedAssignments = topicProposal.assignments.filter((item) => item.category !== item.previousCategory);
    if (!changedAssignments.length) return;
    setBusy("apply-topics");
    setError("");
    setNotice("");
    try {
      const body = await postAction({
        action: "apply-topics",
        assignments: changedAssignments.map(({ videoId, questionId, category }) => ({ videoId, questionId, category })),
      });
      const result = ApplyTopicsResponseSchema.safeParse(body);
      if (!result.success) throw new Error("Saving the topic changes returned an invalid response.");
      setTopicProposal(null);
      setTopicProposalPage(0);
      setSelectedTopicVideoIds([]);
      const selectedRecordCategories = new Map(changedAssignments
        .filter((item) => item.videoId === selectedVideoId)
        .map((item) => [item.questionId, item.category]));
      setDashboard((current) => current?.record ? ({
        ...current,
        record: {
          ...current.record,
          updatedAt: new Date().toISOString(),
          questions: current.record.questions.map((question) => {
            const category = selectedRecordCategories.get(question.id);
            return category ? { ...question, category } : question;
          }),
        },
      }) : current);
      setNotice(`Updated topics for ${result.data.updatedQuestionCount} questions across ${result.data.updatedVideoCount} sermons. Publish the combined answers to update the public page.`);
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Could not save the suggested topics.");
    } finally {
      setBusy("");
    }
  }

  function editQuestion(id: string, patch: Partial<SermonPastoralQuestion>) {
    setDirtyIds((current) => ({ ...current, [id]: true }));
    setDashboard((current) => current?.record ? ({
      ...current,
      record: {
        ...current.record,
        questions: current.record.questions.map((question) => question.id === id
          ? { ...question, ...patch }
          : question),
      },
    }) : current);
  }

  const selectedQuestions = record?.questions.filter((question) => question.selected) ?? [];
  const answeredCount = record?.questions.filter((question) => question.answer).length ?? 0;
  const processedCount = dashboard?.sermons.filter((sermon) => sermon.processed).length ?? 0;
  const proposalPageSize = 100;
  const proposalPageCount = topicProposal
    ? Math.max(1, Math.ceil(topicProposal.assignments.length / proposalPageSize))
    : 0;
  const displayedTopicAssignments = topicProposal?.assignments.slice(
    topicProposalPage * proposalPageSize,
    (topicProposalPage + 1) * proposalPageSize,
  ) ?? [];
  const topicGroupCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const assignment of topicProposal?.assignments ?? []) {
      counts.set(assignment.category, (counts.get(assignment.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [topicProposal]);
  const groupedResearchSources = useMemo(() => {
    const groups = new Map<string, { videoId: string; title: string; sources: PastoralResearchSource[] }>();
    for (const source of selectedResearch?.sources ?? []) {
      const group = groups.get(source.videoId);
      if (group) group.sources.push(source);
      else groups.set(source.videoId, { videoId: source.videoId, title: source.title, sources: [source] });
    }
    return [...groups.values()];
  }, [selectedResearch]);
  const updateProposalCategory = (videoId: string, questionId: string, category: string) => {
    setTopicProposal((current) => current ? ({
      ...current,
      assignments: current.assignments.map((item) =>
        item.videoId === videoId && item.questionId === questionId
          ? { ...item, category }
          : item,
      ),
    }) : current);
  };

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-2xl border border-cyan-900/70 bg-slate-900/50 p-4 sm:p-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">Library processing agent</p>
          <h2 className="mt-1 text-lg font-semibold text-white">Set your processing preferences by chatting</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">
            The agent can inspect the selected sermon transcript and its processed questions and answers, and can recommend how to group answers across the library. You can also edit every preference directly below. Saved preferences guide future generation; existing answers change only when you organize or regenerate them.
          </p>
        </div>
        <form onSubmit={(event) => void saveProcessingSettings(event)} className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-semibold text-slate-400">
            Questions per sermon (1–20)
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={20}
              step={1}
              required
              value={settingsDraft.questionsPerVideo}
              onChange={(event) => setSettingsDraft((current) => ({ ...current, questionsPerVideo: event.target.value }))}
              className="mt-1 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white"
            />
          </label>
          <label className="text-xs font-semibold text-slate-400">
            Answer word limit (50–1200)
            <input
              type="number"
              inputMode="numeric"
              min={50}
              max={1200}
              step={1}
              required
              value={settingsDraft.answerMaxWords}
              onChange={(event) => setSettingsDraft((current) => ({ ...current, answerMaxWords: event.target.value }))}
              className="mt-1 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white"
            />
          </label>
          <label className="text-xs font-semibold text-slate-400">
            Source context window (60–600 sec)
            <input
              type="number"
              inputMode="numeric"
              min={60}
              max={600}
              step={1}
              required
              value={settingsDraft.sourceClipMaxSeconds}
              onChange={(event) => setSettingsDraft((current) => ({ ...current, sourceClipMaxSeconds: event.target.value }))}
              className="mt-1 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white"
            />
          </label>
          <label className="text-xs font-semibold text-slate-400 lg:row-span-2">
            Organization instructions
            <textarea
              value={settingsDraft.organizationInstructions}
              maxLength={1200}
              rows={4}
              onChange={(event) => setSettingsDraft((current) => ({ ...current, organizationInstructions: event.target.value }))}
              className="mt-1 min-h-28 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-base leading-relaxed text-white"
              placeholder="For example: Group by practical life situation and use short, consistent labels."
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={busy !== ""}
              className="min-h-12 w-full rounded-xl border border-cyan-700 px-4 text-sm font-bold text-cyan-100 disabled:opacity-50"
            >
              {busy === "settings" ? "Saving preferences…" : "Save preferences"}
            </button>
          </div>
        </form>
        <div
          aria-live="polite"
          className="max-h-64 space-y-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3"
        >
          {agentMessages.length === 0 ? (
            <p className="text-sm leading-relaxed text-slate-400">
              Try: “What does this sermon teach about forgiveness?”, “What questions and answers have been processed for this sermon?”, or “Recommend groups for the library’s answered questions.”
            </p>
          ) : agentMessages.map((message, index) => (
            <p
              key={`${message.role}-${index}`}
              className={`max-w-[95%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm leading-relaxed ${
                message.role === "user"
                  ? "ml-auto bg-cyan-900/50 text-cyan-50"
                  : "border border-slate-800 bg-slate-900 text-slate-200"
              }`}
            >
              {message.content}
            </p>
          ))}
          {agentBusy && <p role="status" className="text-sm text-cyan-200">Reading the library and responding…</p>}
        </div>
        <form onSubmit={(event) => void sendAgentMessage(event)} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="pastoral-agent-message" className="sr-only">Message the library processing agent</label>
          <input
            id="pastoral-agent-message"
            type="text"
            value={agentInput}
            onChange={(event) => setAgentInput(event.target.value)}
            maxLength={2000}
            placeholder="Tell the agent how you want the library processed…"
            className="min-h-12 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={agentBusy || !agentInput.trim()}
            className="min-h-12 rounded-xl bg-cyan-400 px-5 text-sm font-bold text-slate-950 disabled:opacity-50"
          >
            {agentBusy ? "Thinking…" : "Send"}
          </button>
        </form>
      </section>
      <section className="space-y-4 rounded-2xl border border-violet-900/70 bg-violet-950/15 p-4 sm:p-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-violet-300">Cross-sermon research</p>
          <h2 className="mt-1 text-lg font-semibold text-white">Ask across published sermons</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">
            The server scans every published sermon transcript within its configured start and end times, then saves an organized, cited answer and groups its source passages by video. Publish or unpublish each answer directly beside its saved question.
          </p>
        </div>
        <form onSubmit={(event) => void researchPublishedSermons(event)} className="space-y-2">
          <label htmlFor="pastoral-library-question" className="block text-sm font-medium text-slate-300">
            Pastoral question
            <textarea
              id="pastoral-library-question"
              value={researchQuestion}
              onChange={(event) => setResearchQuestion(event.target.value)}
              maxLength={300}
              rows={3}
              disabled={researchBusy}
              placeholder="For example: How have I taught about forgiving someone who hurt us?"
              className="mt-2 min-h-24 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-base leading-relaxed text-white placeholder:text-slate-500 disabled:opacity-50"
            />
          </label>
          <button
            type="submit"
            disabled={researchBusy || researchQuestion.trim().length < 4}
            className="min-h-12 rounded-xl bg-violet-400 px-5 text-sm font-bold text-slate-950 disabled:opacity-50"
          >
            {researchBusy ? "Searching published sermons…" : "Research this question"}
          </button>
        </form>
        {researchBusy && (
          <p role="status" className="rounded-xl border border-violet-900 bg-slate-950/50 p-3 text-sm text-violet-100">
            Scanning published sermons within their configured boundaries and analyzing matching passages…
          </p>
        )}
        {researchError && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-3 text-sm text-rose-200">{researchError}</p>}
        {researchNotice && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-3 text-sm text-emerald-200">{researchNotice}</p>}

        <div className={selectedResearch
          ? "grid items-start gap-4 lg:grid-cols-[minmax(18rem,0.9fr)_minmax(0,1.5fr)]"
          : "grid grid-cols-1 items-start gap-4"}
        >
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-white">Saved research questions</h3>
            {researchLoading ? (
              <p className="text-sm text-slate-400">Loading saved research…</p>
            ) : researchItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-700 p-4 text-sm text-slate-400">
                Your saved cross-sermon answers will appear here.
              </p>
            ) : (
              <ul
                className={`${selectedResearch ? "space-y-2" : "grid gap-3 sm:grid-cols-2"} max-h-[28rem] overflow-y-auto overscroll-contain`}
                style={{ WebkitOverflowScrolling: "touch" }}
              >
                {researchItems.map((item) => (
                  <li key={item.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-2">
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => void openPastoralResearch(item.id)}
                        disabled={researchBusy || busy !== ""}
                        aria-pressed={selectedResearch?.id === item.id}
                        className={`min-h-12 w-full rounded-lg border px-3 py-2 text-left disabled:opacity-50 ${
                          selectedResearch?.id === item.id
                            ? "border-violet-700 bg-violet-950/40"
                            : "border-slate-800 bg-slate-950/50"
                        }`}
                      >
                        <span className="block font-semibold text-white">{item.question}</span>
                        <span className="mt-1 block text-xs text-slate-400">
                          {item.matchedVideoCount} videos · {item.sourceCount} passages · scanned {item.searchedSermonCount} sermons
                        </span>
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => void setResearchPublication(item)}
                          disabled={researchBusy || busy !== "" || !researchListAvailable}
                          className={`min-h-12 w-full rounded-xl border px-4 text-sm font-bold disabled:opacity-50 ${
                            item.published
                              ? "border-amber-800 text-amber-200"
                              : "border-emerald-800 text-emerald-200"
                          }`}
                        >
                          {researchBusy ? "Working…" : item.published ? "Unpublish" : "Publish"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deletePastoralResearch(item.id, item.question)}
                          disabled={researchBusy || busy !== "" || item.published}
                          aria-label={`Delete saved research: ${item.question}`}
                          title={item.published ? "Unpublish this answer before deleting it." : undefined}
                          className="min-h-12 w-full rounded-xl border border-rose-900 px-2 text-xs font-semibold text-rose-200 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {selectedResearch && (
            <section aria-label="Pastoral research answer" className="min-w-0">
              <article className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <header>
                  <h3 className="text-lg font-bold text-white">{selectedResearch.question}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-violet-100">
                    <span className="mr-2 text-[10px] font-bold uppercase tracking-wider text-violet-300">Overview</span>
                    {selectedResearch.summary}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">
                    Scanned {selectedResearch.searchedSermonCount} published sermons within their saved time boundaries; found {selectedResearch.matchedVideoCount} relevant videos.
                  </p>
                </header>
                <div className="space-y-3">
                  {selectedResearch.sections.map((section, index) => (
                    <section key={`${section.heading}-${index}`} className="space-y-1 border-t border-slate-800 pt-3">
                      <h4 className="font-semibold text-white">{section.heading}</h4>
                      {section.subtitle && <p className="text-sm italic leading-relaxed text-violet-200">{section.subtitle}</p>}
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-300">{section.answer}</p>
                    </section>
                  ))}
                </div>
                <section className="space-y-3 border-t border-slate-800 pt-3">
                  <h4 className="font-semibold text-white">Videos supporting this answer</h4>
                  {groupedResearchSources.map((group) => (
                    <div key={group.videoId} className="space-y-2 rounded-lg border border-slate-800 p-3">
                      <h5 className="text-sm font-semibold text-amber-200">{group.title}</h5>
                      <ul className="space-y-2">
                        {group.sources.map((source) => (
                          <li key={source.ref}>
                            <a
                              href={source.href}
                              className="block min-h-12 rounded-lg bg-slate-900 p-3 text-sm text-cyan-100 underline-offset-2 focus-visible:underline"
                            >
                              <span className="font-semibold">
                                [{source.ref}] Watch {formatTime(source.startSeconds)}–{formatTime(source.endSeconds)}
                              </span>
                              <span className="mt-1 block text-xs leading-relaxed text-slate-400">{source.excerpt}</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              </article>
            </section>
          )}
        </div>
      </section>
      <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center">
        <div>
          <h2 className="text-lg font-semibold text-white">Process published sermons</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">
            Choose one sermon at a time. The agent reads every transcript section, suggests practical life questions, then answers the ones you choose.
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {dashboard?.sermons.length ?? 0} published sermons · {processedCount} processed
          </p>
        </div>
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-400">
            Find a sermon
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search published sermon titles…"
              className="mt-1 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white"
            />
          </label>
          <label className="block text-xs font-semibold text-slate-400">
            Published sermon
            <select
              value={selectedVideoId}
              onChange={(event) => void chooseSermon(event.target.value)}
              disabled={loading || visibleSermons.length === 0}
              className="mt-1 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white"
            >
              <option value="">Select a sermon</option>
              {sermonOptions.map((sermon) => (
                <option key={sermon.videoId} value={sermon.videoId}>
                  {sermon.title}{sermon.processed ? " · processed" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-400">
            Show sermons
            <select
              value={sermonFilter}
              onChange={(event) => {
                const parsed = SermonFilterSchema.safeParse(event.target.value);
                if (parsed.success) setSermonFilter(parsed.data);
              }}
              className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white"
            >
              <option value="all">All published sermons</option>
              <option value="unprocessed">Not processed yet</option>
              <option value="processed">Already processed</option>
            </select>
          </label>
        </div>
      </section>

      <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div>
          <h3 className="font-semibold text-white">Publish the combined reader document</h3>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">
            Publish answered per-sermon questions together. Cross-sermon research answers are published or unpublished beside their saved question above.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void publishAllAnswers()}
          disabled={loading || busy !== "" || researchBusy}
          className="min-h-12 rounded-xl bg-emerald-400 px-5 text-sm font-bold text-slate-950 disabled:opacity-50"
        >
          {busy === "publish" ? "Publishing…" : "Publish combined answers"}
        </button>
      </section>

      <details className="rounded-2xl border border-slate-800 bg-slate-900/40">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-white sm:px-5">
          <span>Organize topics across processed sermons</span>
          <span className="shrink-0 text-xs text-cyan-200">{selectedTopicVideoIds.length} selected</span>
        </summary>
        <div className="space-y-4 border-t border-slate-800 p-4 sm:p-5">
          <p className="text-sm leading-relaxed text-slate-400">
            Select all visible processed sermons or a smaller set. The organizer reviews every answered question across those sermons (up to 10,000), proposes reusable group labels in batches, and leaves answers unchanged. Review or rename the groups before applying, then publish the combined answers.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => selectVisibleTopicVideos(true)}
              disabled={visibleProcessedSermons.length === 0 || busy !== ""}
              className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50"
            >
              Select all visible processed
            </button>
            <button
              type="button"
              onClick={() => selectVisibleTopicVideos(false)}
              disabled={selectedTopicVideoIds.length === 0 || busy !== ""}
              className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50"
            >
              Clear visible selection
            </button>
          </div>
          {visibleProcessedSermons.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-700 p-4 text-sm text-slate-400">
              No processed sermons match the current search.
            </p>
          ) : (
            <ul className="grid max-h-80 grid-cols-1 gap-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/50 p-2 lg:grid-cols-2">
              {visibleProcessedSermons.map((sermon) => (
                <li key={sermon.videoId}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm text-slate-200">
                    <input
                      type="checkbox"
                      checked={selectedTopicVideoIds.includes(sermon.videoId)}
                      disabled={busy !== ""}
                      onChange={(event) => toggleTopicVideo(sermon.videoId, event.target.checked)}
                      className="h-5 w-5 shrink-0 accent-cyan-400"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{sermon.title}</span>
                      <span className="block text-xs text-slate-500">Processed sermon</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => void suggestTopics()}
            disabled={busy !== "" || selectedTopicVideoIds.length === 0}
            className="min-h-12 rounded-xl bg-cyan-400 px-5 text-sm font-bold text-slate-950 disabled:opacity-50"
          >
            {busy === "topics" ? "Suggesting topics…" : `Suggest topics for ${selectedTopicVideoIds.length} sermons`}
          </button>
          {topicProposal && (
            <section className="space-y-3 rounded-xl border border-cyan-900/70 bg-slate-950/70 p-3 sm:p-4">
              <div>
                <h3 className="font-semibold text-white">Review answer groups</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  {topicProposal.assignments.filter((item) => item.category !== item.previousCategory).length} group changes suggested across {topicProposal.assignments.length} answered questions. Edit a group label to merge answers into that group; answers and sources will not be changed.
                </p>
                <p className="mt-2 text-xs leading-relaxed text-cyan-100">
                  {topicGroupCounts.length} suggested groups: {topicGroupCounts.slice(0, 12).map(([category, count]) => `${category} (${count})`).join(" · ")}
                  {topicGroupCounts.length > 12 ? ` · and ${topicGroupCounts.length - 12} more` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">
                  Showing {topicProposalPage * proposalPageSize + 1}–{Math.min((topicProposalPage + 1) * proposalPageSize, topicProposal.assignments.length)} of {topicProposal.assignments.length}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setTopicProposalPage((page) => Math.max(0, page - 1))}
                    disabled={topicProposalPage === 0 || busy !== ""}
                    className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopicProposalPage((page) => Math.min(proposalPageCount - 1, page + 1))}
                    disabled={topicProposalPage >= proposalPageCount - 1 || busy !== ""}
                    className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
              <ul className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto lg:grid-cols-2">
                {displayedTopicAssignments.map((item) => (
                  <li key={`${item.videoId}-${item.questionId}`} className="rounded-lg border border-slate-800 p-3">
                    <p className="text-sm leading-relaxed text-slate-200">{item.question}</p>
                    <label className="mt-2 block text-xs font-semibold text-slate-400">
                      Group
                      <input
                        type="text"
                        value={item.category}
                        maxLength={80}
                        onChange={(event) => updateProposalCategory(item.videoId, item.questionId, event.target.value)}
                        className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-cyan-100"
                      />
                    </label>
                    <p className="mt-1 text-xs text-slate-500">Current group: {item.previousCategory}</p>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void applyTopicSuggestions()}
                  disabled={busy !== ""
                    || topicProposal.assignments.every((item) => item.category === item.previousCategory)
                    || topicProposal.assignments.some((item) => !item.category.trim())}
                  className="min-h-12 rounded-xl bg-emerald-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"
                >
                  {busy === "apply-topics" ? "Saving groups…" : "Apply groups"}
                </button>
                <button
                  type="button"
                  onClick={() => setTopicProposal(null)}
                  disabled={busy !== ""}
                  className="min-h-12 rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50"
                >
                  Discard suggestions
                </button>
              </div>
            </section>
          )}
        </div>
      </details>

      {error && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-3 text-sm text-emerald-200">{notice}</p>}
      {progress && <p role="status" className="rounded-xl border border-cyan-900 bg-cyan-950/30 p-3 text-sm text-cyan-100">{progress}</p>}

      {loading ? (
        <p className="py-10 text-center text-sm text-slate-400">Loading published sermons…</p>
      ) : dashboard?.sermons.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">
          No published sermons with transcript boundaries are available. Publish a sermon and set its sermon start and end in Video Studio first.
        </p>
      ) : selectedSermon ? (
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/30 p-4 sm:p-5">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,0.8fr)] lg:items-start">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                {selectedSermon.processed ? "Previously processed" : "Ready to process"}
                {record && ` · ${record.published ? "answers published" : "answers unpublished"}`}
                {` · Pastor Joshua's sermon starts ${formatTime(selectedSermon.sermonStartSeconds)}`}
              </p>
              <h3 className="mt-1 text-lg font-semibold text-white">{selectedSermon.title}</h3>
              <a
                href={libraryVideoHref({
                  videoId: selectedSermon.videoId,
                  startSeconds: selectedSermon.sermonStartSeconds,
                  endSeconds: selectedSermon.sermonEndSeconds,
                })}
                className="mt-2 inline-flex min-h-12 items-center text-sm font-semibold text-amber-300 underline underline-offset-2"
              >
                Watch Pastor Joshua's sermon in the Library
              </a>
            </div>
            <div className="aspect-video overflow-hidden rounded-xl border border-slate-800 bg-black">
              <iframe
                title={`Watch ${selectedSermon.title}`}
                src={`https://www.youtube-nocookie.com/embed/${selectedSermon.videoId}?start=${Math.floor(selectedSermon.sermonStartSeconds)}`}
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => void generateQuestions()}
              disabled={busy !== ""}
              className="min-h-12 rounded-xl bg-cyan-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"
            >
              {busy === "questions"
                ? "Reading this sermon…"
                : selectedSermon.processed
                  ? "Refresh questions & source clips"
                  : "Generate possible questions"}
            </button>
            <button
              type="button"
              onClick={() => void setSelectedSermonPublication(!record?.published)}
              disabled={busy !== "" || !record || !record.questions.some((question) => question.answer?.trim() && question.synopsis?.trim())}
              className={`min-h-12 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50 ${record?.published ? "border-amber-800 text-amber-200" : "border-emerald-800 text-emerald-200"}`}
            >
              {busy === "sermon-publication" ? "Updating publication…" : record?.published ? "Unpublish sermon answers" : "Publish sermon answers"}
            </button>
            <button
              type="button"
              onClick={() => void resetSelectedVideo()}
              disabled={busy !== "" || !selectedSermon.processed}
              className="min-h-12 rounded-xl border border-rose-800 px-4 text-sm font-semibold text-rose-200 disabled:opacity-50"
            >
              {busy === "reset" ? "Resetting sermon…" : "Delete questions & reset"}
            </button>
            <label className="flex min-h-12 items-center gap-2 px-2 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={includeBooks}
                onChange={(event) => setIncludeBooks(event.target.checked)}
                className="h-5 w-5 accent-cyan-400"
              />
              Include published books when answering
            </label>
            <span className="text-xs text-slate-500">Questions always come from this sermon.</span>
          </div>

          {record && record.questions.length > 0 && (
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="font-semibold text-white">Possible life questions</h4>
                  <p className="mt-1 text-xs text-slate-500">{answeredCount} of {record.questions.length} answered</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void answerQuestions(record.questions)}
                    disabled={busy !== ""}
                    className="min-h-12 rounded-xl border border-cyan-700 px-4 text-sm font-semibold text-cyan-100 disabled:opacity-50"
                  >
                    Answer all
                  </button>
                  <button
                    type="button"
                    onClick={() => void answerQuestions(selectedQuestions)}
                    disabled={busy !== "" || selectedQuestions.length === 0}
                    className="min-h-12 rounded-xl bg-cyan-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"
                  >
                    Answer selected ({selectedQuestions.length})
                  </button>
                </div>
              </div>
              {record.questions.map((question) => {
                const questionBusy = busy === question.id;
                return (
                  <article key={question.id} className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                    <label className="flex min-h-12 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={question.selected}
                        disabled={busy !== ""}
                        onChange={(event) => void setQuestionSelected(question, event.target.checked)}
                        className="h-5 w-5 accent-cyan-400"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-cyan-300">{question.category}</span>
                        <span className="block font-semibold text-white">{question.question}</span>
                      </span>
                      {question.answer && <span className="shrink-0 rounded-full border border-emerald-800 px-2 py-1 text-[10px] font-bold uppercase text-emerald-300">Answered</span>}
                    </label>

                    {question.answer ? (
                      <div className="space-y-3 border-t border-slate-800 pt-3">
                        <label className="block text-sm font-medium text-slate-300">
                          Brief synopsis
                          <textarea
                            value={question.synopsis ?? ""}
                            maxLength={800}
                            rows={2}
                            onChange={(event) => editQuestion(question.id, { synopsis: event.target.value })}
                            className="mt-1 min-h-20 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-base leading-relaxed text-white"
                          />
                        </label>
                        <label className="block text-sm font-medium text-slate-300">
                          Pastoral answer
                          <textarea
                            value={question.answer}
                            maxLength={20000}
                            rows={6}
                            onChange={(event) => editQuestion(question.id, { answer: event.target.value })}
                            className="mt-1 min-h-32 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-base leading-relaxed text-white"
                          />
                        </label>
                        {question.sources.length > 0 && (
                          <ul className="space-y-2">
                            {question.sources.map((source) => (
                              <li key={`${source.ref}-${source.href}`}>
                                <a
                                  href={source.href}
                                  target={source.href.startsWith("https://") ? "_blank" : undefined}
                                  rel={source.href.startsWith("https://") ? "noreferrer" : undefined}
                                  className="block min-h-12 rounded-lg border border-slate-800 p-3 text-sm"
                                >
                                  <span className="font-semibold text-amber-300">
                                    [{source.ref}] {source.kind === "video" ? "Pastor Joshua · " : ""}{source.title}
                                  </span>
                                  <span className="mt-1 block text-xs leading-relaxed text-slate-400">{source.excerpt}</span>
                                </a>
                              </li>
                            ))}
                          </ul>
                        )}
                        {dirtyIds[question.id] && (
                          <button
                            type="button"
                            onClick={() => void saveAnswer(question)}
                            disabled={busy !== ""}
                            className="min-h-12 rounded-xl bg-emerald-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"
                          >
                            {busy === question.id ? "Saving…" : "Save answer edits"}
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">
                        Source excerpt: {formatTime(question.startSeconds)}–{formatTime(question.endSeconds)} in this sermon.
                      </p>
                    )}
                    {questionBusy && <p role="status" className="text-sm text-cyan-200">Generating a sermon-grounded answer…</p>}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <p className="rounded-2xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">
          Select a published sermon to start processing it.
        </p>
      )}
    </div>
  );
}
