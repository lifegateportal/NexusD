"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { NexusNav } from "@/app/components/NexusNav";
import { StatusBar } from "@/app/components/StatusBar";
import { TerminalLog } from "@/app/components/TerminalLog";
import { MediaUpload } from "@/app/components/MediaUpload";
import { AcademyPipelineStepper, type AcademyStepId } from "@/app/components/AcademyPipelineStepper";
import { PipelineResults } from "@/app/components/PipelineResults";
import { AcademyBuildBrief } from "@/app/components/AcademyBuildBrief";
import { AcademyOutlineEditor } from "@/app/components/AcademyOutlineEditor";
import { AcademyCourseEditor } from "@/app/components/AcademyCourseEditor";
import { AssistantPanel } from "@/app/components/AssistantPanel";
import { ProjectsPanel } from "@/app/components/ProjectsPanel";
import { EbookPipeline } from "@/app/components/EbookPipeline";
import { SermonAssistantPanel } from "@/app/components/SermonAssistantPanel";
import type { EbookPipelineSnapshot } from "@/app/components/EbookPipeline";
import {
  EbookTranscriptImportSchema,
  EbookTranscriptSourceSchema,
} from "@/lib/schemas/ebook";
import type {
  EbookManifest,
  EbookTranscriptImport,
  EbookTranscriptSource,
} from "@/lib/schemas/ebook";
import { LogicTransformResultSchema } from "@/lib/schemas/blueprint";
import { UiManifestResultSchema } from "@/lib/schemas/ui-manifest";
import { AcademyPackageSchema } from "@/lib/schemas/academy";
import {
  AcademyBuildBriefSchema,
  AcademyOutlineSchema,
  defaultAcademyBuildBrief,
  isAcademyBuildBriefConfigured,
  recommendAcademyBuildBrief,
  type AcademyBuildBrief as AcademyBuildBriefData,
  type AcademyOutline,
} from "@/lib/schemas/academy-build";
import type { LogicTransformResult } from "@/lib/schemas/blueprint";
import type { UiManifestResult } from "@/lib/schemas/ui-manifest";
import type { AcademyPackage } from "@/lib/schemas/academy";
import type { IngestResult } from "@/lib/schemas/blueprint";
import type { LogEntry, ModelState, ModelHandle, PipelineStage } from "@/lib/types";
import { SiteConfigSchema } from "@/lib/schemas/site-config";
import type { SiteConfig } from "@/lib/schemas/site-config";
import {
  listAcademyProjectSummaries,
  getAcademyProject,
  fetchAcademyProjectFromCloud,
  saveAcademyProject,
  deleteAcademyProject,
  generateAcademyProjectId,
} from "@/lib/academy-project-store";
import type { AcademyProject, AcademyProjectSummary } from "@/lib/academy-project-store";
import type { ChatMessage } from "@/lib/project-store";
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

const INITIAL_MODELS: ModelState[] = [
  { name: "DeepSeek Chat v3", handle: "deepseek", role: "Academy Pipeline", status: "standby" },
];

export default function HomePage() {
  const router = useRouter();
  const [logs,        setLogs]        = useState<LogEntry[]>([]);
  const [blueprint,   setBlueprint]   = useState<IngestResult | null>(null);
  const [logicResult, setLogicResult] = useState<LogicTransformResult | null>(null);
  const [uiResult,    setUiResult]    = useState<UiManifestResult | null>(null);
  const [academyResult, setAcademyResult] = useState<AcademyPackage | null>(null);
  const [buildBrief, setBuildBrief] = useState<AcademyBuildBriefData>(() => defaultAcademyBuildBrief(false));
  const [coursePlan, setCoursePlan] = useState<AcademyOutline | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [rawTranscript, setRawTranscript] = useState<string>("");
  const [deliveryInstructions, setDeliveryInstructions] = useState<string>("");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [siteConfig, setSiteConfig] = useState<SiteConfig>(() => SiteConfigSchema.parse({}));
  const [stage,       setStage]       = useState<PipelineStage>("idle");
  const [models,      setModels]      = useState<ModelState[]>(INITIAL_MODELS);
  const [activeNav,   setActiveNav]   = useState("overview");
  const [projectsReturnNav, setProjectsReturnNav] = useState("overview");

  // Ebook pipeline state — lifted so the AI assistant can read and edit the book
  const [ebookManifest, setEbookManifest] = useState<EbookManifest | null>(null);
  const [ebookSnapshot, setEbookSnapshot] = useState<EbookPipelineSnapshot | null>(null);
  const [ebookTranscriptImports, setEbookTranscriptImports] = useState<EbookTranscriptImport[]>([]);
  const [ebookImportNotice, setEbookImportNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  // Incrementing this remounts <EbookPipeline> so it re-reads localStorage after a project load
  const [ebookPipelineKey, setEbookPipelineKey] = useState(0);

  // Project persistence
  const [projects,        setProjects]        = useState<AcademyProjectSummary[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string>("");
  const [chatHistory,     setChatHistory]     = useState<ChatMessage[]>([]);
  const [panelLoadKey,    setPanelLoadKey]    = useState<string>("");
  const [folders,         setFolders]         = useState<ProjectFolder[]>([]);
  const [folderSyncError, setFolderSyncError] = useState<string | null>(null);
  const projectsHydratedRef = useRef(false);

  // Load Academy projects independently from the Ebook project store.
  useEffect(() => {
    try {
      setDeliveryInstructions(localStorage.getItem("nexus_delivery_instructions") ?? "");
      const raw = localStorage.getItem("nexus_site_config");
      if (raw) setSiteConfig(SiteConfigSchema.parse(JSON.parse(raw) as unknown));
    } catch { /* ignore malformed optional preferences */ }
    if (activeNav !== "projects" || projectsHydratedRef.current) return;
    projectsHydratedRef.current = true;
    void (async () => {
      try {
        let organization = await loadProjectOrganization().catch(() => (
          createProjectOrganization([], new Date(0).toISOString())
        ));
        try {
          const remoteOrganization = await fetchProjectOrganizationFromCloud();
          if (remoteOrganization && Date.parse(remoteOrganization.updatedAt) > Date.parse(organization.updatedAt)) {
            await storeProjectOrganization(remoteOrganization);
            organization = remoteOrganization;
          } else if (!remoteOrganization || Date.parse(organization.updatedAt) > Date.parse(remoteOrganization.updatedAt)) {
            organization = await syncProjectOrganizationToCloud(organization);
            await storeProjectOrganization(organization);
          }
        } catch (error) {
          setFolderSyncError(error instanceof Error ? error.message : "Could not synchronize folders.");
        }
        const cleanedFolders = removeSyntheticRecoveredFolders(organization.folders);
        if (cleanedFolders.length !== organization.folders.length) {
          organization = await saveProjectOrganization(cleanedFolders);
        }
        setFolders(organization.folders);
        const localProjects = await listAcademyProjectSummaries();
        const normalizedLocal = localProjects.map((project) => ({
          ...project,
          folderId: normalizeProjectFolderId(project.folderId, organization.folders),
        }));
        setProjects(normalizedLocal);
        for (const project of normalizedLocal) {
          const stored = localProjects.find((item) => item.id === project.id);
          if (stored?.folderId !== project.folderId) {
            const full = await getAcademyProject(project.id).catch(() => null);
            if (full) await saveAcademyProject({ ...full, folderId: project.folderId }, { touchUpdatedAt: false }).catch(() => {});
          }
        }
        const response = await fetch("/api/academy/projects?summary=1", { cache: "no-store", credentials: "same-origin" });
        if (!response.ok) return;
        const payload = await response.json() as {
          projects?: AcademyProjectSummary[];
          deletedProjectIds?: string[];
        };
        for (const id of payload.deletedProjectIds ?? []) {
          await deleteAcademyProject(id).catch(() => {});
        }
        const remoteProjects = (payload.projects ?? []).map((project) => ({
          ...project,
          folderId: normalizeProjectFolderId(project.folderId, organization.folders),
        }));
        const remoteById = new Map(remoteProjects.map((project) => [project.id, project]));
        const localById = new Map(normalizedLocal.map((project) => [project.id, project]));
        const merged = new Map(normalizedLocal
          .filter((project) => !(payload.deletedProjectIds ?? []).includes(project.id))
          .map((project) => [project.id, project]));
        for (const remote of remoteProjects) {
          const local = localById.get(remote.id);
          if (!local || Date.parse(remote.updatedAt) >= Date.parse(local.updatedAt)) merged.set(remote.id, remote);
        }
        for (const project of merged.values()) {
          const local = localById.get(project.id);
          if (!local || Date.parse(project.updatedAt) > Date.parse(local.updatedAt)) {
            const full = await fetchAcademyProjectFromCloud(project.id).catch(() => null);
            if (full) await saveAcademyProject(full, { touchUpdatedAt: false }).catch(() => {});
          }
        }
        for (const project of normalizedLocal) {
          const remote = remoteById.get(project.id);
          if (remote && Date.parse(remote.updatedAt) >= Date.parse(project.updatedAt)) continue;
          const full = await getAcademyProject(project.id).catch(() => null);
          if (!full) continue;
          await fetch("/api/academy/projects", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ project: full }),
          }).catch(() => {});
        }
        setProjects(Array.from(merged.values()).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)));
      } catch (error) {
        setFolderSyncError(error instanceof Error ? error.message : "Could not load Academy projects.");
      }
    })();
  }, [activeNav]);

  // Populate boot logs client-side only to avoid server/client timestamp mismatch.
  useEffect(() => {
    const now = new Date().toISOString();
    setLogs([
      { id: "sys-1", level: "init",    message: "Nexus Director shell online",                    timestamp: now },
      { id: "sys-2", level: "init",    message: "DeepSeek Chat v3 academy pipeline staged end to end", timestamp: now },
      { id: "sys-3", level: "success", message: "Dynamic viewport lock enforced (dvh + safe-area)", timestamp: now }
    ]);
  }, []);

  const addLog = useCallback((entry: Omit<LogEntry, "id" | "timestamp">) => {
    const id = `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setLogs((prev) => [...prev, { ...entry, id, timestamp: new Date().toISOString() }]);

    if (entry.model !== undefined) {
      const handle: ModelHandle = entry.model;
      setModels((prev) =>
        prev.map((m) =>
          m.handle === handle
            ? {
                ...m,
                status:
                  entry.level === "error"   ? "error"   :
                  entry.level === "success" ? "standby" : "active"
              }
            : m
        )
      );
    }
  }, []);

  const persistAcademyUpdate = useCallback(async (updated: AcademyPackage, summary: string) => {
    setAcademyResult(updated);
    localStorage.setItem("nexus_academy_preview", JSON.stringify(updated));
    addLog({ level: "success", message: `Director: ${summary}`, model: "deepseek" });
    if (!currentProjectId) return;

    try {
      const existing = await getAcademyProject(currentProjectId).catch(() => null)
        ?? await fetchAcademyProjectFromCloud(currentProjectId).catch(() => null);
      if (!existing) {
        addLog({ level: "warn", message: "Academy updated in this workspace, but the saved project could not be found." });
        return;
      }
      const updatedProject: AcademyProject = {
        ...existing,
        academy: updated,
        buildBrief,
        coursePlan,
        siteConfig,
        deliveryInstructions,
        chatHistory,
        blueprint,
        logicResult,
        uiResult,
        academyDraftVersion: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await saveAcademyProject(updatedProject);
      const response = await fetch("/api/academy/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: updatedProject }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }
      setProjects(await listAcademyProjectSummaries());
    } catch (error) {
      addLog({
        level: "warn",
        message: `Academy updated locally, but project persistence failed: ${error instanceof Error ? error.message : "unknown error"}`,
      });
    }
  }, [
    addLog,
    blueprint,
    buildBrief,
    chatHistory,
    coursePlan,
    currentProjectId,
    deliveryInstructions,
    logicResult,
    siteConfig,
    uiResult,
  ]);

  const handleAssistantUpdate = useCallback((updated: AcademyPackage, summary: string) => {
    void persistAcademyUpdate(updated, summary);
  }, [persistAcademyUpdate]);

  const handleSiteUpdate = useCallback((config: SiteConfig, summary: string) => {
    setSiteConfig(config);
    localStorage.setItem("nexus_site_config", JSON.stringify(config));
    addLog({ level: "success", message: `Director: ${summary}`, model: "deepseek" });
  }, [addLog]);

  // Keep ebookManifest in sync whenever the ebook pipeline finishes or is edited
  const handleEbookManifestReady = useCallback((manifest: EbookManifest) => {
    setEbookManifest(manifest);
  }, []);

  const handleSaveProject = useCallback(async (
    name: string,
    folderId?: string,
    academyOverride?: AcademyPackage,
  ): Promise<boolean> => {
    const academyToSave = academyOverride ?? academyResult;
    if (!academyToSave) {
      addLog({ level: "error", message: "No Academy package is ready to save." });
      return false;
    }
    const id = currentProjectId || generateAcademyProjectId();
    const existingProject = id === currentProjectId
      ? await getAcademyProject(id).catch(() => null)
      : null;
    const snapshot: AcademyProject = {
      id,
      name,
      createdAt: existingProject?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      folderId: existingProject?.folderId ?? folderId ?? UNFILED_FOLDER_ID,
      academy: academyToSave,
      buildBrief,
      coursePlan,
      siteConfig,
      deliveryInstructions,
      chatHistory,
      blueprint: blueprint ?? null,
      logicResult: logicResult ?? null,
      uiResult: uiResult ?? null,
      academyPublishedSlug: existingProject?.academyPublishedSlug,
      academyDraftVersion: new Date().toISOString(),
      academyPublishedVersion: existingProject?.academyPublishedVersion,
    };
    try {
      await saveAcademyProject(snapshot);
      setCurrentProjectId(id);
      setProjects(await listAcademyProjectSummaries());
      addLog({ level: "success", message: `Academy project "${name}" saved.` });
      try {
        const response = await fetch("/api/academy/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project: snapshot }),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { error?: string; detail?: string } | null;
          throw new Error(payload?.detail ?? payload?.error ?? `HTTP ${response.status}`);
        }
      } catch (error) {
        addLog({
          level: "warn",
          message: `Academy project "${name}" saved on this device, but Academy cloud sync failed: ${error instanceof Error ? error.message : "unknown error"}`,
        });
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Save failed";
      addLog({ level: "error", message: `Could not save Academy project: ${msg}` });
      return false;
    }
  }, [academyResult, blueprint, buildBrief, chatHistory, coursePlan, currentProjectId, deliveryInstructions, logicResult, siteConfig, uiResult, addLog]);

  const persistProjectFolderChanges = useCallback(async (changes: Record<string, string>) => {
    for (const project of projects) {
      const folderId = changes[project.id];
      if (!folderId) continue;
      const fullProject = await getAcademyProject(project.id).catch(() => null)
        ?? await fetchAcademyProjectFromCloud(project.id).catch(() => null);
      if (!fullProject) continue;
      const updated = { ...fullProject, folderId };
      await saveAcademyProject(updated, { touchUpdatedAt: false });
      await fetch("/api/academy/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: updated }),
      });
    }
    setProjects((current) => current.map((project) => (
      changes[project.id] ? { ...project, folderId: changes[project.id] } : project
    )));
  }, [projects]);

  const handleCreateFolder = useCallback(async (name: string, parentId: string | null) => {
    try {
      const organization = await loadLatestProjectOrganization();
      if (organization.folders.some((folder) => folder.parentId === parentId && folder.name.toLowerCase() === name.toLowerCase())) {
        throw new Error("A folder with that name already exists here.");
      }
      const sortOrder = organization.folders.filter((folder) => folder.parentId === parentId).length;
      const next = await saveProjectOrganization([
        ...organization.folders,
        makeProjectFolder(name, parentId, sortOrder),
      ]);
      setFolders(next.folders);
      const confirmed = await syncProjectOrganizationToCloud(next);
      await storeProjectOrganization(confirmed);
      setFolders(confirmed.folders);
      setFolderSyncError(null);
    } catch (error) {
      setFolderSyncError(error instanceof Error ? error.message : "Could not create folder.");
      addLog({ level: "error", message: error instanceof Error ? error.message : "Could not create folder." });
    }
  }, [addLog]);

  const handleRenameFolder = useCallback(async (id: string, name: string) => {
    try {
      const organization = await loadLatestProjectOrganization();
      const folder = organization.folders.find((item) => item.id === id);
      if (!folder || id === UNFILED_FOLDER_ID) return;
      if (organization.folders.some((item) => item.id !== id && item.parentId === folder.parentId && item.name.toLowerCase() === name.toLowerCase())) {
        throw new Error("A folder with that name already exists here.");
      }
      const now = new Date().toISOString();
      const next = await saveProjectOrganization(organization.folders.map((item) => (
        item.id === id ? { ...item, name: name.trim(), updatedAt: now } : item
      )));
      setFolders(next.folders);
      const confirmed = await syncProjectOrganizationToCloud(next);
      await storeProjectOrganization(confirmed);
      setFolders(confirmed.folders);
      setFolderSyncError(null);
    } catch (error) {
      setFolderSyncError(error instanceof Error ? error.message : "Could not rename folder.");
      addLog({ level: "error", message: error instanceof Error ? error.message : "Could not rename folder." });
    }
  }, [addLog]);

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
      addLog({ level: "error", message: error instanceof Error ? error.message : "Could not delete folder." });
    }
  }, [addLog, persistProjectFolderChanges, projects]);

  const handleMoveProject = useCallback(async (id: string, folderId: string) => {
    if (!folders.some((folder) => folder.id === folderId)) return;
    try {
      await persistProjectFolderChanges({ [id]: folderId });
    } catch (error) {
      addLog({ level: "error", message: error instanceof Error ? error.message : "Could not move project." });
    }
  }, [addLog, folders, persistProjectFolderChanges]);

  const handleLoadProject = useCallback(async (id: string) => {
    const summary = projects.find((project) => project.id === id);
    if (!summary) return;
    const project = await getAcademyProject(id).catch(() => null)
      ?? await fetchAcademyProjectFromCloud(id).catch(() => null);
    if (!project) {
      addLog({ level: "error", message: `Academy project "${summary.name}" could not be loaded.` });
      return;
    }
    setBlueprint(project.blueprint);
    setLogicResult(project.logicResult);
    setUiResult(project.uiResult);
    setAcademyResult(project.academy);
    setBuildBrief(AcademyBuildBriefSchema.parse(project.buildBrief));
    setCoursePlan(project.coursePlan ? AcademyOutlineSchema.parse(project.coursePlan) : null);
    setPlanError(null);
    setEditorError(null);
    setSiteConfig(SiteConfigSchema.parse(project.siteConfig));
    setDeliveryInstructions(project.deliveryInstructions);
    setChatHistory(project.chatHistory);
    setPanelLoadKey(project.id);
    setCurrentProjectId(project.id);
    setStage(project.academy ? "done" : "idle");
    setActiveNav(project.academy ? "review" : project.coursePlan ? "outline" : project.blueprint ? "brief" : "overview");
    localStorage.setItem("nexus_academy_preview", JSON.stringify(project.academy));
    localStorage.setItem("nexus_academy_build_brief", JSON.stringify(project.buildBrief));
    localStorage.setItem("nexus_academy_course_plan", JSON.stringify(project.coursePlan));
    localStorage.setItem("nexus_site_config", JSON.stringify(project.siteConfig));
    localStorage.setItem("nexus_delivery_instructions", project.deliveryInstructions);
    addLog({ level: "success", message: `Academy project "${project.name}" loaded.` });
  }, [projects, addLog]);

  const handleExportProject = useCallback(async (id: string): Promise<AcademyProject | null> => (
    await getAcademyProject(id).catch(() => null)
      ?? await fetchAcademyProjectFromCloud(id).catch(() => null)
  ), []);

  useEffect(() => {
    if (activeNav === "ebook") {
      router.replace("/ebook?tab=pipeline");
    }
  }, [activeNav, router]);

  const handleDeleteProject = useCallback(async (id: string) => {
    await deleteAcademyProject(id);
    setProjects(await listAcademyProjectSummaries());
    if (currentProjectId === id) setCurrentProjectId("");
    try {
      const response = await fetch("/api/academy/projects", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? "Cloud deletion failed.");
      }
    } catch (error) {
      addLog({
        level: "error",
        message: `Academy project removed locally, but Academy cloud deletion failed: ${error instanceof Error ? error.message : "try again before reloading."}`,
      });
    }
  }, [addLog, currentProjectId]);

  const handleImportProject = useCallback(async (snapshot: AcademyProject) => {
    const importedSnapshot = {
      ...snapshot,
      folderId: snapshot.folderId && folders.some((folder) => folder.id === snapshot.folderId)
        ? snapshot.folderId
        : UNFILED_FOLDER_ID,
    };
    await saveAcademyProject(importedSnapshot);
    setProjects(await listAcademyProjectSummaries());
    addLog({ level: "success", message: `Academy project "${importedSnapshot.name}" imported.` });
    const response = await fetch("/api/academy/projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: importedSnapshot }),
    });
    if (!response.ok) {
      addLog({ level: "warn", message: `Academy project "${importedSnapshot.name}" was imported locally, but cloud sync failed.` });
    }
  }, [addLog, folders]);

  const handlePublishAcademy = useCallback(async (snapshot: AcademyProjectSummary): Promise<string | null> => {
    const fullSnapshot = await getAcademyProject(snapshot.id).catch(() => null)
      ?? await fetchAcademyProjectFromCloud(snapshot.id).catch(() => null);
    if (!fullSnapshot) {
      addLog({ level: "error", message: "No Academy content found — run the Academy pipeline first." });
      return null;
    }
    try {
      const res = await fetch("/api/academy/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: fullSnapshot.id,
          ...(fullSnapshot.academyPublishedSlug ? { existingSlug: fullSnapshot.academyPublishedSlug } : {}),
          academy: AcademyPackageSchema.parse(fullSnapshot.academy),
          siteConfig: fullSnapshot.siteConfig,
        }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        addLog({ level: "error", message: err.error ?? "Academy publish failed." });
        return null;
      }
      const { slug } = await res.json() as { slug: string };
      const updated = {
        ...fullSnapshot,
        academyPublishedSlug: slug,
        academyDraftVersion: fullSnapshot.academyDraftVersion ?? fullSnapshot.updatedAt,
        academyPublishedVersion: fullSnapshot.academyDraftVersion ?? fullSnapshot.updatedAt,
      };
      await saveAcademyProject(updated);
      setProjects((current) => current.map((project) => (
        project.id === updated.id
          ? {
              ...project,
              academyPublishedSlug: slug,
              academyDraftVersion: updated.academyDraftVersion,
              academyPublishedVersion: updated.academyPublishedVersion,
            }
          : project
      )));
      const syncResponse = await fetch("/api/academy/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: updated }),
      });
      if (!syncResponse.ok) {
        addLog({ level: "warn", message: "Academy course published, but its project publication status could not sync to cloud." });
      }
      addLog({ level: "success", message: `Published Academy course to /academy/${slug}; it is now in the /academy catalog.` });
      return slug;
    } catch (err) {
      addLog({ level: "error", message: err instanceof Error ? err.message : "Academy publish failed." });
      return null;
    }
  }, [addLog]);

  const handleUnpublishAcademy = useCallback(async (snapshot: AcademyProjectSummary): Promise<boolean> => {
    const fullSnapshot = await getAcademyProject(snapshot.id).catch(() => null)
      ?? await fetchAcademyProjectFromCloud(snapshot.id).catch(() => null);
    if (!fullSnapshot?.academyPublishedSlug) return false;
    try {
      const res = await fetch("/api/academy/publish", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: fullSnapshot.academyPublishedSlug }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        addLog({ level: "error", message: err.error ?? "Academy unpublish failed." });
        return false;
      }
      const updated = { ...fullSnapshot, academyPublishedSlug: undefined, academyPublishedVersion: undefined };
      await saveAcademyProject(updated);
      setProjects((current) => current.map((project) => (
        project.id === updated.id
          ? { ...project, academyPublishedSlug: undefined, academyPublishedVersion: undefined }
          : project
      )));
      const syncResponse = await fetch("/api/academy/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: updated }),
      });
      if (!syncResponse.ok) {
        addLog({ level: "warn", message: "Academy course removed from the catalog, but its project status could not sync to cloud." });
      }
      addLog({ level: "success", message: `"${snapshot.name}" removed from Academy.` });
      return true;
    } catch (err) {
      addLog({ level: "error", message: err instanceof Error ? err.message : "Academy unpublish failed." });
      return false;
    }
  }, [addLog]);

  const handleStageChange = useCallback((s: PipelineStage) => {
    setStage(s);
    if (s === "done" || s === "error" || s === "idle") {
      setModels((prev) => prev.map((m) => ({ ...m, status: "standby" })));
    }
  }, []);

  // ── Shared stages 2-4 runner ──────────────────────────────────────────────
  // Pass existing results to skip completed stages (used by resume).
  const runDownstream = useCallback(async (
    ingestResult: IngestResult,
    sourceText: string,
    existingLogic: LogicTransformResult | null,
    existingUi: UiManifestResult | null,
    approvedBrief: AcademyBuildBriefData,
    approvedPlan: AcademyOutline | null,
  ) => {
    try {
      let logicData = existingLogic;
      let uiData = existingUi;

      // ── Stage 2: DeepSeek Chat v3 → execution logic graph ─────────────
      if (!logicData) {
        handleStageChange("reasoning");
        addLog({ level: "info", message: "Blueprint dispatched to Engineer — building execution graph…", model: "deepseek" });

        const logicRes = await fetch("/api/generate-logic", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            objective: `${ingestResult.title}: ${ingestResult.summary}`,
            constraints: [],
            blueprint: { ...ingestResult, createdAtIso: new Date().toISOString() }
          })
        });
        if (!logicRes.ok) {
          const e = await logicRes.json().catch(() => ({ error: `HTTP ${logicRes.status}` })) as { error?: string; detail?: string };
          throw new Error(e.detail ?? e.error ?? `Logic stage: HTTP ${logicRes.status}`);
        }
        logicData = LogicTransformResultSchema.parse(await logicRes.json() as unknown);
        setLogicResult(logicData);
        setActiveNav("architect");
        addLog({
          level: "success",
          message: `Execution graph ready — ${logicData.executionPlan.length} step${logicData.executionPlan.length !== 1 ? "s" : ""} planned`,
          model: "deepseek"
        });
      } else {
        addLog({ level: "info", message: "Execution graph already complete — skipping Stage 2" });
      }

      // ── Stage 3: DeepSeek Chat v3 → UI manifest ───────────────────────
      if (!uiData) {
        handleStageChange("generating");
        addLog({ level: "info", message: "Execution plan dispatched to DeepSeek Chat v3 — synthesising UI manifest…", model: "deepseek" });

        const uiRes = await fetch("/api/generate-ui", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            objective: `${ingestResult.title}: ${ingestResult.summary}`,
            domain: "Digital Product Academy",
            constraints: [
              "iPad Safari safe — dvh units only",
              "Dark mode only",
              "48px minimum touch targets",
              "No hover-only interactions"
            ]
          })
        });
        if (!uiRes.ok) {
          const e = await uiRes.json().catch(() => ({ error: `HTTP ${uiRes.status}` })) as { error?: string; detail?: string };
          throw new Error(e.detail ?? e.error ?? `UI stage: HTTP ${uiRes.status}`);
        }
        uiData = UiManifestResultSchema.parse(await uiRes.json() as unknown);
        setUiResult(uiData);
        setActiveNav("design");
        addLog({
          level: "success",
          message: `UI manifest complete — ${uiData.components.length} component${uiData.components.length !== 1 ? "s" : ""}  ·  ${uiData.interactions.length} interaction pattern${uiData.interactions.length !== 1 ? "s" : ""}`,
          model: "deepseek"
        });
      } else {
        addLog({ level: "info", message: "UI manifest already complete — skipping Stage 3" });
      }

      // ── Stage 4: DeepSeek Chat v3 → academy package ──────────────────
      handleStageChange("producing");
      addLog({ level: "info", message: "UI spec dispatched to DeepSeek Chat v3 — packaging full academy…", model: "deepseek" });

      const produceRes = await fetch("/api/produce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: ingestResult.title,
          summary: ingestResult.summary,
          assets: ingestResult.assets,
          workflow: ingestResult.workflow,
          executionPlan: logicData.executionPlan,
          entities: logicData.entities,
          visualDirection: uiData.visualDirection,
          rawTranscript: sourceText,
          deliveryInstructions,
          buildBrief: approvedBrief,
          coursePlan: approvedPlan,
        })
      });

      if (!produceRes.ok || !produceRes.body) {
        const e = await produceRes.json().catch(() => ({ error: `HTTP ${produceRes.status}` })) as { error?: string; detail?: string };
        throw new Error(e.detail ?? e.error ?? `Produce stage: HTTP ${produceRes.status}`);
      }

      const reader = produceRes.body.getReader();
      const decoder = new TextDecoder();
      let fullBuffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        fullBuffer += decoder.decode(value, { stream: true });
      }
      let academyRaw: unknown = null;
      for (const line of fullBuffer.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        const parsed = JSON.parse(line.slice(6)) as { error?: string } & Record<string, unknown>;
        if (parsed.error) throw new Error(parsed.error);
        academyRaw = parsed;
        break;
      }

      if (!academyRaw) throw new Error("Produce stage: empty response from server");
      const academyData = AcademyPackageSchema.parse(academyRaw);
      setAcademyResult(academyData);
      localStorage.setItem("nexus_academy_preview", JSON.stringify(academyData));
      setActiveNav("review");
      addLog({
        level: "success",
        message: `Academy package ready — ${academyData.curriculum.length} module${academyData.curriculum.length !== 1 ? "s" : ""}, ${academyData.pricing.length} pricing tiers`,
        model: "deepseek"
      });
      handleStageChange("done");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Pipeline error";
      addLog({ level: "error", message: msg });
      handleStageChange("error");
    }
  }, [deliveryInstructions, addLog, handleStageChange]);

  const handleBlueprint = useCallback(async (ingestResult: IngestResult, sourceText = "") => {
    const hasVideoSource = ingestResult.assets.some((asset) => asset.type.toLowerCase().includes("video"));
    const nextBrief = AcademyBuildBriefSchema.parse({
      ...defaultAcademyBuildBrief(hasVideoSource),
      notes: deliveryInstructions.trim(),
    });
    setCurrentProjectId("");
    setLogicResult(null);
    setUiResult(null);
    setAcademyResult(null);
    setBuildBrief(nextBrief);
    setCoursePlan(null);
    setPlanError(null);
    setEditorError(null);
    setBlueprint(ingestResult);
    setRawTranscript(sourceText);
    setActiveNav("brief");
    setStage("idle");
    localStorage.setItem("nexus_academy_build_brief", JSON.stringify(nextBrief));

    addLog({
      level: "success",
      message: `Blueprint ready — ${ingestResult.workflow.length} step${ingestResult.workflow.length !== 1 ? "s" : ""}, ${ingestResult.assets.length} asset${ingestResult.assets.length !== 1 ? "s" : ""}`,
    });
    addLog({ level: "info", message: "Define the course before any downstream generation begins." });
  }, [addLog, deliveryInstructions]);

  const handleGenerateOutline = useCallback(async (nextBrief: AcademyBuildBriefData) => {
    if (!blueprint) return;
    const parsedBrief = AcademyBuildBriefSchema.safeParse(nextBrief);
    if (!parsedBrief.success || !isAcademyBuildBriefConfigured(parsedBrief.data)) {
      setPlanError("Add an audience, learning outcome, and at least one lesson type before generating the outline.");
      return;
    }

    setBuildBrief(parsedBrief.data);
    setPlanError(null);
    setIsPlanning(true);
    setStage("reasoning");
    addLog({ level: "info", message: "Generating an editable course outline from the approved build brief…", model: "deepseek" });
    try {
      const response = await fetch("/api/academy/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blueprint,
          sourceText: rawTranscript,
          buildBrief: parsedBrief.data,
        }),
      });
      const payload = await response.json().catch(() => null) as unknown;
      if (!response.ok) {
        const error = payload as { error?: string; detail?: string } | null;
        throw new Error(error?.detail ?? error?.error ?? `Outline stage: HTTP ${response.status}`);
      }
      const parsedOutline = AcademyOutlineSchema.safeParse(
        (payload && typeof payload === "object" && "outline" in payload)
          ? (payload as { outline?: unknown }).outline
          : payload,
      );
      if (!parsedOutline.success) {
        throw new Error("The outline service returned an invalid course plan.");
      }
      setCoursePlan(parsedOutline.data);
      setActiveNav("outline");
      setStage("idle");
      localStorage.setItem("nexus_academy_build_brief", JSON.stringify(parsedBrief.data));
      localStorage.setItem("nexus_academy_course_plan", JSON.stringify(parsedOutline.data));
      addLog({
        level: "success",
        message: `Editable outline ready — ${parsedOutline.data.modules.length} module${parsedOutline.data.modules.length !== 1 ? "s" : ""} to review`,
        model: "deepseek",
      });
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : "Could not generate the course outline.");
      setStage("error");
      addLog({ level: "error", message: error instanceof Error ? error.message : "Could not generate the course outline." });
    } finally {
      setIsPlanning(false);
    }
  }, [addLog, blueprint, rawTranscript]);

  const handleApproveOutline = useCallback(async (nextPlan: AcademyOutline) => {
    if (!blueprint) return;
    const parsedPlan = AcademyOutlineSchema.safeParse(nextPlan);
    if (!parsedPlan.success) {
      setPlanError("Save a valid course outline before building the course.");
      return;
    }
    setCoursePlan(parsedPlan.data);
    localStorage.setItem("nexus_academy_course_plan", JSON.stringify(parsedPlan.data));
    setPlanError(null);
    setIsBuilding(true);
    setActiveNav("review");
    await runDownstream(blueprint, rawTranscript, null, null, buildBrief, parsedPlan.data);
    setIsBuilding(false);
  }, [blueprint, buildBrief, rawTranscript, runDownstream]);

  // Resume from the first incomplete stage using whatever is already in state
  const handleResume = useCallback(async () => {
    if (!blueprint) return;
    if (!coursePlan) {
      setActiveNav("brief");
      return;
    }
    const resumeStage = !logicResult ? 2 : !uiResult ? 3 : 4;
    addLog({ level: "info", message: `Resuming pipeline from Stage ${resumeStage}…` });
    await runDownstream(blueprint, rawTranscript, logicResult, uiResult, buildBrief, coursePlan);
  }, [blueprint, buildBrief, coursePlan, rawTranscript, logicResult, uiResult, runDownstream, addLog]);

  // Map Academy stepper stages to the result view they drive.
  const STAGE_VIEW_BY_NAV: Record<string, "blueprint" | "logic" | "ui" | "academy" | null> = {
    overview:  null,
    analyse:   "blueprint",
    architect: "logic",
    design:    "ui",
    produce:   "academy",
    brief:     null,
    outline:   null,
    review:    null,
    deploy:    null,
    projects:  null,
    ebook:     null,
    sermon:    null,
  };
  const focusedStage = STAGE_VIEW_BY_NAV[activeNav] ?? undefined;
  const isFocused = activeNav !== "overview";
  const isSermonView = activeNav === "sermon";
  const isBookView = activeNav === "ebook";
  const isProjectsView = activeNav === "projects";
  const isAcademyWorkspace = !isSermonView && !isBookView && activeNav !== "projects";
  const showActivityPanel = isAcademyWorkspace;
  const showAcademyOverviewHeading = isAcademyWorkspace && activeNav === "overview";
  const activeAcademyStep: AcademyStepId | null = activeNav === "overview"
    ? "overview"
    : activeNav === "brief" || activeNav === "analyse"
      ? "brief"
      : activeNav === "outline" || activeNav === "architect" || activeNav === "design"
        ? "outline"
        : activeNav === "review" || activeNav === "produce"
          ? "review"
        : activeNav === "deploy"
          ? "deploy"
          : null;

  const handleAcademyStepSelect = useCallback((step: AcademyStepId) => {
    if (step === "overview") {
      setActiveNav("overview");
      return;
    }
    if (step === "brief") {
      setActiveNav("brief");
      return;
    }
    if (step === "outline") {
      setActiveNav(coursePlan ? "outline" : "brief");
      return;
    }
    if (step === "review") {
      setActiveNav(academyResult ? "review" : coursePlan ? "outline" : "brief");
      return;
    }
    setActiveNav(step);
  }, [academyResult, coursePlan]);

  const handleSermonTranscriptSelectionChange = useCallback((sources: EbookTranscriptSource[]) => {
    const parsed = EbookTranscriptSourceSchema.array().safeParse(sources);
    if (!parsed.success || (parsed.success && parsed.data.length > 10)) {
      const message = parsed.success && parsed.data.length > 10
        ? "Select no more than 10 sermon transcripts for the Ebook Pipeline."
        : "The sermon transcripts are not ready to import.";
      setEbookImportNotice({ type: "error", text: message });
      addLog({ level: "error", message });
      return;
    }

    if (parsed.data.length === 0) {
      setEbookTranscriptImports([]);
      setEbookImportNotice(null);
      return;
    }

    const imports = parsed.data.map((source, index) => ({
      ...source,
      requestId: `sermon-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
      slotIndex: index,
    }));
    const validatedImports = EbookTranscriptImportSchema.array().safeParse(imports);
    if (!validatedImports.success) {
      const message = "The sermon transcript selection could not be queued.";
      setEbookImportNotice({ type: "error", text: message });
      addLog({ level: "error", message });
      return;
    }

    setEbookImportNotice(null);
    setEbookTranscriptImports(validatedImports.data);
  }, [addLog]);

  const handleOpenEbookPipeline = useCallback(() => {
    setEbookImportNotice(null);
    setActiveNav("ebook");
  }, []);

  const handleEbookPipelineReset = useCallback(() => {
    setEbookTranscriptImports([]);
    setEbookImportNotice(null);
    setEbookManifest(null);
    setEbookSnapshot(null);
  }, []);

  const handleEbookTranscriptImportHandled = useCallback((
    requestId: string,
    result: { ok: boolean; message: string },
  ) => {
    setEbookTranscriptImports((current) => current.filter((item) => item.requestId !== requestId));
    setEbookImportNotice({
      type: result.ok ? "success" : "error",
      text: result.message,
    });
    addLog({
      level: result.ok ? "success" : "error",
      message: result.message,
    });
  }, [addLog]);

  const handleNavSelect = useCallback((id: string) => {
    if (id === "ebook") {
      setActiveNav("ebook");
      return;
    }
    if (id === "translate") {
      router.push("/translate");
      return;
    }
    setActiveNav(id);
  }, [router]);

  const handleProjectsToggle = useCallback(() => {
    if (activeNav === "projects") {
      setActiveNav(projectsReturnNav);
      return;
    }
    setProjectsReturnNav(activeNav);
    setActiveNav("projects");
  }, [activeNav, projectsReturnNav]);

  return (
    <div className="flex h-dvh max-h-dvh overflow-hidden bg-shell-950 bg-grid bg-radial-glow safe-area-frame">
      <NexusNav active={activeNav} onSelect={handleNavSelect} />

      {/* Content column — reserves bottom space for mobile bottom nav (~60px) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pb-[max(env(safe-area-inset-bottom),_3.75rem)] lg:pb-0">
        <StatusBar
          stage={stage}
          models={models}
          productName={isSermonView ? "Nexus Sermon" : isBookView ? "Nexus Ebook" : "Nexus Academy"}
          onAssistant={() => setAssistantOpen((v) => !v)}
          assistantActive={assistantOpen}
          onProjects={isAcademyWorkspace || isProjectsView ? handleProjectsToggle : undefined}
          projectsActive={isProjectsView}
        />
        {isAcademyWorkspace && (
          <AcademyPipelineStepper
            activeStep={activeAcademyStep}
            pipelineStage={stage}
            hasBlueprint={blueprint !== null}
            hasBuildBrief={isAcademyBuildBriefConfigured(buildBrief)}
            hasCoursePlan={coursePlan !== null}
            hasAcademy={academyResult !== null}
            hasPublishedCourse={Boolean(currentProjectId && projects.some((project) => (
              project.id === currentProjectId
              && project.academyPublishedSlug
              && (!project.academyPublishedVersion || project.academyPublishedVersion === project.academyDraftVersion)
            )))}
            onSelect={handleAcademyStepSelect}
          />
        )}

        {/*
          Mobile: flex-col + overflow-y-auto so panels stack and scroll.
          Desktop (lg+): two-column grid + overflow-hidden so panels fill height.
        */}
        <main
          style={{ WebkitOverflowScrolling: "touch" }}
          className={
          isSermonView
            ? "flex min-h-0 flex-1 overflow-hidden"
            : isBookView
              ? "flex flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-3 pb-3 lg:min-h-0 lg:overflow-hidden lg:pb-3"
              : showActivityPanel
              ? "mx-2 mb-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain rounded-2xl border border-cyan-500/10 bg-shell-950/20 p-3 shadow-panel lg:mx-3 lg:mb-3 lg:grid lg:grid-rows-[minmax(0,1fr)] lg:grid-cols-[240px_minmax(0,1fr)] lg:overflow-hidden lg:pb-3"
              : "mx-2 mb-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain rounded-2xl border border-cyan-500/10 bg-shell-950/20 p-3 shadow-panel lg:mx-3 lg:mb-3 lg:grid lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden lg:pb-3"
        }
        >

          {/* ── Focused agent views (non-overview nav) ── */}
          {isFocused ? (
            <>
              {/* Terminal — hidden for sermon mode to maximize writing/presentation space */}
              {showActivityPanel && (
                <div className="hidden lg:block lg:h-full lg:min-h-0 lg:overflow-hidden lg:col-span-1">
                  <TerminalLog
                    entries={logs}
                    isStreaming={stage === "ingesting" || stage === "reasoning"}
                  />
                </div>
              )}

              {/* Primary panel — full width on mobile, sermon uses full desktop width */}
              <div
                key={activeNav}
                className={isSermonView
                  ? "flex h-full min-w-0 flex-1 flex-col"
                  : isBookView
                    ? "flex min-h-[65dvh] flex-col animate-fade-up lg:flex-1 lg:min-h-0"
                    : showActivityPanel
                      ? "flex min-h-[65dvh] min-w-0 flex-col animate-fade-up lg:h-full lg:col-span-1 lg:min-h-0 lg:overflow-hidden"
                      : isProjectsView
                        ? "mx-auto flex min-h-0 w-full max-w-6xl flex-initial shrink-0 flex-col animate-fade-up lg:flex-1"
                        : "mx-auto flex w-full max-w-4xl flex-col animate-fade-up"}
              >
                {activeNav === "projects" ? (
                  <ProjectsPanel
                    projects={projects}
                    folders={folders}
                    suggestedName={blueprint?.title ?? academyResult?.academyName ?? ""}
                    canSave={Boolean(blueprint || academyResult)}
                    onSave={handleSaveProject}
                    onLoad={handleLoadProject}
                    onExport={handleExportProject}
                    onDelete={handleDeleteProject}
                    onImport={handleImportProject}
                    onMoveProject={handleMoveProject}
                    onCreateFolder={handleCreateFolder}
                    onRenameFolder={handleRenameFolder}
                    onDeleteFolder={handleDeleteFolder}
                    folderSyncError={folderSyncError}
                    onPublishAcademy={handlePublishAcademy}
                    onUnpublishAcademy={handleUnpublishAcademy}
                  />
                ) : activeNav === "ebook" ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-2xl border border-cyan-500/20 glass">
                    {ebookImportNotice && (
                      <div
                        role={ebookImportNotice.type === "error" ? "alert" : "status"}
                        aria-live="polite"
                        className={`mx-3 mt-3 rounded-xl border px-4 py-3 text-sm ${
                          ebookImportNotice.type === "error"
                            ? "border-red-500/40 bg-red-500/10 text-red-200"
                            : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                        }`}
                      >
                        {ebookImportNotice.text}
                      </div>
                    )}
                    <EbookPipeline
                      key={ebookPipelineKey}
                      ebookManifest={ebookManifest}
                      transcriptImports={ebookTranscriptImports}
                      onManifestReady={handleEbookManifestReady}
                      onPipelineSnapshotChange={setEbookSnapshot}
                      onTranscriptImportHandled={handleEbookTranscriptImportHandled}
                      onPipelineReset={handleEbookPipelineReset}
                    />
                  </div>
                ) : activeNav === "sermon" ? (
                  <SermonAssistantPanel
                    onSermonTranscriptSelectionChange={handleSermonTranscriptSelectionChange}
                    onOpenEbookPipeline={handleOpenEbookPipeline}
                    pendingEbookTranscriptCount={ebookTranscriptImports.length}
                  />
                ) : activeNav === "brief" ? (
                  <AcademyBuildBrief
                    brief={buildBrief}
                    sourceTitle={blueprint?.title ?? "your source material"}
                    hasVideoSource={Boolean(blueprint?.assets.some((asset) => asset.type.toLowerCase().includes("video")))}
                    isGenerating={isPlanning}
                    error={planError}
                    onChange={(nextBrief) => {
                      setBuildBrief(nextBrief);
                      setPlanError(null);
                    }}
                    onRecommend={() => {
                      if (!blueprint) return;
                      const recommended = recommendAcademyBuildBrief(
                        blueprint.summary,
                        Boolean(blueprint.assets.some((asset) => asset.type.toLowerCase().includes("video"))),
                      );
                      setBuildBrief(recommended);
                      setPlanError(null);
                    }}
                    onGenerateOutline={() => { void handleGenerateOutline(buildBrief); }}
                  />
                ) : activeNav === "outline" ? (
                  coursePlan ? (
                    <AcademyOutlineEditor
                      outline={coursePlan}
                      isBuilding={isBuilding}
                      error={planError}
                      onChange={(nextPlan) => {
                        setCoursePlan(nextPlan);
                        setPlanError(null);
                        localStorage.setItem("nexus_academy_course_plan", JSON.stringify(nextPlan));
                      }}
                      onApprove={(nextPlan) => { void handleApproveOutline(nextPlan); }}
                      onBack={() => setActiveNav("brief")}
                    />
                  ) : (
                    <div className="flex min-h-[300px] items-center justify-center rounded-2xl border border-red-500/20 bg-red-500/5 p-5 text-sm text-red-200">
                      Generate a course outline from the Define step before editing it.
                    </div>
                  )
                ) : activeNav === "review" ? (
                  academyResult ? (
                    <AcademyCourseEditor
                      academy={academyResult}
                      saving={editorSaving}
                      error={editorError}
                      onSave={async (updated) => {
                        setEditorSaving(true);
                        setEditorError(null);
                        try {
                          await persistAcademyUpdate(updated, "Course studio changes saved.");
                          if (!currentProjectId) {
                            const saved = await handleSaveProject(updated.academyName, undefined, updated);
                            if (!saved) throw new Error("Save the project before leaving the course studio.");
                          }
                        } catch (error) {
                          setEditorError(error instanceof Error ? error.message : "Could not save course changes.");
                        } finally {
                          setEditorSaving(false);
                        }
                      }}
                    />
                  ) : (
                    <div className="flex min-h-[300px] items-center justify-center rounded-2xl border border-cyan-500/20 bg-slate-950/40 p-5 text-sm text-slate-400">
                      Build the course from the approved outline before opening the course studio.
                    </div>
                  )
                ) : activeNav === "deploy" ? (
                  <div className="flex h-full flex-col gap-4 overflow-y-auto rounded-2xl border border-cyan-500/20 glass p-5">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-cyan-500">Deploy</p>
                    <h2 className="text-lg font-bold text-white">
                      {blueprint?.title ?? "No project yet"}
                    </h2>
                    {blueprint ? (
                      <div className="flex flex-col gap-3">
                        <a
                          href="/academy"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 text-sm font-semibold text-slate-950 shadow-glow transition hover:bg-cyan-400"
                        >
                          Launch Landing Page Preview
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" strokeLinecap="round" strokeLinejoin="round" /><path d="M15 3h6v6" strokeLinecap="round" strokeLinejoin="round" /><path d="M10 14 21 3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </a>
                        <a
                          href="/academy/learn"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-5 text-sm font-semibold text-cyan-300 transition hover:bg-cyan-500/20 hover:border-cyan-400/50"
                        >
                          Open Course Player
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" strokeLinecap="round" strokeLinejoin="round" /><path d="M15 3h6v6" strokeLinecap="round" strokeLinejoin="round" /><path d="M10 14 21 3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </a>
                        <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4 text-sm">
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400">Pipeline Status</p>
                          <p className={stage === "done" ? "text-emerald-400" : stage === "error" ? "text-red-400" : "text-slate-400"}>
                            {stage === "done" ? "Build complete — ready to deploy" : stage === "error" ? "Pipeline error" : stage === "idle" ? "Standing by" : "Pipeline running…"}
                          </p>
                          {stage === "error" && blueprint && (
                            <button
                              onClick={() => { void handleResume(); }}
                              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-amber-500/20 border border-amber-500/40 px-4 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/30 active:scale-95"
                            >
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4 flex-shrink-0">
                                <path d="M12 5v14M5 12l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                              Continue from {!logicResult ? "Stage 2 — Logic" : !uiResult ? "Stage 3 — Design" : "Stage 4 — Produce"}
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-400">Run the pipeline first to generate a deployable academy.</p>
                    )}
                  </div>
                ) : blueprint ? (
                  <PipelineResults
                    blueprint={blueprint}
                    logic={logicResult}
                    ui={uiResult}
                    academy={academyResult}
                    externalStage={focusedStage}
                    onSaveProject={handleSaveProject}
                  />
                ) : (
                  <div className="flex h-full min-h-[300px] items-center justify-center rounded-2xl border border-cyan-500/15 glass">
                    <p className="text-sm text-slate-400">Run the pipeline to see {activeNav} results</p>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* ── Overview (default) layout ── */
            <>
              {/* Terminal log — full width mobile, compact desktop activity column */}
              {showActivityPanel && (
                <div className="order-2 min-h-0 max-h-64 lg:order-none lg:min-h-0 lg:max-h-none lg:col-span-1">
                  <TerminalLog
                    entries={logs}
                    isStreaming={stage === "ingesting" || stage === "reasoning"}
                  />
                </div>
              )}

              {/* Workspace — source first, then results and recovery actions */}
              <div className={showActivityPanel
                ? "order-1 flex min-h-0 w-full shrink-0 flex-col gap-3 lg:order-none lg:col-span-1 lg:overflow-y-auto lg:pr-1"
                : "mx-auto flex w-full max-w-4xl flex-col gap-3"}
              >
                {showAcademyOverviewHeading && (
                  <header className="px-1 text-center lg:text-left">
                    <p className="text-[10px] font-bold uppercase tracking-[0.28em] text-cyan-300">Nexus Academy</p>
                    <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-100 sm:text-2xl">
                      Build a course from your source material
                    </h1>
                    <p className="mt-1 text-sm text-slate-500">
                      Turn a brief, transcript, URL, audio, or video into a deployable Academy course.
                    </p>
                  </header>
                )}
                <MediaUpload
                  onLog={addLog}
                  onBlueprint={handleBlueprint}
                  onStageChange={handleStageChange}
                  onDeliveryChange={setDeliveryInstructions}
                />
                {blueprint !== null && (
                  <>
                    <PipelineResults
                      blueprint={blueprint}
                      logic={logicResult}
                      ui={uiResult}
                      academy={academyResult}
                      onSaveProject={handleSaveProject}
                    />
                    {stage === "error" && (
                      <button
                        onClick={() => { void handleResume(); }}
                        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-amber-500/20 border border-amber-500/40 px-4 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/30 active:scale-95"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4 flex-shrink-0">
                          <path d="M12 5v14M5 12l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        Continue from {!logicResult ? "Stage 2 — Logic" : !uiResult ? "Stage 3 — Design" : "Stage 4 — Produce"}
                      </button>
                    )}
                  </>
                )}

              </div>
            </>
          )}
        </main>
      </div>

      {/* Director AI drawer — toggled from StatusBar */}
      <AssistantPanel
        isOpen={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        academy={academyResult}
        buildBrief={buildBrief}
        coursePlan={coursePlan}
        onUpdate={handleAssistantUpdate}
        siteConfig={siteConfig}
        onSiteUpdate={handleSiteUpdate}
        ebookManifest={ebookManifest}
        onEbookUpdate={(updated, summary) => {
          setEbookManifest(updated);
          if (summary) addLog({ level: "success", message: `Director: ${summary}`, model: "deepseek" });
        }}
        ebookPipelineSnapshot={ebookSnapshot}
        loadedHistory={chatHistory}
        loadKey={panelLoadKey}
        onChatChange={setChatHistory}
      />
    </div>
  );
}
