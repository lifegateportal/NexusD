"use client";

import { Suspense, useState, useCallback, useRef, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { EbookPipeline } from "@/app/components/EbookPipeline";
import { EbookProjectsPanel } from "@/app/components/EbookProjectsPanel";
import { AssistantPanel } from "@/app/components/AssistantPanel";
import { ManuscriptEditor } from "@/app/components/ManuscriptEditor";
import { NexusLMPanel } from "@/app/components/NexusLMPanel";
import { NexusNav } from "@/app/components/NexusNav";
import { StatusBar } from "@/app/components/StatusBar";
import { SiteConfigSchema } from "@/lib/schemas/site-config";
import { EbookManifestSchema, EbookJobStateSchema } from "@/lib/schemas/ebook";
import type { EbookManifest, EbookJobState } from "@/lib/schemas/ebook";
import type { SiteConfig } from "@/lib/schemas/site-config";
import type { EbookPipelineSnapshot } from "@/app/components/EbookPipeline";
import {
  listEbookProjectSummaries,
  getEbookProject,
  saveEbookProject,
  deleteEbookProject,
  generateEbookProjectId,
} from "@/lib/ebook-project-store";
import type { EbookProject } from "@/lib/ebook-project-store";
import {
  loadProjectOrganization,
  loadLatestProjectOrganization,
  makeProjectFolder,
  createProjectOrganization,
  saveProjectOrganization,
  normalizeProjectFolderId,
  removeSyntheticRecoveredFolders,
  storeProjectOrganization,
  fetchProjectOrganizationFromCloud,
  syncProjectOrganizationToCloud,
  UNFILED_FOLDER_ID,
  type ProjectFolder,
} from "@/lib/project-organization-store";
import { fetchProjectFromCloud, listProjects, saveProject } from "@/lib/project-store";
import {
  getEbookJob,
  saveEbookJobLocally,
  setActiveEbookJobId,
} from "@/lib/ebook-job-store";

const JOB_STATE_KEY = "nexus_ebook_job_state"; // Legacy cache; IndexedDB is authoritative.
const JOB_STORAGE_KEY = "nexus_ebook_current_job";
const PENDING_MOUNT_KEY = "nexus_ebook_pending_mount";
const VOICE_STUDIO_STORAGE_PREFIX = "nexus_voice_studio_";
const VALID_JOB_STATUSES = new Set([
  "idle", "transcribing", "filtering", "analyzing", "mapping",
  "architecting", "assigning", "writing", "polishing",
  "frontmatter", "exporting", "complete", "failed",
]);

function hasResumableProgress(job: EbookJobState | null): boolean {
  if (!job) return false;
  return Boolean(
    job.masterTranscript ||
    job.transcripts.length > 0 ||
    job.voiceDNA ||
    job.contentMap ||
    job.architecture ||
    job.sectionAssignments.length > 0 ||
    job.sections.length > 0 ||
    job.chapters.length > 0 ||
    job.frontMatter
  );
}

function canBuildCompletedManifest(job: EbookJobState | null): job is EbookJobState {
  if (!job) return false;
  return Boolean(job.frontMatter && (job.chapters?.length ?? 0) > 0);
}

function getNexusLMTranscripts(job: EbookJobState | null): Array<{ label: string; text: string }> {
  if (!job) return [];
  const transcripts = (Array.isArray(job.transcripts) ? job.transcripts : [])
    .filter((transcript) => (
      typeof transcript?.label === "string" &&
      typeof transcript?.text === "string" &&
      transcript.label.trim().length > 0 &&
      transcript.text.trim().length > 0
    ))
    .map((transcript) => ({ label: transcript.label.trim(), text: transcript.text }));
  const masterTranscript = typeof job.masterTranscript === "string" ? job.masterTranscript : "";
  if (transcripts.length > 0) return transcripts;
  if (!masterTranscript.trim()) return [];

  const chunks = masterTranscript.split(/\n\n\u2550{5,}\n\n/);
  const parsed = chunks.map((chunk, index) => {
    const match = chunk.match(/^\[([^\]]+)\]\n([\s\S]*)$/);
    return {
      label: match?.[1] ?? `Master transcript ${index + 1}`,
      text: (match?.[2] ?? chunk).trim(),
    };
  }).filter((transcript) => transcript.text.length > 0);

  return parsed.length > 0 ? parsed : [{ label: "Master transcript", text: masterTranscript }];
}

function deriveManifestIdentity(job: EbookJobState, fallbackTitle?: string): {
  bookTitle: string;
  subtitle: string;
  authorName: string;
} {
  const chapterTitle = (job.chapters ?? [])
    .map((chapter) => chapter.title?.trim() ?? "")
    .find((title) => title.length > 0);

  return {
    bookTitle: (job.manifestMetadata?.bookTitle ?? job.architecture?.bookTitle ?? fallbackTitle ?? chapterTitle ?? "Untitled").trim(),
    subtitle: (job.manifestMetadata?.subtitle ?? job.architecture?.subtitle ?? "A transcript-grounded teaching journey").trim(),
    authorName: (job.manifestMetadata?.authorName ?? job.architecture?.authorName ?? "the Author").trim(),
  };
}

function buildManifestFromCompletedJob(
  job: EbookJobState,
  options?: {
    fallbackTitle?: string;
    coverImageUrl?: string | null;
    authorImageUrl?: string | null;
    narrationUrls?: Record<string, string>;
  }
): EbookManifest {
  const identity = deriveManifestIdentity(job, options?.fallbackTitle);
  return {
    jobId: job.jobId,
    bookTitle: identity.bookTitle,
    subtitle: identity.subtitle,
    authorName: identity.authorName,
    frontMatter: job.frontMatter!,
    chapters: job.chapters ?? [],
    totalWordCount: (job.chapters ?? []).reduce((sum, chapter) => sum + (chapter.totalWordCount ?? 0), 0),
    allQuotes: job.contentMap?.allQuotes ?? [],
    generatedAt: job.updatedAt ?? new Date().toISOString(),
    selectedTemplate: "devotional",
    printSpec: EbookManifestSchema.shape.printSpec.parse({ trimSize: "6x9", runningHeaders: true }),
    coverImageUrl: options?.coverImageUrl ?? null,
    authorImageUrl: options?.authorImageUrl ?? null,
    narrationUrls: options?.narrationUrls,
    backMatter: job.backMatter ?? null,
  };
}

type Tab = "pipeline" | "projects" | "manuscript" | "nexuslm";

export default function EbookPage() {
  return (
    <Suspense fallback={(
      <div className="flex h-dvh items-center justify-center bg-shell-950 text-sm text-slate-400">
        Loading book workspace...
      </div>
    )}>
      <EbookPageClient />
    </Suspense>
  );
}

function EbookPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<Tab>("pipeline");
  const [ebookManifest, setEbookManifest] = useState<EbookManifest | null>(null);
  const [ebookPipelineSnapshot, setEbookPipelineSnapshot] = useState<EbookPipelineSnapshot | null>(null);
  const [ebookJobState, setEbookJobState] = useState<EbookJobState | null>(null);
  const liveJobStateRef = useRef<EbookJobState | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [siteConfig] = useState<SiteConfig>(() => SiteConfigSchema.parse({}));

  // Project persistence
  const [projects, setProjects] = useState<EbookProject[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string>("");
  const [hasContinueState, setHasContinueState] = useState(false);
  const [folders, setFolders] = useState<ProjectFolder[]>([]);
  const [folderSyncError, setFolderSyncError] = useState<string | null>(null);
  // Incrementing this key remounts <EbookPipeline> so it re-reads the active checkpoint.
  const [pipelineKey, setPipelineKey] = useState(0);
  const hydratedLoadRef = useRef<string | null>(null);

  const loadFullEbookProject = useCallback(async (id: string): Promise<EbookProject | null> => {
    const localProject = await getEbookProject(id);
    const remoteSnapshot = await fetchProjectFromCloud(id).catch(() => null);
    const remoteRaw = remoteSnapshot?.ebookJobState;
    const remoteJob = EbookJobStateSchema.safeParse(
      typeof remoteRaw === "string"
        ? (() => {
            try {
              return JSON.parse(remoteRaw) as unknown;
            } catch {
              return null;
            }
          })()
        : remoteRaw,
    );
    if (
      remoteSnapshot &&
      remoteJob.success &&
      (!localProject || Date.parse(remoteSnapshot.updatedAt) > Date.parse(localProject.updatedAt))
    ) {
      const remoteProject: EbookProject = {
        id: remoteSnapshot.id,
        name: remoteSnapshot.name,
        createdAt: remoteSnapshot.createdAt,
        updatedAt: remoteSnapshot.updatedAt,
        folderId: remoteSnapshot.folderId,
        bookTitle: remoteJob.data.manifestMetadata?.bookTitle ?? remoteJob.data.architecture?.bookTitle ?? remoteSnapshot.name,
        chapterCount: remoteJob.data.chapters.length,
        totalWordCount: remoteJob.data.chapters.reduce((sum, chapter) => sum + (chapter.totalWordCount ?? 0), 0),
        status: remoteJob.data.status,
        jobState: remoteJob.data,
        publishedSlug: remoteSnapshot.publishedSlug,
        coverImageUrl: remoteSnapshot.coverImageUrl,
        authorImageUrl: remoteSnapshot.authorImageUrl,
      };
      await saveEbookProject(remoteProject, { touchUpdatedAt: false });
      return remoteProject;
    }
    return localProject && !localProject.summaryOnly ? localProject : null;
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const raw = localStorage.getItem(JOB_STATE_KEY);
        const parsed = raw ? EbookJobStateSchema.safeParse(JSON.parse(raw)) : null;
        if (parsed?.success) {
          if (liveJobStateRef.current) return;
          liveJobStateRef.current = parsed.data;
          setEbookJobState(parsed.data);
          return;
        }
        const jobId = localStorage.getItem(JOB_STORAGE_KEY);
        if (!jobId) return;
        const storedJob = await getEbookJob(jobId);
        if (!storedJob) return;
        if (liveJobStateRef.current) return;
        liveJobStateRef.current = storedJob;
        setEbookJobState(storedJob);
      } catch {
        // The pipeline will report a fresh state when it mounts.
      }
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      let organization = await loadProjectOrganization().catch(() => (
        createProjectOrganization([], new Date(0).toISOString())
      ));
      try {
        const remoteOrganization = await fetchProjectOrganizationFromCloud();
        if (
          remoteOrganization &&
          new Date(remoteOrganization.updatedAt).getTime() > new Date(organization.updatedAt).getTime()
        ) {
          await storeProjectOrganization(remoteOrganization);
          organization = remoteOrganization;
        } else if (!remoteOrganization || new Date(organization.updatedAt).getTime() > new Date(remoteOrganization.updatedAt).getTime()) {
          organization = await syncProjectOrganizationToCloud(organization);
          await storeProjectOrganization(organization);
        }
      } catch (error) {
        setFolderSyncError(error instanceof Error ? error.message : "Could not synchronize folders.");
      }
      const cleanedFolders = removeSyntheticRecoveredFolders(organization.folders);
      if (cleanedFolders.length !== organization.folders.length) {
        organization = await saveProjectOrganization(cleanedFolders);
        try {
          organization = await syncProjectOrganizationToCloud(organization);
          await storeProjectOrganization(organization);
        } catch (error) {
          setFolderSyncError(error instanceof Error ? error.message : "Could not synchronize cleaned folders.");
        }
      }

      const localProjects = await listEbookProjectSummaries().catch(() => []);
      const normalizedLocal = localProjects.map((project) => ({
        ...project,
        folderId: normalizeProjectFolderId(project.folderId, organization.folders),
      }));
      setFolders(organization.folders);
      for (const project of normalizedLocal) {
        const storedProject = localProjects.find((existing) => existing.id === project.id);
        if (storedProject?.folderId !== project.folderId) {
          const fullProject = await getEbookProject(project.id).catch(() => null);
          if (fullProject) {
            await saveEbookProject({ ...fullProject, folderId: project.folderId }, { touchUpdatedAt: false }).catch(() => {});
          }
        }
      }
      setProjects(normalizedLocal);

      try {
        const res = await fetch("/api/projects?kind=projects&summary=1", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok) return;

        const payload = await res.json() as {
          projects?: Array<{
            id?: string;
            name?: string;
            createdAt?: string;
            updatedAt?: string;
            ebookJobState?: unknown;
            jobState?: unknown;
            publishedSlug?: string;
            coverImageUrl?: string;
            authorImageUrl?: string;
            folderId?: string;
            hasEbookContent?: boolean;
            ebookChapterCount?: number;
            ebookTotalWordCount?: number;
            ebookStatus?: string;
          }>;
          deletedProjectIds?: string[];
        };

        const remote = Array.isArray(payload.projects)
          ? payload.projects.filter((item) => item.hasEbookContent)
          : [];
        const deletedIds = new Set(payload.deletedProjectIds ?? []);
        if (deletedIds.size > 0) {
          for (const id of deletedIds) {
            await deleteEbookProject(id).catch(() => {});
          }
        }
        const activeLocal = localProjects.filter((project) => !deletedIds.has(project.id));
        const localById = new Map(activeLocal.map((p) => [p.id, p]));
        const mergedById = new Map(activeLocal.map((project) => [project.id, project]));

        for (const item of remote) {
          if (!item.id || !item.name) continue;
          const existing = localById.get(item.id);
          const remoteTs = new Date(item.updatedAt ?? item.createdAt ?? 0).getTime();
          if (existing && new Date(existing.updatedAt).getTime() > remoteTs) continue;
          const createdAt = item.createdAt ?? new Date().toISOString();
          const updatedAt = item.updatedAt ?? createdAt;
          const status = item.ebookStatus && VALID_JOB_STATUSES.has(item.ebookStatus)
            ? item.ebookStatus
            : "idle";
          const summaryProject: EbookProject = {
            id: item.id,
            name: item.name,
            createdAt,
            updatedAt,
            bookTitle: item.name,
            chapterCount: item.ebookChapterCount ?? 0,
            totalWordCount: item.ebookTotalWordCount ?? 0,
            status,
            jobState: EbookJobStateSchema.parse({
              jobId: item.id,
              status,
              createdAt,
              updatedAt,
            }),
            publishedSlug: item.publishedSlug ?? existing?.publishedSlug,
            coverImageUrl: item.coverImageUrl ?? existing?.coverImageUrl,
            authorImageUrl: item.authorImageUrl ?? existing?.authorImageUrl,
            folderId: normalizeProjectFolderId(
              item.folderId ?? existing?.folderId,
              organization.folders,
            ),
            summaryOnly: true,
          };
          mergedById.set(item.id, summaryProject);
        }
        setProjects(Array.from(mergedById.values()).sort(
          (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
        ));
      } catch {
        // Cloud sync is best-effort; local projects remain usable offline.
      }
    })();
  }, []);

  const requestedTab = searchParams.get("tab");
  const requestedLoad = searchParams.get("load");
  useEffect(() => {
    if (requestedTab === "projects" || requestedTab === "pipeline" || requestedTab === "manuscript" || requestedTab === "nexuslm") {
      setActiveTab(requestedTab as Tab);
      return;
    }
    setActiveTab("pipeline");
  }, [requestedTab]);

  useEffect(() => {
    void (async () => {
      try {
        const raw = localStorage.getItem(PENDING_MOUNT_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as {
          projectId?: string;
          projectName?: string;
          jobState?: unknown;
          ebookManifest?: unknown;
          coverImageUrl?: string | null;
          authorImageUrl?: string | null;
          ts?: number;
        };
        if (typeof parsed.ts !== "number" || Date.now() - parsed.ts > 120000) {
          localStorage.removeItem(PENDING_MOUNT_KEY);
          return;
        }
        const jobParsed = EbookJobStateSchema.safeParse(parsed.jobState);
        if (!jobParsed.success) {
          localStorage.removeItem(PENDING_MOUNT_KEY);
          return;
        }

        await saveEbookJobLocally(jobParsed.data);
        setActiveEbookJobId(jobParsed.data.jobId);
        if (typeof parsed.projectId === "string") setCurrentProjectId(parsed.projectId);

        const manifestParsed = EbookManifestSchema.safeParse(parsed.ebookManifest);
        if (manifestParsed.success) {
          setEbookManifest({
            ...manifestParsed.data,
            coverImageUrl: manifestParsed.data.coverImageUrl ?? parsed.coverImageUrl ?? null,
            authorImageUrl: manifestParsed.data.authorImageUrl ?? parsed.authorImageUrl ?? null,
          });
        }

        setPipelineKey((k) => k + 1);
        setActiveTab("pipeline");
        setStatusMsg({ type: "success", text: `"${parsed.projectName ?? "Project"}" mounted in standalone pipeline.` });
        localStorage.removeItem(PENDING_MOUNT_KEY);
      } catch (error) {
        setStatusMsg({ type: "error", text: error instanceof Error ? error.message : "Project mount failed." });
      }
    })();
  }, []);

  useEffect(() => {
    if (!requestedLoad || projects.length === 0) return;
    if (hydratedLoadRef.current === requestedLoad) return;
    const projectSummary = projects.find((p) => p.id === requestedLoad);
    if (!projectSummary) return;

    void (async () => {
      try {
        const project = await loadFullEbookProject(requestedLoad);
        if (!project) throw new Error("Project could not be loaded from local storage.");
        await saveEbookJobLocally(project.jobState);
        setActiveEbookJobId(project.jobState.jobId);
        setCurrentProjectId(project.id);
        const job = project.jobState;
        if (canBuildCompletedManifest(job)) {
          setEbookManifest(buildManifestFromCompletedJob(job, {
            fallbackTitle: project.bookTitle || project.name,
            coverImageUrl: project.coverImageUrl ?? null,
            authorImageUrl: project.authorImageUrl ?? null,
          }));
        }
        setPipelineKey((k) => k + 1);
        setActiveTab("pipeline");
        hydratedLoadRef.current = requestedLoad;
        setStatusMsg({ type: "success", text: `"${project.name}" mounted in standalone pipeline.` });
        router.replace("/ebook?tab=pipeline");
      } catch (err) {
        setStatusMsg({ type: "error", text: err instanceof Error ? err.message : "Project mount failed." });
      }
    })();
  }, [loadFullEbookProject, requestedLoad, projects, router]);

  const suggestedName = ebookPipelineSnapshot?.bookTitle ?? ebookManifest?.bookTitle ?? "";

  const readNarrationUrls = useCallback((jobId: string): Record<string, string> | undefined => {
    try {
      const raw = localStorage.getItem(`${VOICE_STUDIO_STORAGE_PREFIX}${jobId}`);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as {
        chapters?: Array<{ chapterId?: string; status?: string; audioUrl?: string | null }>;
      };
      const entries = (parsed.chapters ?? [])
        .filter((chapter): chapter is { chapterId: string; status: string; audioUrl: string } => (
          typeof chapter.chapterId === "string" &&
          chapter.chapterId.length > 0 &&
          chapter.status === "done" &&
          typeof chapter.audioUrl === "string" &&
          chapter.audioUrl.length > 0
        ))
        .map((chapter) => [chapter.chapterId, chapter.audioUrl] as const);

      if (entries.length === 0) return undefined;
      return Object.fromEntries(entries);
    } catch {
      return undefined;
    }
  }, []);

  const normalizeJobStateForSave = useCallback((value: unknown): EbookJobState | null => {
    if (!value || typeof value !== "object") return null;

    const nowIso = new Date().toISOString();
    const record = value as Record<string, unknown>;

    let storedJobId: string | null = null;
    try {
      const rawStoredJobId = localStorage.getItem(JOB_STORAGE_KEY);
      if (rawStoredJobId && rawStoredJobId.trim().length > 0) {
        storedJobId = rawStoredJobId.trim();
      }
    } catch {
      storedJobId = null;
    }

    const toIso = (input: unknown): string => {
      if (typeof input !== "string") return nowIso;
      const ts = Date.parse(input);
      return Number.isFinite(ts) ? new Date(ts).toISOString() : nowIso;
    };

    const rawStatus = typeof record.status === "string" ? record.status : "idle";
    const normalized: Record<string, unknown> = {
      ...record,
      jobId: typeof record.jobId === "string" && record.jobId.trim().length > 0
        ? record.jobId
        : (storedJobId ?? `job-${Date.now()}`),
      status: VALID_JOB_STATUSES.has(rawStatus) ? rawStatus : "idle",
      createdAt: toIso(record.createdAt),
      updatedAt: toIso(record.updatedAt),
    };

    const parsed = EbookJobStateSchema.safeParse(normalized);
    return parsed.success ? parsed.data : null;
  }, []);

  const readResumableJobState = useCallback(async (): Promise<EbookJobState | null> => {
    try {
      const raw = localStorage.getItem(JOB_STATE_KEY);
      if (raw) {
        const parsed = normalizeJobStateForSave(JSON.parse(raw) as unknown);
        if (hasResumableProgress(parsed)) return parsed;
      }
    } catch {
      // Fall through to IndexedDB lookup.
    }

    try {
      const savedJobId = localStorage.getItem(JOB_STORAGE_KEY);
      if (!savedJobId) return null;
      const fromStore = await getEbookJob(savedJobId).catch(() => null);
      const parsed = normalizeJobStateForSave(fromStore);
      if (!parsed || !hasResumableProgress(parsed)) return null;
      try {
        setActiveEbookJobId(parsed.jobId);
      } catch (error) {
        console.warn("[EbookPage] Could not update the active ebook job pointer:", error);
      }
      return parsed;
    } catch {
      return null;
    }
  }, [normalizeJobStateForSave]);

  const refreshContinueState = useCallback(async () => {
    const resumable = await readResumableJobState();
    setHasContinueState(Boolean(resumable));
  }, [readResumableJobState]);

  useEffect(() => {
    void refreshContinueState();
  }, [refreshContinueState]);

  // ── Project handlers ──────────────────────────────────────────────────────

  const handleSaveProject = useCallback(async (name: string, folderId?: string) => {
    try {
      const fallbackProject = currentProjectId
        ? await getEbookProject(currentProjectId).catch(() => null)
        : null;
      const candidates = [
        normalizeJobStateForSave(liveJobStateRef.current),
        normalizeJobStateForSave(fallbackProject?.jobState),
      ].filter((job): job is EbookJobState => job !== null);
      try {
        const raw = localStorage.getItem(JOB_STATE_KEY);
        if (raw) {
          const cachedJob = normalizeJobStateForSave(JSON.parse(raw) as unknown);
          if (cachedJob) candidates.push(cachedJob);
        }
      } catch {
        // Continue with the in-memory, project, and IndexedDB copies.
      }

      if (candidates.length === 0 || (ebookManifest && !candidates.some((job) => job.jobId === ebookManifest.jobId))) {
        const savedJobId = localStorage.getItem(JOB_STORAGE_KEY);
        if (savedJobId) {
          const storedJob = normalizeJobStateForSave(await getEbookJob(savedJobId).catch(() => null));
          if (storedJob) candidates.push(storedJob);
        }
      }

      const matchingJob = ebookManifest
        ? candidates.find((job) => job.jobId === ebookManifest.jobId)
        : candidates.find(hasResumableProgress) ?? candidates[0];
      const manifestFallback = ebookManifest
        ? EbookJobStateSchema.parse({
            jobId: ebookManifest.jobId,
            status: "complete",
            createdAt: ebookManifest.generatedAt,
            updatedAt: new Date().toISOString(),
            manifestMetadata: {
              bookTitle: ebookManifest.bookTitle,
              subtitle: ebookManifest.subtitle,
              authorName: ebookManifest.authorName,
            },
            chapters: ebookManifest.chapters,
            frontMatter: ebookManifest.frontMatter,
            backMatter: ebookManifest.backMatter ?? null,
          })
        : null;
      let jobState = matchingJob ?? manifestFallback;
      if (!jobState) {
        setStatusMsg({ type: "error", text: "Nothing to save yet — start the pipeline first." });
        return false;
      }
      const liveJobMatches = liveJobStateRef.current?.jobId === jobState.jobId;
      const liveTranscripts = liveJobMatches ? liveJobStateRef.current?.transcripts : undefined;
      if (liveTranscripts && liveTranscripts.length > 0) {
        jobState = { ...jobState, transcripts: liveTranscripts };
      }
      const liveCoverHtml = liveJobMatches ? liveJobStateRef.current?.coverHtml : undefined;
      if (liveCoverHtml !== undefined) {
        jobState = { ...jobState, coverHtml: liveCoverHtml };
      }
      jobState = ebookManifest
        ? {
            ...jobState,
            chapters: ebookManifest.chapters,
            frontMatter: ebookManifest.frontMatter,
            backMatter: ebookManifest.backMatter ?? null,
            architecture: jobState.architecture
              ? {
                  ...jobState.architecture,
                  bookTitle: ebookManifest.bookTitle,
                  subtitle: ebookManifest.subtitle,
                  authorName: ebookManifest.authorName,
                }
              : jobState.architecture,
            manifestMetadata: {
              bookTitle: ebookManifest.bookTitle,
              subtitle: ebookManifest.subtitle,
              authorName: ebookManifest.authorName,
            },
            updatedAt: new Date().toISOString(),
          }
        : jobState;
      const id = currentProjectId || generateEbookProjectId();
      const existing = projects.find((p) => p.id === id);
      const project: EbookProject = {
        id,
        name,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        folderId: existing?.folderId ?? folderId ?? UNFILED_FOLDER_ID,
        bookTitle: jobState.manifestMetadata?.bookTitle ?? jobState.architecture?.bookTitle ?? ebookManifest?.bookTitle ?? name,
        chapterCount: jobState.chapters?.length ?? 0,
        totalWordCount: (jobState.chapters ?? []).reduce((s, c) => s + (c.totalWordCount ?? 0), 0),
        status: jobState.status,
        jobState,
        publishedSlug: existing?.publishedSlug,
        coverImageUrl: ebookManifest?.coverImageUrl ?? existing?.coverImageUrl,
        authorImageUrl: existing?.authorImageUrl,
      };
      await saveEbookProject(project);
      await saveEbookJobLocally(project.jobState);
      setActiveEbookJobId(project.jobState.jobId);
      liveJobStateRef.current = project.jobState;
      setEbookJobState(project.jobState);
      setCurrentProjectId(id);
      setProjects(await listEbookProjectSummaries());
      setStatusMsg({ type: "success", text: `"${name}" saved.` });
      // Sync to R2 as a ProjectSnapshot (fire-and-forget)
      fetch("/api/projects", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: {
            id: project.id,
            name: project.name,
            createdAt: project.createdAt,
            updatedAt: project.updatedAt,
            folderId: project.folderId,
            academy: null,
            siteConfig: {},
            deliveryInstructions: "",
            chatHistory: [],
            blueprint: null,
            logicResult: null,
            uiResult: null,
            ebookManifest: null,
            ebookJobState: project.jobState,
            publishedSlug: project.publishedSlug,
            coverImageUrl: project.coverImageUrl,
            authorImageUrl: project.authorImageUrl,
          },
        }),
      }).catch(() => {});
      return true;
    } catch (err) {
      setStatusMsg({ type: "error", text: err instanceof Error ? err.message : "Save failed." });
      return false;
    }
  }, [currentProjectId, ebookManifest, normalizeJobStateForSave, projects]);

  const persistProjectFolderChanges = useCallback(async (changes: Record<string, string>) => {
    for (const [id, folderId] of Object.entries(changes)) {
      const mainProject = await listProjects().then((items) => items.find((item) => item.id === id));
      if (mainProject) {
        const updated = { ...mainProject, folderId };
        await saveProject(updated, { touchUpdatedAt: false });
        await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project: updated }),
        });
        const ebookProject = await getEbookProject(id);
        if (ebookProject) await saveEbookProject({ ...ebookProject, folderId }, { touchUpdatedAt: false });
        continue;
      }

      const ebookProject = await getEbookProject(id);
      if (!ebookProject) continue;
      const updated = { ...ebookProject, folderId };
      await saveEbookProject(updated, { touchUpdatedAt: false });
      await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: {
            id: updated.id,
            name: updated.name,
            createdAt: updated.createdAt,
            updatedAt: updated.updatedAt,
            folderId: updated.folderId,
            academy: null,
            siteConfig: {},
            deliveryInstructions: "",
            chatHistory: [],
            blueprint: null,
            logicResult: null,
            uiResult: null,
            ebookManifest: null,
            ebookJobState: updated.jobState,
            publishedSlug: updated.publishedSlug,
            coverImageUrl: updated.coverImageUrl,
            authorImageUrl: updated.authorImageUrl,
          },
        }),
      });
    }
    setProjects((current) => current.map((project) => (
      changes[project.id] ? { ...project, folderId: changes[project.id] } : project
    )));
  }, []);

  const handleCreateFolder = useCallback(async (name: string, parentId: string | null) => {
    try {
      const organization = await loadLatestProjectOrganization();
      if (organization.folders.some((folder) => folder.parentId === parentId && folder.name.toLowerCase() === name.toLowerCase())) {
        throw new Error("A folder with that name already exists here.");
      }
      const next = await saveProjectOrganization([
        ...organization.folders,
        makeProjectFolder(name, parentId, organization.folders.filter((folder) => folder.parentId === parentId).length),
      ]);
      setFolders(next.folders);
      const confirmed = await syncProjectOrganizationToCloud(next);
      await storeProjectOrganization(confirmed);
      setFolders(confirmed.folders);
      setFolderSyncError(null);
    } catch (error) {
      setFolderSyncError(error instanceof Error ? error.message : "Could not create folder.");
      setStatusMsg({ type: "error", text: error instanceof Error ? error.message : "Could not create folder." });
    }
  }, []);

  const handleRenameFolder = useCallback(async (id: string, name: string) => {
    try {
      const organization = await loadLatestProjectOrganization();
      const folder = organization.folders.find((item) => item.id === id);
      if (!folder || id === UNFILED_FOLDER_ID) return;
      if (organization.folders.some((item) => item.id !== id && item.parentId === folder.parentId && item.name.toLowerCase() === name.toLowerCase())) {
        throw new Error("A folder with that name already exists here.");
      }
      const next = await saveProjectOrganization(organization.folders.map((item) => (
        item.id === id ? { ...item, name: name.trim(), updatedAt: new Date().toISOString() } : item
      )));
      setFolders(next.folders);
      const confirmed = await syncProjectOrganizationToCloud(next);
      await storeProjectOrganization(confirmed);
      setFolders(confirmed.folders);
      setFolderSyncError(null);
    } catch (error) {
      setFolderSyncError(error instanceof Error ? error.message : "Could not rename folder.");
      setStatusMsg({ type: "error", text: error instanceof Error ? error.message : "Could not rename folder." });
    }
  }, []);

  const handleDeleteFolder = useCallback(async (id: string) => {
    if (id === UNFILED_FOLDER_ID || !window.confirm("Delete this folder? Projects inside it will move to Unfiled.")) return;
    try {
      const organization = await loadLatestProjectOrganization();
      const folder = organization.folders.find((item) => item.id === id);
      if (!folder) return;
      const now = new Date().toISOString();
      const next = await saveProjectOrganization(
        organization.folders
          .filter((item) => item.id !== id)
          .map((item) => item.parentId === id ? { ...item, parentId: folder.parentId, updatedAt: now } : item),
      );
      setFolders(next.folders);
      const changes = projects.reduce<Record<string, string>>((result, project) => {
        if ((project.folderId ?? UNFILED_FOLDER_ID) === id) result[project.id] = UNFILED_FOLDER_ID;
        return result;
      }, {});
      await persistProjectFolderChanges(changes);
      const confirmed = await syncProjectOrganizationToCloud(next);
      await storeProjectOrganization(confirmed);
      setFolders(confirmed.folders);
      setFolderSyncError(null);
    } catch (error) {
      setFolderSyncError(error instanceof Error ? error.message : "Could not delete folder.");
      setStatusMsg({ type: "error", text: error instanceof Error ? error.message : "Could not delete folder." });
    }
  }, [persistProjectFolderChanges, projects]);

  const handleMoveProject = useCallback(async (id: string, folderId: string) => {
    if (!folders.some((folder) => folder.id === folderId)) return;
    try {
      await persistProjectFolderChanges({ [id]: folderId });
    } catch (error) {
      setStatusMsg({ type: "error", text: error instanceof Error ? error.message : "Could not move book." });
    }
  }, [folders, persistProjectFolderChanges]);

  const handleLoadProject = useCallback(async (id: string) => {
    const summary = projects.find((proj) => proj.id === id);
    if (!summary) return;
    try {
      const p = await loadFullEbookProject(id);
      if (!p) throw new Error("Project could not be loaded from local storage.");
      await saveEbookJobLocally(p.jobState);
      setActiveEbookJobId(p.jobState.jobId);
      liveJobStateRef.current = p.jobState;
      setEbookJobState(p.jobState);
      setCurrentProjectId(p.id);
      const job = p.jobState;
      if (canBuildCompletedManifest(job)) {
        setEbookManifest(buildManifestFromCompletedJob(job, {
          fallbackTitle: p.bookTitle || p.name,
          coverImageUrl: p.coverImageUrl ?? null,
          authorImageUrl: p.authorImageUrl ?? null,
        }));
      } else {
        setEbookManifest(null);
      }
      setActiveTab("pipeline");
      setStatusMsg({ type: "success", text: `"${p.name}" loaded — resuming pipeline.` });
      setPipelineKey((k) => k + 1);
    } catch (err) {
      setStatusMsg({ type: "error", text: err instanceof Error ? err.message : "Load failed." });
    }
  }, [loadFullEbookProject, projects]);

  const handleDeleteProject = useCallback(async (id: string) => {
    await deleteEbookProject(id);
    setProjects(await listEbookProjectSummaries());
    if (currentProjectId === id) setCurrentProjectId("");
    try {
      const response = await fetch("/api/projects", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "Cloud deletion failed.");
      }
    } catch (error) {
      setStatusMsg({
        type: "error",
        text: `Book removed locally, but cloud deletion failed: ${error instanceof Error ? error.message : "try again before reloading."}`,
      });
    }
  }, [currentProjectId]);

  // ── Unpublish handler ─────────────────────────────────────────────────────

  const handleUnpublish = useCallback(async (project: EbookProject): Promise<boolean> => {
    const fullProject = await loadFullEbookProject(project.id);
    if (!fullProject?.publishedSlug) return false;
    try {
      const res = await fetch("/api/ebook/publish", {
        method:  "DELETE",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ slug: fullProject.publishedSlug }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        setStatusMsg({ type: "error", text: err.error ?? "Remove from library failed." });
        return false;
      }
      // Clear publishedSlug from local project record
      const updated: EbookProject = { ...fullProject, publishedSlug: undefined };
      await saveEbookProject(updated);
      setProjects(await listEbookProjectSummaries());
      setStatusMsg({ type: "success", text: `"${fullProject.name}" removed from the library.` });
      // Sync cleared slug to R2
      fetch("/api/projects", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: {
            id: updated.id, name: updated.name,
            createdAt: updated.createdAt, updatedAt: updated.updatedAt,
            folderId: updated.folderId,
            academy: null, siteConfig: {}, deliveryInstructions: "",
            chatHistory: [], blueprint: null, logicResult: null, uiResult: null,
            ebookManifest: null, ebookJobState: updated.jobState, publishedSlug: undefined,
          },
        }),
      }).catch(() => {});
      return true;
    } catch (err) {
      setStatusMsg({ type: "error", text: err instanceof Error ? err.message : "Remove failed." });
      return false;
    }
  }, [loadFullEbookProject]);

  const handleImportProject = useCallback(async (project: EbookProject) => {
    const importedProject = {
      ...project,
      folderId: project.folderId && folders.some((folder) => folder.id === project.folderId)
        ? project.folderId
        : UNFILED_FOLDER_ID,
    };
    await saveEbookProject(importedProject);
    await saveEbookJobLocally(importedProject.jobState);
    setActiveEbookJobId(importedProject.jobState.jobId);
    setProjects(await listEbookProjectSummaries());
    setCurrentProjectId(importedProject.id);
    liveJobStateRef.current = importedProject.jobState;
    setEbookJobState(importedProject.jobState);
    setPipelineKey((k) => k + 1);
    // Mirror imported project to cloud snapshot store (best-effort)
    fetch("/api/projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project: {
          id: importedProject.id,
          name: importedProject.name,
          createdAt: importedProject.createdAt,
          updatedAt: importedProject.updatedAt,
          folderId: importedProject.folderId,
          academy: null,
          siteConfig: {},
          deliveryInstructions: "",
          chatHistory: [],
          blueprint: null,
          logicResult: null,
          uiResult: null,
          ebookManifest: null,
          ebookJobState: importedProject.jobState,
          publishedSlug: importedProject.publishedSlug,
          coverImageUrl: importedProject.coverImageUrl,
          authorImageUrl: importedProject.authorImageUrl,
        },
      }),
    }).catch(() => {});
    setStatusMsg({ type: "success", text: `"${importedProject.name}" imported and loaded.` });
  }, [folders]);

  // ── Publish handler ───────────────────────────────────────────────────────

  const handlePublish = useCallback(async (project: EbookProject): Promise<string | null> => {
    const fullProject = await loadFullEbookProject(project.id);
    if (!fullProject) {
      setStatusMsg({ type: "error", text: "Book could not be loaded for publishing." });
      return null;
    }
    const job = fullProject.jobState;
    if (!canBuildCompletedManifest(job)) {
      setStatusMsg({ type: "error", text: "Book must be complete before publishing." });
      return null;
    }
    const currentManifest = project.id === currentProjectId && ebookManifest?.jobId === job.jobId
      ? ebookManifest
      : null;
    const manifest: EbookManifest = currentManifest
      ? {
          ...currentManifest,
          coverImageUrl: fullProject.coverImageUrl ?? currentManifest.coverImageUrl ?? null,
          authorImageUrl: fullProject.authorImageUrl ?? currentManifest.authorImageUrl ?? null,
          narrationUrls: readNarrationUrls(job.jobId),
        }
      : buildManifestFromCompletedJob(job, {
          fallbackTitle: fullProject.bookTitle || fullProject.name,
          coverImageUrl: fullProject.coverImageUrl ?? null,
          authorImageUrl: fullProject.authorImageUrl ?? null,
          narrationUrls: readNarrationUrls(job.jobId),
        });
    const publishJob = currentManifest
      ? {
          ...job,
          ...(job.architecture
            ? {
                architecture: {
                  ...job.architecture,
                  bookTitle: currentManifest.bookTitle,
                  subtitle: currentManifest.subtitle,
                  authorName: currentManifest.authorName,
                },
              }
            : {}),
          manifestMetadata: {
            bookTitle: currentManifest.bookTitle,
            subtitle: currentManifest.subtitle,
            authorName: currentManifest.authorName,
          },
        }
      : job;
    try {
      const res = await fetch("/api/ebook/publish", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({
          manifest,
          coverAccent: "amber",
          projectId: fullProject.id,
          ...(fullProject.publishedSlug ? { existingSlug: fullProject.publishedSlug } : {}),
        }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        setStatusMsg({ type: "error", text: err.error ?? "Publish failed." });
        return null;
      }
      const { slug } = await res.json() as { slug: string };
      const updated: EbookProject = {
        ...fullProject,
        bookTitle: manifest.bookTitle,
        jobState: publishJob,
        publishedSlug: slug,
      };
      await saveEbookProject(updated);
      setProjects(await listEbookProjectSummaries());
      setStatusMsg({ type: "success", text: `"${fullProject.name}" published to /library/${slug}` });
      return slug;
    } catch (err) {
      setStatusMsg({ type: "error", text: err instanceof Error ? err.message : "Publish failed." });
      return null;
    }
  }, [currentProjectId, ebookManifest, loadFullEbookProject, readNarrationUrls]);

  const handleUpdateImages = useCallback(async (
    id: string,
    coverImageUrl?: string,
    authorImageUrl?: string,
    coverHtml?: string,
  ) => {
    const p = await loadFullEbookProject(id);
    if (!p) return;
    const activeJobState = id === currentProjectId
      && liveJobStateRef.current?.jobId === p.jobState.jobId
      ? liveJobStateRef.current
      : p.jobState;
    const updatedJobState = coverHtml !== undefined
      ? EbookJobStateSchema.parse({ ...activeJobState, coverHtml, updatedAt: new Date().toISOString() })
      : activeJobState;
    const updated: EbookProject = {
      ...p,
      updatedAt: new Date().toISOString(),
      jobState: updatedJobState,
      bookTitle: updatedJobState.manifestMetadata?.bookTitle
        ?? updatedJobState.architecture?.bookTitle
        ?? p.bookTitle,
      chapterCount: updatedJobState.chapters.length,
      totalWordCount: updatedJobState.chapters.reduce((sum, chapter) => sum + chapter.totalWordCount, 0),
      ...(coverImageUrl  !== undefined ? { coverImageUrl  } : {}),
      ...(authorImageUrl !== undefined ? { authorImageUrl } : {}),
    };
    await saveEbookProject(updated);
    setProjects(await listEbookProjectSummaries());
    // Sync to R2
    fetch("/api/projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project: {
          id: updated.id, name: updated.name,
          createdAt: updated.createdAt, updatedAt: updated.updatedAt,
          folderId: updated.folderId,
          academy: null, siteConfig: {}, deliveryInstructions: "",
          chatHistory: [], blueprint: null, logicResult: null, uiResult: null,
          ebookManifest: null, ebookJobState: updated.jobState,
          publishedSlug: updated.publishedSlug,
          coverImageUrl: updated.coverImageUrl,
          authorImageUrl: updated.authorImageUrl,
        },
      }),
    }).catch(() => {});
    // If already published, push the new images to the library immediately
    if (updated.publishedSlug) {
      handlePublish(updated).catch(() => {});
    }
  }, [currentProjectId, handlePublish, loadFullEbookProject]);

  // ── Manifest handlers ─────────────────────────────────────────────────────

  const buildManifestFromJob = useCallback((job: EbookJobState): EbookManifest | null => {
    if (!canBuildCompletedManifest(job)) return null;
    return buildManifestFromCompletedJob(job);
  }, []);

  const handleManifestReady = useCallback((manifest: EbookManifest) => {
    setEbookManifest(manifest);
  }, []);

  const handleEbookUpdate = useCallback((manifest: EbookManifest, coverHtml?: string) => {
    setEbookManifest(manifest);
    const currentJob = liveJobStateRef.current ?? ebookJobState;
    if (!currentJob) return;
    const updatedJobState = EbookJobStateSchema.safeParse({
      ...currentJob,
      ...(coverHtml !== undefined ? { coverHtml } : {}),
      chapters: manifest.chapters,
      frontMatter: manifest.frontMatter,
      backMatter: manifest.backMatter ?? null,
      ...(currentJob.architecture
        ? {
            architecture: {
              ...currentJob.architecture,
              bookTitle: manifest.bookTitle,
              subtitle: manifest.subtitle,
              authorName: manifest.authorName,
            },
          }
        : {}),
      manifestMetadata: {
        bookTitle: manifest.bookTitle,
        subtitle: manifest.subtitle,
        authorName: manifest.authorName,
      },
      updatedAt: new Date().toISOString(),
    });
    if (!updatedJobState.success) {
      console.error("[EbookPage] Could not persist the edited ebook manifest:", updatedJobState.error);
      return;
    }
    liveJobStateRef.current = updatedJobState.data;
    setEbookJobState(updatedJobState.data);
    void saveEbookJobLocally(updatedJobState.data)
      .then(() => setActiveEbookJobId(updatedJobState.data.jobId))
      .catch((error: unknown) => {
        console.error("[EbookPage] Could not persist the edited ebook manifest:", error);
      });
  }, [ebookJobState]);

  const handleCoverGenerated = useCallback(async (coverImageUrl: string, coverHtml: string) => {
    if (ebookManifest) {
      const updatedManifest = { ...ebookManifest, coverImageUrl };
      setEbookManifest(updatedManifest);
      handleEbookUpdate(updatedManifest, coverHtml);
    }
    if (currentProjectId) {
      await handleUpdateImages(currentProjectId, coverImageUrl, undefined, coverHtml);
      setStatusMsg({ type: "success", text: "Book cover generated and saved to the project." });
      return;
    }
    setStatusMsg({ type: "success", text: "Book cover generated. Save the project to keep it with this book." });
  }, [currentProjectId, ebookManifest, handleEbookUpdate, handleUpdateImages]);

  const handlePipelineSnapshotChange = useCallback((snapshot: EbookPipelineSnapshot | null) => {
    setEbookPipelineSnapshot(snapshot);
  }, []);

  const handleExportJson = useCallback(() => {
    if (!ebookManifest) return;
    const blob = new Blob([JSON.stringify({ ebookManifest }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${ebookManifest.bookTitle.replace(/[^a-z0-9]/gi, "_").toLowerCase()}_ebook_manifest.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [ebookManifest]);

  const handleStartFreshProject = useCallback(() => {
    const confirmed = window.confirm(
      "Start a fresh book project? This will clear the current in-progress pipeline from this screen, but your saved projects will remain available."
    );
    if (!confirmed) return;

    try {
      localStorage.removeItem(JOB_STATE_KEY);
      localStorage.removeItem(PENDING_MOUNT_KEY);
      // Clear the job-ID pointer so the remounted pipeline doesn't restore
      // the old job from IndexedDB. Previously this key was left behind, causing
      // the pipeline to silently reload the previous project's state on remount.
      localStorage.removeItem("nexus_ebook_current_job");
    } catch {
      // localStorage unavailable; in-memory reset still applies
    }

    hydratedLoadRef.current = null;
    liveJobStateRef.current = null;
    setEbookJobState(null);
    setCurrentProjectId("");
    setEbookManifest(null);
    setEbookPipelineSnapshot(null);
    setHasContinueState(false);
    setAssistantOpen(false);
    setActiveTab("pipeline");
    setPipelineKey((k) => k + 1);
    setStatusMsg({ type: "success", text: "Started a fresh book project." });
    router.replace("/ebook?tab=pipeline");
  }, [router]);

  const handleContinuePipeline = useCallback(async () => {
    const job = await readResumableJobState();
    if (!job) {
      setStatusMsg({ type: "error", text: "No resumable pipeline checkpoint found." });
      setHasContinueState(false);
      return;
    }

    await saveEbookJobLocally(job);
    setActiveEbookJobId(job.jobId);
    liveJobStateRef.current = job;
    setEbookJobState(job);
    setCurrentProjectId((prev) => prev || job.jobId);

    const manifest = buildManifestFromJob(job);
    setEbookManifest(manifest);
    setActiveTab("pipeline");
    setPipelineKey((k) => k + 1);
    setHasContinueState(true);
    setStatusMsg({ type: "success", text: "Continue loaded. Resume writing from your last checkpoint." });
    router.replace("/ebook?tab=pipeline");
  }, [buildManifestFromJob, readResumableJobState, router]);

  const handleNavSelect = useCallback((id: string) => {
    if (id === "ebook") {
      router.push("/ebook?tab=pipeline");
      return;
    }
    if (id === "translate") {
      router.push("/translate");
      return;
    }
    router.push("/");
  }, [router]);

  return (
    <div className="flex h-dvh max-h-dvh overflow-hidden bg-shell-950 bg-grid bg-radial-glow safe-area-frame text-slate-100">
      <NexusNav active="ebook" onSelect={handleNavSelect} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-[max(env(safe-area-inset-bottom),_3.75rem)] lg:pb-0">
        <StatusBar stage="idle" models={[]} />

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
            <div className="w-full px-4 lg:px-8">
              <div className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 ring-1 ring-cyan-400/30"
                    style={{ boxShadow: "0 0 14px rgba(6,182,212,0.20)" }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-5 w-5 text-cyan-400">
                      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M9 7h7M9 11h5" strokeLinecap="round" />
                    </svg>
                  </div>
                  <div>
                    <h1 className="text-sm font-bold leading-none text-slate-100">Ebook Production Studio</h1>
                    <p className="mt-0.5 text-[11px] text-slate-400">Audio → Voice DNA → Chapters → PDF + EPUB</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartFreshProject}
                    className="flex min-h-12 items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-300 transition hover:border-amber-400/60 hover:bg-amber-500/15 active:scale-[0.97]"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                      <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 0 0 4.582 9" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M20 20v-5h-.581m0 0a8.003 8.003 0 0 1-15.357-2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span className="hidden sm:inline">New Project</span>
                    <span className="sm:hidden">New</span>
                  </button>
                  {ebookManifest && (
                    <>
                      <button
                        type="button"
                        onClick={() => setAssistantOpen(true)}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2 text-xs font-semibold text-cyan-300 transition hover:border-cyan-400/60 hover:bg-cyan-500/15 active:scale-[0.97]"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                          <circle cx="12" cy="12" r="10" />
                          <path d="M9 12h6M12 9v6" strokeLinecap="round" />
                        </svg>
                        <span className="hidden sm:inline">Director AI</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExportJson}
                        className="flex min-h-[44px] items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:border-emerald-400/60 hover:bg-emerald-500/15 active:scale-[0.97]"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                          <path d="M12 3v12" strokeLinecap="round" />
                          <polyline points="17 12 12 17 7 12" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M3 17v2a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2" strokeLinecap="round" />
                        </svg>
                        <span className="hidden sm:inline">Export</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex gap-1 pb-0 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setActiveTab("pipeline")}
                  className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${activeTab === "pipeline" ? "border-cyan-400 text-cyan-300" : "border-transparent text-slate-400 hover:text-slate-200"}`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                    <path d="M5 3h14M5 8h14M5 13l4 4 4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Pipeline
                </button>
                <button
                  type="button"
                  onClick={() => { void handleContinuePipeline(); }}
                  className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${hasContinueState ? "border-transparent text-amber-300 hover:text-amber-200" : "border-transparent text-slate-500 hover:text-slate-300"}`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                    <path d="M3 12a9 9 0 1 0 3-6.7" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M3 4v6h6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Continue
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("manuscript")}
                  disabled={!ebookManifest}
                  className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${activeTab === "manuscript" ? "border-cyan-400 text-cyan-300" : ebookManifest ? "border-transparent text-slate-400 hover:text-slate-200" : "border-transparent text-slate-600 cursor-not-allowed"}`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Edit Manuscript
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("nexuslm")}
                  className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${activeTab === "nexuslm" ? "border-cyan-400 text-cyan-300" : "border-transparent text-slate-400 hover:text-slate-200"}`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                    <path d="M5 5h14v10H8l-3 3V5z" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M8 9h8M8 12h5" strokeLinecap="round" />
                  </svg>
                  NexusLM
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("projects")}
                  className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${activeTab === "projects" ? "border-cyan-400 text-cyan-300" : "border-transparent text-slate-400 hover:text-slate-200"}`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                    <rect x="2" y="7" width="20" height="14" rx="2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Projects
                  {projects.length > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-500/25 px-1 text-[10px] font-bold text-cyan-300">
                      {projects.length}
                    </span>
                  )}
                </button>
              </div>
            </div>
          </div>

          {statusMsg && (
            <div className="shrink-0 px-4 pt-3 lg:px-8">
              <p className={`rounded-xl border px-3 py-2 text-xs ${statusMsg.type === "error" ? "border-red-500/30 bg-red-500/10 text-red-300" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"}`}>
                {statusMsg.text}
              </p>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className={activeTab === "pipeline" ? "flex min-h-0 flex-1 overflow-hidden" : "hidden"}>
              <div className="h-full w-full overflow-y-auto overscroll-contain px-4 pt-5 pb-[max(env(safe-area-inset-bottom),1.5rem)] lg:px-8 lg:pt-6 lg:pb-6" style={{ WebkitOverflowScrolling: "touch" }}>
                <EbookPipeline
                  key={pipelineKey}
                  ebookManifest={ebookManifest}
                  onManifestReady={handleManifestReady}
                  onPipelineSnapshotChange={handlePipelineSnapshotChange}
                  onJobStateChange={(job) => {
                    const previous = liveJobStateRef.current;
                    const nextTranscripts = job && Array.isArray(job.transcripts) ? job.transcripts : [];
                    const previousTranscripts = previous && Array.isArray(previous.transcripts) ? previous.transcripts : [];
                    const mergedJob = job && previous && nextTranscripts.length === 0 && previousTranscripts.length > 0
                      ? { ...job, transcripts: previousTranscripts }
                      : job;
                    liveJobStateRef.current = mergedJob;
                    setEbookJobState(mergedJob);
                    setHasContinueState(hasResumableProgress(mergedJob));
                  }}
                  onSaveProject={(name) => handleSaveProject(name)}
                />
              </div>
            </div>

            <div className={activeTab === "manuscript" ? "flex min-h-0 flex-1 overflow-hidden" : "hidden"}>
              <div className="h-full w-full overflow-y-auto overscroll-contain px-4 pt-5 pb-[max(env(safe-area-inset-bottom),1.5rem)] lg:px-8 lg:pt-6 lg:pb-6" style={{ WebkitOverflowScrolling: "touch" }}>
                {ebookManifest ? (
                  <ManuscriptEditor
                    manifest={ebookManifest}
                    coverHtml={ebookJobState?.coverHtml ?? null}
                    onChange={(updated) => {
                      setEbookManifest(updated);
                      handleEbookUpdate(updated);
                      setStatusMsg({ type: "success", text: "Manuscript updated. Save project to persist changes." });
                    }}
                  />
                ) : (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                    Complete the pipeline first to edit the manuscript.
                  </div>
                )}
              </div>
            </div>

            <div className={activeTab === "projects" ? "flex min-h-0 flex-1 overflow-hidden" : "hidden"}>
              <div className="h-full w-full overflow-y-auto overscroll-contain px-4 pt-5 pb-[max(env(safe-area-inset-bottom),1.5rem)] lg:px-8 lg:pt-6 lg:pb-6" style={{ WebkitOverflowScrolling: "touch" }}>
                <EbookProjectsPanel
                  projects={projects}
                  folders={folders}
                  suggestedName={suggestedName}
                  activeProjectId={currentProjectId}
                  activeManifest={ebookManifest}
                  canSave
                  onSave={handleSaveProject}
                  onLoad={handleLoadProject}
                  onLoadFull={loadFullEbookProject}
                  onDelete={handleDeleteProject}
                  onImport={handleImportProject}
                  onMoveProject={handleMoveProject}
                  onCreateFolder={handleCreateFolder}
                  onRenameFolder={handleRenameFolder}
                  onDeleteFolder={handleDeleteFolder}
                  folderSyncError={folderSyncError}
                  onImportManifestJson={buildManifestFromJob}
                  onPublish={handlePublish}
                  onUnpublish={handleUnpublish}
                  onUpdateImages={handleUpdateImages}
                  onManifestLoaded={(manifest) => {
                    setEbookManifest(manifest);
                    setActiveTab("pipeline");
                    setStatusMsg({ type: "success", text: `"${manifest.bookTitle}" loaded into pipeline.` });
                  }}
                />
              </div>
            </div>

            <div className={activeTab === "nexuslm" ? "flex min-h-0 flex-1 overflow-hidden" : "hidden"}>
              <NexusLMPanel
                conversationKey={ebookJobState?.jobId || ebookManifest?.jobId || currentProjectId || "untitled-book"}
                manifest={ebookManifest}
                pipelineSnapshot={ebookPipelineSnapshot}
                transcripts={getNexusLMTranscripts(ebookJobState)}
                onManifestChange={(updated, summary) => {
                  setEbookManifest(updated);
                  handleEbookUpdate(updated);
                  setStatusMsg({ type: "success", text: summary });
                }}
                onCoverGenerated={handleCoverGenerated}
                onOpenManuscript={() => setActiveTab("manuscript")}
              />
            </div>

          </div>

          <AssistantPanel
            isOpen={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            academy={null}
            onUpdate={() => {}}
            siteConfig={siteConfig}
            onSiteUpdate={() => {}}
            ebookManifest={ebookManifest}
            onEbookUpdate={handleEbookUpdate}
            ebookPipelineSnapshot={ebookPipelineSnapshot}
          />
        </main>
      </div>
    </div>
  );
}
