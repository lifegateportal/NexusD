"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { z } from "zod";
import DragReorderList from "@/app/components/DragReorderList";
import ShortsPlayer from "@/app/components/ShortsPlayer";
import ShortsTimeline, { type ShortsTimelineItem } from "@/app/components/ShortsTimeline";
import { deleteShortSource, getShortSource, saveShortSource } from "@/lib/short-video-store";
import { exportShortVideo } from "@/lib/short-video-export";
import {
  ShortAgentSettingsSchema,
  ShortAppearancePresetSchema,
  ShortCatalogSchema,
  GeneratedShortSuggestionsSchema,
  PublicShortCatalogSchema,
  ShortOverlayPresetResponseSchema,
  ShortOverlaySchema,
  ShortProjectSchema,
  ShortProjectVersionIndexSchema,
  ShortTranscriptWordTimingSchema,
  ShortMusicTrackSchema,
  type ShortBrollClip,
  type ShortAppearancePreset,
  type ShortCropKeyframe,
  type ShortFrameSlot,
  type ShortMusicTrack,
  type ShortOverlay,
  type ShortOverlayPreset,
  type ShortOverlayPresetLayer,
  type ShortProject,
  type ShortProjectVersion,
  type ShortSummary,
  type ShortTranscriptCut,
  MAX_VIDEO_SOURCE_FILE_BYTES,
} from "@/lib/schemas/video-short";
import {
  getDeletedTranscriptWordIndexes,
  getEditedTranscriptText,
  getRemovedTranscriptWordIndexes,
  getTranscriptWordTimeRange,
  getTranscriptWords,
} from "@/lib/short-transcript-edits";
import { createShortSlug, createUploadedShortProject } from "@/lib/short-video-utils";
import {
  DirectorVideoCatalogSchema,
  filterSermonSegments,
} from "@/lib/schemas/library-video";
import {
  ShortImageLibrarySchema,
  type ShortImageAsset,
} from "@/lib/schemas/short-assets";
import {
  ShortBrollSuggestionsResponseSchema,
  ShortMusicFavoriteSchema,
  ShortMusicLibrarySchema,
  ShortMusicSuggestionsResponseSchema,
  type ShortBrollSuggestion,
  type ShortMusicFavorite,
  type ShortMusicSuggestion,
} from "@/lib/schemas/short-media";
import {
  ShortCaptureCreateResponseSchema,
  ShortCaptureJobStatusResponseSchema,
  type ShortCaptureJobStatusResponse,
} from "@/lib/schemas/short-capture";
import { transcribeVideoSource } from "@/lib/video-transcription";

const ErrorSchema = z.object({ error: z.string() });
const CaptureHistoryResponseSchema = z.object({
  job: ShortCaptureJobStatusResponseSchema.nullable(),
}).strict();
const SuggestionResponseSchema = GeneratedShortSuggestionsSchema;
const AlignmentResponseSchema = z.object({
  wordTimings: z.array(ShortTranscriptWordTimingSchema).max(50000),
  matchedWords: z.number().int().min(0),
  totalWords: z.number().int().min(0),
}).strict();
const CleanupSuggestionsResponseSchema = z.object({
  suggestions: z.array(z.object({
    segmentIndex: z.number().int().min(0).max(4999),
    wordIndex: z.number().int().min(0).max(49999),
    wordText: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(200),
  }).strict()).max(40),
}).strict();
type CleanupSuggestion = z.infer<typeof CleanupSuggestionsResponseSchema>["suggestions"][number];
type PauseSuggestion = { id: string; startSeconds: number; endSeconds: number };
const UploadResponseSchema = z.object({
  presignedUrl: z.string().url(),
  sourceUrl: z.string().url(),
  contentType: z.enum([
    "video/mp4",
    "video/webm",
    "audio/mpeg",
    "audio/mp4",
    "audio/aac",
    "audio/wav",
    "audio/x-wav",
    "image/png",
    "image/jpeg",
    "image/webp",
  ]),
});

type Video = z.infer<typeof DirectorVideoCatalogSchema>["videos"][number];
type Suggestion = z.infer<typeof SuggestionResponseSchema>["suggestions"][number];
const captureStatusLabels: Record<ShortCaptureJobStatusResponse["status"], string> = {
  queued: "Queued",
  starting: "Starting browser",
  capturing: "Capturing playback",
  uploading: "Saving MP4",
  completed: "Capture complete",
  failed: "Capture failed",
};
type SuggestedBoundaries = Pick<
  z.infer<typeof SuggestionResponseSchema>,
  "videoStartSeconds" | "videoEndSeconds" | "sermonStartSeconds" | "sermonEndSeconds"
>;
type OverlayTimelineAction = "start" | "move" | "end";
type OverlayTimelineDrag = {
  id: string;
  action: OverlayTimelineAction;
  clientX: number;
  trackWidth: number;
  startSeconds: number;
  endSeconds: number;
};

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const body: unknown = await response.json();
  if (!response.ok) {
    const parsed = ErrorSchema.safeParse(body);
    throw new Error(parsed.success ? parsed.data.error : `Request failed (HTTP ${response.status}).`);
  }
  return body;
}

async function uploadShortAsset(file: File): Promise<string> {
  const body = await requestJson("/api/ebook/shorts/source", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: file.name, contentType: file.type, size: file.size }),
  });
  const upload = UploadResponseSchema.safeParse(body);
  if (!upload.success || upload.data.contentType !== file.type) {
    throw new Error("The Shorts asset upload service returned invalid file details.");
  }
  const response = await fetch(upload.data.presignedUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!response.ok) throw new Error(`Asset upload failed (HTTP ${response.status}).`);
  return upload.data.sourceUrl;
}

function readMediaDuration(file: File, type: "audio" | "video"): Promise<number> {
  const media = document.createElement(type);
  const objectUrl = URL.createObjectURL(file);
  media.preload = "metadata";
  media.src = objectUrl;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      media.removeEventListener("loadedmetadata", onLoaded);
      media.removeEventListener("error", onError);
      media.removeAttribute("src");
      media.load();
      URL.revokeObjectURL(objectUrl);
    };
    const onLoaded = () => {
      const duration = media.duration;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) {
        reject(new Error("Media duration must be between 0 and 60 minutes."));
        return;
      }
      resolve(duration);
    };
    const onError = () => {
      cleanup();
      reject(new Error("The selected media file could not be read by this browser."));
    };
    media.addEventListener("loadedmetadata", onLoaded, { once: true });
    media.addEventListener("error", onError, { once: true });
  });
}

function getVideoContentType(file: File): "video/mp4" | "video/webm" {
  if (file.type === "video/mp4" || file.type === "video/webm") return file.type;
  const filename = file.name.toLocaleLowerCase();
  if (filename.endsWith(".mp4")) return "video/mp4";
  if (filename.endsWith(".webm")) return "video/webm";
  throw new Error("Choose an MP4 or WebM source video.");
}

function getAudioContentType(file: File): "audio/mpeg" | "audio/mp4" | "audio/aac" | "audio/wav" | "audio/x-wav" {
  const declaredType: Record<string, "audio/mpeg" | "audio/mp4" | "audio/aac" | "audio/wav" | "audio/x-wav"> = {
    "audio/mpeg": "audio/mpeg",
    "audio/mp4": "audio/mp4",
    "audio/aac": "audio/aac",
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/x-wav",
  };
  if (declaredType[file.type]) return declaredType[file.type];
  const filename = file.name.toLocaleLowerCase();
  if (filename.endsWith(".mp3")) return "audio/mpeg";
  if (filename.endsWith(".m4a")) return "audio/mp4";
  if (filename.endsWith(".aac")) return "audio/aac";
  if (filename.endsWith(".wav")) return "audio/wav";
  throw new Error("Choose an MP3, M4A, AAC, or WAV instrumental file.");
}

function getFramePosition(slot: ShortFrameSlot, timeSeconds: number): ShortCropKeyframe {
  const frames = [...slot.keyframes].sort((a, b) => a.timeSeconds - b.timeSeconds);
  if (frames.length === 0) return { timeSeconds, x: 50, y: 50, zoom: 1, fit: slot.fit };
  if (timeSeconds <= frames[0].timeSeconds) return { ...frames[0], fit: frames[0].fit ?? slot.fit };
  for (let index = 1; index < frames.length; index += 1) {
    const previous = frames[index - 1];
    const next = frames[index];
    if (timeSeconds < next.timeSeconds) {
      const progress = (timeSeconds - previous.timeSeconds) / Math.max(0.001, next.timeSeconds - previous.timeSeconds);
      return {
        timeSeconds,
        x: previous.x + (next.x - previous.x) * progress,
        y: previous.y + (next.y - previous.y) * progress,
        zoom: previous.zoom + (next.zoom - previous.zoom) * progress,
        fit: previous.fit ?? slot.fit,
      };
    }
  }
  const last = frames[frames.length - 1];
  return { ...last, fit: last.fit ?? slot.fit };
}

function filterCaptions(video: Video | undefined, startSeconds: number, endSeconds: number) {
  return (video ? filterSermonSegments(video.segments, video) : []).filter(
    (segment) => segment.endSeconds > startSeconds && segment.startSeconds < endSeconds,
  );
}

function filterSuggestionsToSermonBounds(suggestions: Suggestion[], video?: Video): Suggestion[] {
  if (!video) return suggestions;
  return suggestions.filter((suggestion) => (
    (video.sermonStartSeconds === undefined || suggestion.startSeconds >= video.sermonStartSeconds)
    && (video.sermonEndSeconds === undefined || suggestion.endSeconds <= video.sermonEndSeconds)
  ));
}

function getTranscriptBounds(
  segments: Video["segments"],
  video?: Video,
): { start: number; end: number } | null {
  if (segments.length === 0) return null;
  return {
    start: video?.sermonStartSeconds ?? segments[0].startSeconds,
    end: Math.min(
      video?.sermonEndSeconds ?? Number.POSITIVE_INFINITY,
      segments[segments.length - 1].endSeconds,
    ),
  };
}

function resizeFrameSlots(
  slots: ShortFrameSlot[],
  startSeconds: number,
  endSeconds: number,
): ShortFrameSlot[] {
  const sorted = [...slots].sort((a, b) => a.startSeconds - b.startSeconds);
  const boundaries = [
    startSeconds,
    ...sorted.flatMap((slot) => [slot.startSeconds, slot.endSeconds])
      .filter((time) => time > startSeconds && time < endSeconds),
    endSeconds,
  ].sort((a, b) => a - b).filter((time, index, values) =>
    index === 0 || time - values[index - 1] > 0.001,
  );
  return boundaries.slice(0, -1).flatMap((slotStart, index) => {
    const slotEnd = boundaries[index + 1];
    if (slotEnd <= slotStart) return [];
    const midpoint = (slotStart + slotEnd) / 2;
    const source = sorted.find((slot) => midpoint >= slot.startSeconds && midpoint <= slot.endSeconds)
      ?? (midpoint < sorted[0].startSeconds ? sorted[0] : sorted[sorted.length - 1]);
    const samplePosition = (timeSeconds: number) =>
      getFramePosition(source, Math.max(source.startSeconds, Math.min(source.endSeconds, timeSeconds)));
    const keyframes = [
      { ...samplePosition(slotStart), timeSeconds: slotStart },
      ...source.keyframes.filter((frame) => frame.timeSeconds > slotStart && frame.timeSeconds < slotEnd),
      { ...samplePosition(slotEnd), timeSeconds: slotEnd },
    ].sort((a, b) => a.timeSeconds - b.timeSeconds)
      .filter((frame, frameIndex, frames) =>
        frameIndex === 0 || frame.timeSeconds - frames[frameIndex - 1].timeSeconds > 0.001,
      );
    return [{ ...source, startSeconds: slotStart, endSeconds: slotEnd, keyframes }];
  });
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function presetLayerToOverlay(
  layer: ShortOverlayPresetLayer,
  startSeconds: number,
  endSeconds: number,
): ShortOverlay {
  const base = {
    id: crypto.randomUUID(),
    startSeconds,
    endSeconds,
    opacity: 1,
    fontSize: 28,
    textColor: "#ffffff",
    backgroundColor: "transparent",
    borderColor: layer.accentColor,
    borderWidth: 2,
    borderRadius: 8,
    zIndex: 60,
    text: layer.text,
  };
  const style = {
    headline: {
      type: "text" as const, left: 7, top: 10, width: 86, height: 28,
      fontSize: 42, textStyle: "headline" as const,
    },
    "lower-third": {
      type: "text" as const, left: 5, top: 72, width: 90, height: 20,
      fontSize: 24, textStyle: "lower-third" as const,
      backgroundColor: "#101827", borderRadius: 10, opacity: 0.96,
    },
    "pill-label": {
      type: "text" as const, left: 7, top: 8, width: 48, height: 12,
      fontSize: 16, textStyle: "pill" as const,
      backgroundColor: "#111827", borderWidth: 1, borderRadius: 100,
    },
    "outline-frame": {
      type: "frame" as const, left: 3, top: 3, width: 94, height: 94,
      frameStyle: "outline" as const, borderWidth: 2, borderRadius: 12,
    },
    "corner-frame": {
      type: "frame" as const, left: 3, top: 3, width: 94, height: 94,
      frameStyle: "corner-brackets" as const, borderWidth: 3, borderRadius: 8,
    },
    "neon-frame": {
      type: "frame" as const, left: 3, top: 3, width: 94, height: 94,
      frameStyle: "neon" as const, borderWidth: 2, borderRadius: 14, opacity: 0.9,
    },
  } satisfies Record<ShortOverlayPresetLayer["style"], Record<string, unknown>>;
  return ShortOverlaySchema.parse({ ...base, ...style[layer.style] });
}

export default function ShortsStudio() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [shorts, setShorts] = useState<ShortSummary[]>([]);
  const [publishedShorts, setPublishedShorts] = useState<
    z.infer<typeof PublicShortCatalogSchema>["shorts"]
  >([]);
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [directYoutubeUrl, setDirectYoutubeUrl] = useState("");
  const [shortSearch, setShortSearch] = useState("");
  const [shortFilter, setShortFilter] = useState<"all" | "draft" | "published">("all");
  const [project, setProject] = useState<ShortProject | null>(null);
  const [rangeDraft, setRangeDraft] = useState<{ startSeconds: number; endSeconds: number } | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [seekRequestSeconds, setSeekRequestSeconds] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestionsVideoId, setSuggestionsVideoId] = useState("");
  const [suggestionsSourceSlug, setSuggestionsSourceSlug] = useState("");
  const [suggestedBoundaries, setSuggestedBoundaries] = useState<SuggestedBoundaries | null>(null);
  const [cleanupSuggestions, setCleanupSuggestions] = useState<CleanupSuggestion[]>([]);
  const [savedVersions, setSavedVersions] = useState<ShortProjectVersion[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [undoProjects, setUndoProjects] = useState<ShortProject[]>([]);
  const [redoProjects, setRedoProjects] = useState<ShortProject[]>([]);
  const [hasPendingHistory, setHasPendingHistory] = useState(false);
  const [webBrollSuggestions, setWebBrollSuggestions] = useState<ShortBrollSuggestion[]>([]);
  const [webMusicSuggestions, setWebMusicSuggestions] = useState<ShortMusicSuggestion[]>([]);
  const [musicFavorites, setMusicFavorites] = useState<ShortMusicFavorite[]>([]);
  const [imageAssets, setImageAssets] = useState<ShortImageAsset[]>([]);
  const [manualBrollQuery, setManualBrollQuery] = useState("");
  const [mediaSuggestionsProjectSlug, setMediaSuggestionsProjectSlug] = useState("");
  const [mediaSearchKind, setMediaSearchKind] = useState<"broll" | "music" | null>(null);
  const [agentInstructions, setAgentInstructions] = useState("");
  const [overlayPresets, setOverlayPresets] = useState<ShortOverlayPreset[]>([]);
  const [appearancePresets, setAppearancePresets] = useState<ShortAppearancePreset[]>([]);
  const [overlayBrief, setOverlayBrief] = useState("");
  const [appearancePresetName, setAppearancePresetName] = useState("");
  const [appearanceLogoOverlayId, setAppearanceLogoOverlayId] = useState("");
  const [captionDrafts, setCaptionDrafts] = useState<Record<number, string>>({});
  const [sermonBoundaryDrafts, setSermonBoundaryDrafts] = useState<Record<string, { start: string; end: string }>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sourceTranscribing, setSourceTranscribing] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportDownloadUrl, setExportDownloadUrl] = useState<string | null>(null);
  const [exportFileName, setExportFileName] = useState("");
  const [captureJob, setCaptureJob] = useState<ShortCaptureJobStatusResponse | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [scrollEditorOnUpdate, setScrollEditorOnUpdate] = useState(false);
  const localFileRef = useRef<File | null>(null);
  const rangeDraftRef = useRef<{ startSeconds: number; endSeconds: number } | null>(null);
  const editorRef = useRef<HTMLElement>(null);
  const overlayTimelineDragRef = useRef<OverlayTimelineDrag | null>(null);
  const lastHistoryProjectRef = useRef<ShortProject | null>(null);
  const pendingHistoryProjectRef = useRef<ShortProject | null>(null);
  const historyTimerRef = useRef<number | null>(null);
  const skipHistoryRef = useRef(false);

  useEffect(() => {
    rangeDraftRef.current = null;
    setRangeDraft(null);
  }, [project?.slug, project?.startSeconds, project?.endSeconds]);

  const selectedVideo = useMemo(
    () => videos.find((video) => video.videoId === (project?.sourceVideoId ?? selectedVideoId)),
    [project?.sourceVideoId, selectedVideoId, videos],
  );
  const selectedVideoSegments = useMemo(
    () => selectedVideo ? filterSermonSegments(selectedVideo.segments, selectedVideo) : [],
    [selectedVideo],
  );
  const visibleShorts = useMemo(() => {
    const query = shortSearch.trim().toLowerCase();
    const filtered = shorts.filter((short) =>
      (shortFilter === "all" || short.status === shortFilter)
      && (!query || `${short.title} ${short.sourceType} ${short.status}`.toLowerCase().includes(query)),
    );
    if (shortFilter === "draft") return filtered;
    const publishedOrder = new Map(publishedShorts.map((short, index) => [short.slug, index] as const));
    return filtered.sort((first, second) =>
      (publishedOrder.get(first.slug) ?? Number.MAX_SAFE_INTEGER)
      - (publishedOrder.get(second.slug) ?? Number.MAX_SAFE_INTEGER),
    );
  }, [publishedShorts, shortFilter, shortSearch, shorts]);
  const visiblePublishedShorts = useMemo(() => {
    const query = shortSearch.trim().toLowerCase();
    return publishedShorts.filter((short) =>
      !query
      || `${short.title} ${short.sourceType} ${short.videoTitle ?? ""} published`.toLowerCase().includes(query),
    );
  }, [publishedShorts, shortSearch]);
  const savedShortCount = shorts.filter((short) => short.status === "draft").length + publishedShorts.length;
  const hasVisibleShorts = shortFilter === "draft"
    ? visibleShorts.length > 0
    : visibleShorts.length > 0 || visiblePublishedShorts.length > 0;
  const captureProjectSlug = project?.slug ?? "";
  const captureVideoId = project?.source.type === "youtube" ? project.source.videoId : "";
  const captureSourceKey = project
    ? `${project.slug}:${project.source.type === "youtube" ? project.source.videoId : "upload"}`
    : "";
  const sourceSegments = project?.sourceTranscript
    ?? (project?.source.type === "upload" ? [] : selectedVideoSegments);
  const sourceTranscriptVideo = project?.source.type === "upload" ? undefined : selectedVideo;
  const sourceVideoBounds = project?.sourceDurationSeconds
    ? { start: 0, end: project.sourceDurationSeconds }
    : getTranscriptBounds(sourceSegments, sourceTranscriptVideo);
  const displayedRange = {
    startSeconds: rangeDraft?.startSeconds ?? project?.startSeconds ?? 0,
    endSeconds: rangeDraft?.endSeconds ?? project?.endSeconds ?? 0,
  };
  const sermonBoundaryDraft = selectedVideo
    ? sermonBoundaryDrafts[selectedVideo.videoId] ?? {
      start: selectedVideo.sermonStartSeconds?.toString() ?? "",
      end: selectedVideo.sermonEndSeconds?.toString() ?? "",
    }
    : null;
  const activeSlotIndex = project
    ? Math.max(0, project.frameSlots.findIndex((slot) =>
      currentTime >= slot.startSeconds && currentTime <= slot.endSeconds,
    ))
    : 0;
  const activeSlot = project?.frameSlots[activeSlotIndex];
  const framePosition = activeSlot ? getFramePosition(activeSlot, currentTime) : null;
  const removedTranscriptWords = useMemo(
    () => getRemovedTranscriptWordIndexes(project?.transcriptCuts ?? []),
    [project?.transcriptCuts],
  );
  const timelineItems = useMemo<ShortsTimelineItem[]>(() => {
    if (!project) return [];
    return [
      ...project.captions.map((caption, index) => ({
        id: `caption-${index}`,
        kind: "caption" as const,
        label: `Caption ${index + 1}`,
        startSeconds: caption.startSeconds,
        endSeconds: caption.endSeconds,
        editable: false,
      })),
      ...(project.source.type === "upload" ? project.transcriptCuts : []).map((cut) => ({
        id: cut.id,
        kind: "cut" as const,
        label: `Cut: ${cut.wordText}`,
        startSeconds: cut.startSeconds,
        endSeconds: cut.endSeconds,
        editable: true,
      })),
      ...(project.source.type === "upload" ? project.pauseCuts : []).map((cut) => ({
        id: cut.id,
        kind: "pause" as const,
        label: cut.reason,
        startSeconds: cut.startSeconds,
        endSeconds: cut.endSeconds,
        editable: true,
      })),
      ...project.brollClips.map((clip, index) => ({
        id: clip.id,
        kind: "broll" as const,
        label: `B-roll ${index + 1}`,
        startSeconds: clip.startSeconds,
        endSeconds: clip.endSeconds,
        editable: true,
      })),
      ...project.musicTracks.map((track, index) => ({
        id: track.id,
        kind: "music" as const,
        label: `Music ${index + 1}`,
        startSeconds: track.startSeconds,
        endSeconds: track.endSeconds,
        editable: true,
      })),
      ...project.overlays.map((overlay, index) => ({
        id: overlay.id,
        kind: "overlay" as const,
        label: `${overlay.type === "image" ? "Image" : overlay.type === "text" ? "Text" : "Frame"} ${index + 1}`,
        startSeconds: overlay.startSeconds,
        endSeconds: overlay.endSeconds,
        editable: true,
      })),
    ];
  }, [project]);
  const pauseSuggestions = useMemo<PauseSuggestion[]>(() => {
    if (!project || project.source.type !== "upload") return [];
    const captions = [...project.captions].sort((a, b) => a.startSeconds - b.startSeconds);
    return captions.slice(1).flatMap((caption, index) => {
      const previous = captions[index];
      const startSeconds = Math.max(project.startSeconds, previous.endSeconds);
      const endSeconds = Math.min(project.endSeconds, caption.startSeconds);
      if (endSeconds - startSeconds < 1.25) return [];
      if (project.pauseCuts.some((cut) => cut.startSeconds < endSeconds && cut.endSeconds > startSeconds)) return [];
      return [{ id: `${previous.startSeconds}-${caption.startSeconds}`, startSeconds, endSeconds }];
    });
  }, [project]);

  useEffect(() => {
    let active = true;
    Promise.all([
      requestJson("/api/ebook/videos", { cache: "no-store" }),
      requestJson("/api/ebook/shorts", { cache: "no-store" }),
      requestJson("/api/library/shorts", { cache: "no-store" }),
      requestJson("/api/ebook/shorts/settings", { cache: "no-store" }),
    ]).then(async ([videoBody, shortBody, publicShortBody, settingsBody]) => {
      const videoCatalog = DirectorVideoCatalogSchema.safeParse(videoBody);
      const shortCatalog = ShortCatalogSchema.safeParse(shortBody);
      const publicShortCatalog = PublicShortCatalogSchema.safeParse(publicShortBody);
      const settings = ShortAgentSettingsSchema.safeParse(settingsBody);
      if (!videoCatalog.success || !shortCatalog.success || !publicShortCatalog.success || !settings.success) {
        throw new Error("Nexus Director returned an invalid video or Shorts catalog.");
      }
      if (active) {
        setVideos(videoCatalog.data.videos);
        setShorts(shortCatalog.data.shorts);
        setPublishedShorts(publicShortCatalog.data.shorts);
        setAgentInstructions(settings.data.instructions);
        setOverlayPresets(settings.data.overlayPresets);
        setAppearancePresets(settings.data.appearancePresets);
      }
      const generatedBody = await requestJson("/api/ebook/shorts/suggest", { cache: "no-store" });
      const generated = SuggestionResponseSchema.nullable().safeParse(generatedBody);
      if (!generated.success) {
        throw new Error("Nexus Director returned invalid saved clip suggestions.");
      }
      const savedGeneration = generated.data;
      const savedVideo = savedGeneration?.videoId
        ? videoCatalog.data.videos.find((video) => video.videoId === savedGeneration.videoId)
        : undefined;
      if (
        active
        && savedGeneration
        && savedVideo
      ) {
        setSelectedVideoId(savedVideo.videoId);
        setSuggestions(filterSuggestionsToSermonBounds(savedGeneration.suggestions, savedVideo));
        setSuggestionsVideoId(savedVideo.videoId);
        setSuggestionsSourceSlug("");
        setSuggestedBoundaries({
          videoStartSeconds: savedGeneration.videoStartSeconds,
          videoEndSeconds: savedGeneration.videoEndSeconds,
          sermonStartSeconds: savedGeneration.sermonStartSeconds,
          sermonEndSeconds: savedGeneration.sermonEndSeconds,
        });
        setNotice("Restored the latest generated clip ideas from server storage.");
      }
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : "Could not load Shorts Studio.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedVideoId) return;
    let active = true;
    requestJson(`/api/ebook/shorts/suggest?videoId=${encodeURIComponent(selectedVideoId)}`, { cache: "no-store" })
      .then((body) => {
        const parsed = SuggestionResponseSchema.nullable().safeParse(body);
        if (!parsed.success) throw new Error("Nexus Director returned invalid saved clip suggestions.");
        if (!active) return;
        const generation = parsed.data;
        const video = videos.find((item) => item.videoId === selectedVideoId);
        setSuggestions(generation
          ? filterSuggestionsToSermonBounds(generation.suggestions, video)
          : []);
        setSuggestionsVideoId(generation?.videoId ?? "");
        setSuggestionsSourceSlug("");
        setSuggestedBoundaries(generation ? {
          videoStartSeconds: generation.videoStartSeconds,
          videoEndSeconds: generation.videoEndSeconds,
          sermonStartSeconds: generation.sermonStartSeconds,
          sermonEndSeconds: generation.sermonEndSeconds,
        } : null);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load saved clip suggestions.");
      });
    return () => { active = false; };
  }, [selectedVideoId, videos]);

  useEffect(() => {
    let active = true;
    requestJson("/api/ebook/shorts/music-library", { cache: "no-store" })
      .then((body) => {
        const parsed = ShortMusicLibrarySchema.safeParse(body);
        if (!parsed.success) throw new Error("Nexus Director returned an invalid saved music library.");
        if (active) setMusicFavorites(parsed.data.favorites);
      })
      .catch((libraryError: unknown) => {
        if (active) setError(libraryError instanceof Error ? libraryError.message : "Could not load saved music.");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    requestJson("/api/ebook/shorts/image-library", { cache: "no-store" })
      .then((body) => {
        const parsed = ShortImageLibrarySchema.safeParse(body);
        if (!parsed.success) throw new Error("Nexus Director returned an invalid saved image library.");
        if (active) setImageAssets(parsed.data.images);
      })
      .catch((libraryError: unknown) => {
        if (active) setError(libraryError instanceof Error ? libraryError.message : "Could not load saved images.");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (project?.source.type !== "upload" || !project.sourceTranscript?.length) return;
    let active = true;
    requestJson(`/api/ebook/shorts/suggest?sourceSlug=${encodeURIComponent(project.slug)}`, { cache: "no-store" })
      .then((body) => {
        const parsed = SuggestionResponseSchema.nullable().safeParse(body);
        if (!parsed.success) throw new Error("Nexus Director returned invalid saved upload suggestions.");
        if (!active) return;
        const generation = parsed.data;
        setSuggestions(generation?.suggestions ?? []);
        setSuggestionsVideoId("");
        setSuggestionsSourceSlug(generation?.sourceSlug ?? "");
        setSuggestedBoundaries(generation ? {
          videoStartSeconds: generation.videoStartSeconds,
          videoEndSeconds: generation.videoEndSeconds,
          sermonStartSeconds: generation.sermonStartSeconds,
          sermonEndSeconds: generation.sermonEndSeconds,
        } : null);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load saved upload suggestions.");
      });
    return () => { active = false; };
  }, [project?.slug, project?.source.type, project?.sourceTranscript?.length]);

  useEffect(() => () => {
    if (localVideoUrl?.startsWith("blob:")) URL.revokeObjectURL(localVideoUrl);
  }, [localVideoUrl]);

  useEffect(() => {
    if (!scrollEditorOnUpdate || !project) return;
    editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setScrollEditorOnUpdate(false);
  }, [project, scrollEditorOnUpdate]);

  useEffect(() => () => {
    if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
  }, []);

  useEffect(() => {
    setCaptionDrafts({});
    setCleanupSuggestions([]);
    setExportDownloadUrl(null);
    setCaptureJob(null);
  }, [project?.slug]);

  useEffect(() => {
    if (!captureJob || ["completed", "failed"].includes(captureJob.status)) return;
    let active = true;
    let timer: number | null = null;
    const poll = async () => {
      try {
        const body = await requestJson(`/api/ebook/shorts/capture/${captureJob.jobId}`, { cache: "no-store" });
        const parsed = ShortCaptureJobStatusResponseSchema.safeParse(body);
        if (!parsed.success) throw new Error("Nexus Director returned an invalid capture job status.");
        if (active) setCaptureJob(parsed.data);
      } catch (pollError) {
        if (active) setError(pollError instanceof Error ? pollError.message : "Could not check Shorts capture status.");
      } finally {
        if (active) timer = window.setTimeout(() => void poll(), 1500);
      }
    };
    void poll();
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [captureJob?.jobId, captureJob?.status]);

  useEffect(() => {
    setCaptureJob(null);
    if (!captureProjectSlug || !captureVideoId) return;
    let active = true;
    requestJson(`/api/ebook/shorts/capture?slug=${encodeURIComponent(captureProjectSlug)}`, { cache: "no-store" })
      .then((body) => {
        const parsed = CaptureHistoryResponseSchema.safeParse(body);
        if (!parsed.success) throw new Error("Nexus Director returned invalid Shorts capture history.");
        if (active) setCaptureJob(parsed.data.job);
      })
      .catch((historyError) => {
        if (active) setError(historyError instanceof Error ? historyError.message : "Could not load Shorts capture history.");
      });
    return () => { active = false; };
  }, [captureProjectSlug, captureSourceKey, captureVideoId]);

  useEffect(() => () => {
    if (exportDownloadUrl) URL.revokeObjectURL(exportDownloadUrl);
  }, [exportDownloadUrl]);

  useEffect(() => {
    const previous = lastHistoryProjectRef.current;
    if (skipHistoryRef.current) {
      skipHistoryRef.current = false;
      if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
      pendingHistoryProjectRef.current = null;
      setHasPendingHistory(false);
      lastHistoryProjectRef.current = project;
      if (!previous || previous.slug !== project?.slug) {
        setUndoProjects([]);
        setRedoProjects([]);
      }
      return;
    }
    if (!project || !previous || previous.slug !== project.slug) {
      if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
      pendingHistoryProjectRef.current = null;
      lastHistoryProjectRef.current = project;
      setUndoProjects([]);
      setRedoProjects([]);
      setHasPendingHistory(false);
      return;
    }
    if (previous === project) return;
    lastHistoryProjectRef.current = project;
    if (!pendingHistoryProjectRef.current) {
      pendingHistoryProjectRef.current = previous;
      setHasPendingHistory(true);
    }
    if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
    historyTimerRef.current = window.setTimeout(() => {
      const snapshot = pendingHistoryProjectRef.current;
      pendingHistoryProjectRef.current = null;
      historyTimerRef.current = null;
      setHasPendingHistory(false);
      if (!snapshot) return;
      setUndoProjects((current) => [...current, snapshot].slice(-30));
      setRedoProjects([]);
    }, 350);
  }, [project]);

  async function refreshShorts(): Promise<void> {
    const [body, publicBody] = await Promise.all([
      requestJson("/api/ebook/shorts", { cache: "no-store" }),
      requestJson("/api/library/shorts", { cache: "no-store" }),
    ]);
    const parsed = ShortCatalogSchema.safeParse(body);
    const publicParsed = PublicShortCatalogSchema.safeParse(publicBody);
    if (!parsed.success || !publicParsed.success) {
      throw new Error("Nexus Director returned an invalid Shorts catalog.");
    }
    setShorts(parsed.data.shorts);
    setPublishedShorts(publicParsed.data.shorts);
  }

  async function savePublishedOrder(slugs: string[]): Promise<void> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reorder-published", slugs }),
      });
      const parsed = z.object({ catalog: PublicShortCatalogSchema }).strict().safeParse(body);
      if (!parsed.success) throw new Error("The published Shorts order response is invalid.");
      setPublishedShorts(parsed.data.catalog.shorts);
      setNotice("Published Shorts order saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the published Shorts order.");
      throw saveError;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    const slug = project?.slug;
    if (!slug || !shorts.some((short) => short.slug === slug)) {
      setSavedVersions([]);
      setSelectedVersionId("");
      return () => { active = false; };
    }
    requestJson(`/api/ebook/shorts/${encodeURIComponent(slug)}/history`, { cache: "no-store" })
      .then((body) => {
        const parsed = ShortProjectVersionIndexSchema.safeParse(body);
        if (!parsed.success) throw new Error("The saved short history has an invalid format.");
        if (active) setSavedVersions(parsed.data.versions);
      })
      .catch((historyError: unknown) => {
        if (active) setError(historyError instanceof Error ? historyError.message : "Could not load short history.");
      });
    return () => { active = false; };
  }, [project?.slug, shorts]);

  function undoProjectEdit() {
    if (!project) return;
    let snapshot: ShortProject | undefined;
    const pending = pendingHistoryProjectRef.current;
    if (pending) {
      if (historyTimerRef.current !== null) window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
      pendingHistoryProjectRef.current = null;
      setHasPendingHistory(false);
      snapshot = pending;
    } else {
      snapshot = undoProjects[undoProjects.length - 1];
      if (!snapshot) return;
      setUndoProjects((current) => current.slice(0, -1));
    }
    if (!snapshot) return;
    setRedoProjects((current) => [...current, project].slice(-30));
    skipHistoryRef.current = true;
    lastHistoryProjectRef.current = snapshot;
    setProject(snapshot);
  }

  function redoProjectEdit() {
    if (!project || redoProjects.length === 0) return;
    const snapshot = redoProjects[redoProjects.length - 1];
    setRedoProjects((current) => current.slice(0, -1));
    setUndoProjects((current) => [...current, project].slice(-30));
    skipHistoryRef.current = true;
    lastHistoryProjectRef.current = snapshot;
    setProject(snapshot);
  }

  async function restoreSavedVersion() {
    if (!project || !selectedVersionId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson(
        `/api/ebook/shorts/${encodeURIComponent(project.slug)}/history?version=${encodeURIComponent(selectedVersionId)}`,
        { cache: "no-store" },
      );
      const parsed = z.object({ project: ShortProjectSchema }).strict().safeParse(body);
      if (!parsed.success) throw new Error("The saved version has an invalid format.");
      setProject({
        ...parsed.data.project,
        status: project.status,
        updatedAt: new Date().toISOString(),
      });
      setNotice("Saved version restored into the editor. Save or publish to make this version current.");
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : "Could not restore this saved version.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAgentInstructions() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instructions: agentInstructions, overlayPresets, appearancePresets }),
      });
      const parsed = ShortAgentSettingsSchema.safeParse(body);
      if (!parsed.success) throw new Error("The Shorts agent settings response is invalid.");
      setAgentInstructions(parsed.data.instructions);
      setOverlayPresets(parsed.data.overlayPresets);
      setAppearancePresets(parsed.data.appearancePresets);
      setNotice("Reusable Shorts agent instructions saved.");
    } catch (settingsError) {
      setError(settingsError instanceof Error ? settingsError.message : "Could not save Shorts agent instructions.");
    } finally {
      setBusy(false);
    }
  }

  async function saveImageAsset(fileName: string, imageUrl: string) {
    const body = await requestJson("/api/ebook/shorts/image-library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", fileName, imageUrl }),
    });
    const parsed = ShortImageLibrarySchema.safeParse(body);
    if (!parsed.success) throw new Error("The saved image library returned invalid data.");
    setImageAssets(parsed.data.images);
  }

  function applyAppearancePreset(preset: ShortAppearancePreset) {
    if (!project) return;
    const nonLogoOverlays = project.overlays.filter((overlay) => overlay.type !== "image");
    if (nonLogoOverlays.length + (preset.logo ? 1 : 0) > 20) {
      setError("Remove an overlay layer before applying this appearance preset. Shorts can have up to 20 layers.");
      return;
    }
    const currentLogo = project.overlays.find((overlay) => overlay.type === "image");
    const logoOverlay = preset.logo ? ShortOverlaySchema.parse({
      id: currentLogo?.id ?? crypto.randomUUID(),
      type: "image",
      startSeconds: project.startSeconds,
      endSeconds: project.endSeconds,
      left: preset.logo.left,
      top: preset.logo.top,
      width: preset.logo.width,
      height: preset.logo.height,
      opacity: preset.logo.opacity,
      fontSize: 32,
      textColor: "#ffffff",
      backgroundColor: "transparent",
      textStyle: "plain",
      borderColor: "#22d3ee",
      borderWidth: 0,
      borderRadius: 8,
      zIndex: preset.logo.zIndex,
      imageUrl: preset.logo.imageUrl,
      imageFit: preset.logo.imageFit,
    }) : null;
    updateProject({
      frameSlots: project.frameSlots.map((slot) => ({ ...slot, aspectRatio: preset.aspectRatio })),
      captionsEnabled: preset.captionsEnabled,
      captionPosition: preset.captionPosition,
      captionSize: preset.captionSize,
      captionFontSize: preset.captionFontSize,
      captionFontFamily: preset.captionFontFamily,
      captionStyle: preset.captionStyle,
      captionTextColor: preset.captionTextColor,
      captionBackgroundColor: preset.captionBackgroundColor,
      captionBackgroundOpacity: preset.captionBackgroundOpacity,
      overlays: [...nonLogoOverlays, ...(logoOverlay ? [logoOverlay] : [])],
    });
    setNotice(`${preset.name} applied: frame, subtitles${preset.logo ? ", and logo" : ""} updated.`);
    setError("");
  }

  async function saveAppearancePreset() {
    if (!project || !appearancePresetName.trim()) {
      setError("Enter a name for this appearance preset.");
      return;
    }
    if (appearancePresets.length >= 20) {
      setError("The appearance preset library is full. Remove a preset before saving another.");
      return;
    }
    const logoOverlay = appearanceLogoOverlayId === "none"
      ? undefined
      : project.overlays.find((overlay) =>
        overlay.id === appearanceLogoOverlayId && overlay.type === "image" && overlay.imageUrl,
      ) ?? project.overlays.find((overlay) => overlay.type === "image" && overlay.imageUrl);
    const logoAsset = logoOverlay?.imageUrl
      ? imageAssets.find((asset) => asset.imageUrl === logoOverlay.imageUrl)
      : undefined;
    const parsedPreset = ShortAppearancePresetSchema.safeParse({
      id: crypto.randomUUID(),
      name: appearancePresetName.trim(),
      aspectRatio: project.frameSlots[0]?.aspectRatio ?? "9:16",
      captionsEnabled: project.captionsEnabled,
      captionPosition: project.captionPosition,
      captionSize: project.captionSize,
      ...(project.captionFontSize === undefined ? {} : { captionFontSize: project.captionFontSize }),
      captionFontFamily: project.captionFontFamily,
      captionStyle: project.captionStyle,
      captionTextColor: project.captionTextColor,
      captionBackgroundColor: project.captionBackgroundColor,
      captionBackgroundOpacity: project.captionBackgroundOpacity,
      logo: logoOverlay?.imageUrl ? {
        name: logoAsset?.fileName ?? "Logo",
        imageUrl: logoOverlay.imageUrl,
        left: logoOverlay.left,
        top: logoOverlay.top,
        width: logoOverlay.width,
        height: logoOverlay.height,
        opacity: logoOverlay.opacity,
        imageFit: logoOverlay.imageFit ?? "contain",
        zIndex: logoOverlay.zIndex,
      } : null,
    });
    if (!parsedPreset.success) {
      setError("This short's appearance settings could not be saved as a preset.");
      return;
    }
    const updatedPresets = [...appearancePresets, parsedPreset.data];
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instructions: agentInstructions,
          overlayPresets,
          appearancePresets: updatedPresets,
        }),
      });
      const settings = ShortAgentSettingsSchema.safeParse(body);
      if (!settings.success) throw new Error("The appearance preset library returned invalid settings.");
      setAppearancePresets(settings.data.appearancePresets);
      setAppearancePresetName("");
      setNotice(`Saved “${parsedPreset.data.name}” for reuse on other shorts.`);
    } catch (presetError) {
      setError(presetError instanceof Error ? presetError.message : "Could not save this appearance preset.");
    } finally {
      setBusy(false);
    }
  }

  async function removeAppearancePreset(presetId: string) {
    const remaining = appearancePresets.filter((preset) => preset.id !== presetId);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instructions: agentInstructions, overlayPresets, appearancePresets: remaining }),
      });
      const parsed = ShortAgentSettingsSchema.safeParse(body);
      if (!parsed.success) throw new Error("The appearance preset library returned invalid settings.");
      setAppearancePresets(parsed.data.appearancePresets);
      setNotice("Appearance preset removed from the library. Existing shorts are unchanged.");
    } catch (presetError) {
      setError(presetError instanceof Error ? presetError.message : "Could not remove this appearance preset.");
    } finally {
      setBusy(false);
    }
  }

  function applyOverlayPreset(preset: ShortOverlayPreset) {
    if (!project) return;
    if (project.overlays.length + preset.layers.length > 20) {
      setError("Remove an overlay layer before applying this preset. Shorts can have up to 20 layers.");
      return;
    }
    const layers = preset.layers.map((layer) =>
      presetLayerToOverlay(layer, project.startSeconds, project.endSeconds),
    );
    updateProject({ overlays: [...project.overlays, ...layers] });
    setNotice(`${preset.name} applied. Customize its text, color, size, position, and timing below.`);
    setError("");
  }

  async function generateOverlayPreset() {
    if (!project || !overlayBrief.trim()) {
      setError("Describe the overlay style you want the agent to create.");
      return;
    }
    if (overlayPresets.length >= 20) {
      setError("The reusable preset library is full. Remove a preset before generating another.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/overlays/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brief: overlayBrief,
          shortTitle: project.title,
          instructions: agentInstructions,
        }),
      });
      const generated = ShortOverlayPresetResponseSchema.safeParse(body);
      if (!generated.success) throw new Error("The overlay agent returned an invalid preset.");
      if (project.overlays.length + generated.data.layers.length > 20) {
        throw new Error("Remove an overlay layer before applying the generated preset. Shorts can have up to 20 layers.");
      }
      const preset: ShortOverlayPreset = { ...generated.data, id: crypto.randomUUID() };
      const updatedSettings = ShortAgentSettingsSchema.safeParse(await requestJson("/api/ebook/shorts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instructions: agentInstructions,
          overlayPresets: [...overlayPresets, preset],
          appearancePresets,
        }),
      }));
      if (!updatedSettings.success) throw new Error("The generated preset could not be saved in the preset library.");
      setOverlayPresets(updatedSettings.data.overlayPresets);
      setProject({
        ...project,
        overlays: [
          ...project.overlays,
          ...preset.layers.map((layer) =>
            presetLayerToOverlay(layer, project.startSeconds, project.endSeconds),
          ),
        ],
      });
      setNotice(`${preset.name} generated, saved for reuse, and applied to this short.`);
    } catch (presetError) {
      setError(presetError instanceof Error ? presetError.message : "Could not generate an overlay preset.");
    } finally {
      setBusy(false);
    }
  }

  async function removeOverlayPreset(presetId: string) {
    const remaining = overlayPresets.filter((preset) => preset.id !== presetId);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instructions: agentInstructions, overlayPresets: remaining, appearancePresets }),
      });
      const parsed = ShortAgentSettingsSchema.safeParse(body);
      if (!parsed.success) throw new Error("The preset library returned invalid settings.");
      setOverlayPresets(parsed.data.overlayPresets);
      setNotice("Overlay preset removed from the reusable library. Applied project layers are unchanged.");
    } catch (presetError) {
      setError(presetError instanceof Error ? presetError.message : "Could not remove this overlay preset.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSermonBoundaries(
    video: Video,
    startSeconds: number | null,
    endSeconds: number | null,
  ) {
    const first = video.segments[0]?.startSeconds;
    const last = video.segments[video.segments.length - 1]?.endSeconds;
    if (
      (startSeconds !== null && (first === undefined || startSeconds < first || startSeconds > (last ?? first)))
      || (endSeconds !== null && (first === undefined || endSeconds < first || endSeconds > (last ?? first)))
      || (startSeconds !== null && endSeconds !== null && endSeconds <= startSeconds)
    ) {
      setError("Sermon boundaries must be within the transcript and the end must follow the start.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save-details",
          videoId: video.videoId,
          playlists: video.playlists,
          sermonStartSeconds: startSeconds,
          sermonEndSeconds: endSeconds,
        }),
      });
      const parsed = z.object({ catalog: DirectorVideoCatalogSchema }).safeParse(body);
      if (!parsed.success) throw new Error("The sermon boundary save response is invalid.");
      setVideos(parsed.data.catalog.videos);
      setSermonBoundaryDrafts((current) => ({
        ...current,
        [video.videoId]: {
          start: startSeconds?.toString() ?? "",
          end: endSeconds?.toString() ?? "",
        },
      }));
      setNotice("Sermon start and end times saved with the source video.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save sermon boundaries.");
    } finally {
      setBusy(false);
    }
  }

  function addTextOverlay() {
    if (!project || project.overlays.length >= 20) {
      setError("A short can have up to 20 overlay layers.");
      return;
    }
    const overlay: ShortOverlay = {
      id: crypto.randomUUID(),
      type: "text",
      startSeconds: project.startSeconds,
      endSeconds: project.endSeconds,
      left: 10,
      top: 10,
      width: 80,
      height: 20,
      opacity: 1,
      fontSize: 32,
      textColor: "#ffffff",
      backgroundColor: "transparent",
      textStyle: "plain",
      borderColor: "#22d3ee",
      borderWidth: 0,
      borderRadius: 8,
      zIndex: 60,
      text: "Your text",
    };
    updateProject({ overlays: [...project.overlays, overlay] });
    setError("");
  }

  async function uploadOverlay(file: File | undefined, type: "image" | "frame") {
    if (!file || !project) return;
    if (project.overlays.length >= 20) {
      setError("A short can have up to 20 overlay layers.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError("Choose a PNG, JPEG, or WebP image up to 10 MB.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/source", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentType: file.type, size: file.size }),
      });
      const upload = UploadResponseSchema.safeParse(body);
      if (!upload.success || upload.data.contentType !== file.type) {
        throw new Error("The overlay upload service returned invalid image details.");
      }
      const response = await fetch(upload.data.presignedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!response.ok) throw new Error(`Image upload failed (HTTP ${response.status}).`);
      const isFrame = type === "frame";
      const overlay: ShortOverlay = {
        id: crypto.randomUUID(),
        type,
        startSeconds: project.startSeconds,
        endSeconds: project.endSeconds,
        left: isFrame ? 0 : 35,
        top: isFrame ? 0 : 35,
        width: isFrame ? 100 : 30,
        height: isFrame ? 100 : 30,
        opacity: 1,
        fontSize: 32,
        textColor: "#ffffff",
        backgroundColor: "transparent",
        textStyle: "plain",
        borderColor: "#22d3ee",
        borderWidth: 0,
        borderRadius: 8,
        zIndex: 60,
        imageUrl: upload.data.sourceUrl,
      };
      setProject((current) => current
        ? { ...current, overlays: [...current.overlays, overlay] }
        : current);
      let libraryError = "";
      try {
        await saveImageAsset(file.name, upload.data.sourceUrl);
      } catch (saveError) {
        libraryError = saveError instanceof Error ? saveError.message : "The image could not be saved for reuse.";
      }
      setNotice(isFrame
        ? "Transparent frame overlay uploaded and added to the short."
        : "Image overlay uploaded and added to the short.");
      if (libraryError) setError(`The image is in this short, but could not be saved to the reusable library: ${libraryError}`);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload this overlay image.");
    } finally {
      setBusy(false);
    }
  }

  function addSavedImageToProject(image: ShortImageAsset) {
    if (!project) return;
    if (project.overlays.length >= 20) {
      setError("A short can have up to 20 overlay layers.");
      return;
    }
    const overlay: ShortOverlay = {
      id: crypto.randomUUID(),
      type: "image",
      startSeconds: project.startSeconds,
      endSeconds: project.endSeconds,
      left: 35,
      top: 35,
      width: 30,
      height: 30,
      opacity: 1,
      fontSize: 32,
      textColor: "#ffffff",
      backgroundColor: "transparent",
      textStyle: "plain",
      borderColor: "#22d3ee",
      borderWidth: 0,
      borderRadius: 8,
      zIndex: 60,
      imageUrl: image.imageUrl,
      imageFit: "contain",
    };
    updateProject({ overlays: [...project.overlays, overlay] });
    setNotice(`${image.fileName} added. Drag and resize it in the preview.`);
    setError("");
  }

  async function removeSavedImage(imageId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/image-library", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove", id: imageId }),
      });
      const parsed = ShortImageLibrarySchema.safeParse(body);
      if (!parsed.success) throw new Error("The saved image library returned invalid data.");
      setImageAssets(parsed.data.images);
      setNotice("Image removed from the reusable library. Existing shorts still use their saved copy.");
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not remove this saved image.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadThumbnail(file: File | undefined) {
    if (!file || !project) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError("Choose a PNG, JPEG, or WebP thumbnail up to 10 MB.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/source", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentType: file.type, size: file.size }),
      });
      const upload = UploadResponseSchema.safeParse(body);
      if (!upload.success || upload.data.contentType !== file.type) {
        throw new Error("The thumbnail upload service returned invalid image details.");
      }
      const response = await fetch(upload.data.presignedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!response.ok) throw new Error(`Thumbnail upload failed (HTTP ${response.status}).`);
      updateProject({ thumbnailUrl: upload.data.sourceUrl });
      setNotice("Thumbnail uploaded. It will appear on the public short card and supported link previews.");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload this thumbnail.");
    } finally {
      setBusy(false);
    }
  }

  async function addBrollClip(file: File | undefined) {
    if (!file || !project) return;
    if (project.brollClips.length >= 10) {
      setError("A short can have up to 10 B-roll clips.");
      return;
    }
    if (!["video/mp4", "video/webm"].includes(file.type) || file.size > 500 * 1024 * 1024) {
      setError("Choose an MP4 or WebM B-roll clip up to 500 MB.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const sourceDurationSeconds = await readMediaDuration(file, "video");
      const clipDuration = Math.min(sourceDurationSeconds, project.endSeconds - project.startSeconds);
      if (clipDuration < 0.1) throw new Error("This short does not have enough room for a B-roll clip.");
      const videoUrl = await uploadShortAsset(file);
      const clip: ShortBrollClip = {
        id: crypto.randomUUID(),
        fileName: file.name,
        videoUrl,
        sourceDurationSeconds,
        startSeconds: project.startSeconds,
        endSeconds: project.startSeconds + clipDuration,
        fit: "cover",
        provider: "upload",
      };
      setProject((current) => current && current.slug === project.slug
        ? { ...current, brollClips: [...current.brollClips, clip] }
        : current);
      setNotice("B-roll uploaded and added at the start of this short. Adjust its timeline range below.");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not add this B-roll clip.");
    } finally {
      setBusy(false);
    }
  }

  async function addMusicTrack(file: File | undefined) {
    if (!file || !project) return;
    if (project.musicTracks.length >= 5) {
      setError("A short can have up to 5 instrumental tracks.");
      return;
    }
    let contentType: ReturnType<typeof getAudioContentType>;
    try {
      contentType = getAudioContentType(file);
    } catch (audioError) {
      setError(audioError instanceof Error ? audioError.message : "Choose an MP3, M4A, AAC, or WAV instrumental file.");
      return;
    }
    if (file.size === 0 || file.size > 100 * 1024 * 1024) {
      setError("Choose an MP3, M4A, AAC, or WAV instrumental file up to 100 MB.");
      return;
    }
    const audioFile = file.type === contentType
      ? file
      : new File([file], file.name, { type: contentType, lastModified: file.lastModified });
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const sourceDurationSeconds = await readMediaDuration(audioFile, "audio");
      const trackDuration = Math.min(sourceDurationSeconds, project.endSeconds - project.startSeconds);
      if (trackDuration < 0.1) throw new Error("This short does not have enough room for an instrumental track.");
      const audioUrl = await uploadShortAsset(audioFile);
      const track: ShortMusicTrack = {
        id: crypto.randomUUID(),
        fileName: file.name,
        audioUrl,
        sourceDurationSeconds,
        startSeconds: project.startSeconds,
        endSeconds: project.startSeconds + trackDuration,
        volume: 0.12,
        fadeInSeconds: Math.min(1, trackDuration / 2),
        fadeOutSeconds: Math.min(2, trackDuration / 2),
        duckUnderSpeech: true,
        duckVolume: 0.15,
        provider: "upload",
        commercialLicenseConfirmed: false,
      };
      setProject((current) => current && current.slug === project.slug
        ? { ...current, musicTracks: [...current.musicTracks, track] }
        : current);
      setNotice("Instrumental uploaded and added with a low starting volume and fades.");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not add this instrumental track.");
    } finally {
      setBusy(false);
    }
  }

  async function findWebMedia(kind: "broll" | "music", manualQuery?: string) {
    if (!project) {
      setError("Open a short draft before searching for web media.");
      return;
    }
    if (!manualQuery && project.captions.length === 0) {
      setError("AI media search needs timestamped transcript captions for this short.");
      return;
    }
    setMediaSearchKind(kind);
    setMediaSuggestionsProjectSlug(project.slug);
    setWebBrollSuggestions([]);
    setWebMusicSuggestions([]);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/media-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          ...(manualQuery ? { manualQuery } : {}),
          title: project.title,
          startSeconds: project.startSeconds,
          endSeconds: project.endSeconds,
          frameSlots: project.frameSlots.map(({ startSeconds, endSeconds, aspectRatio }) => ({
            startSeconds,
            endSeconds,
            aspectRatio,
          })),
          captions: project.captions,
          instructions: agentInstructions,
        }),
      });
      if (kind === "broll") {
        const parsed = ShortBrollSuggestionsResponseSchema.safeParse(body);
        if (!parsed.success || parsed.data.suggestions.length === 0) {
          throw new Error("AI returned invalid web B-roll suggestions.");
        }
        setWebBrollSuggestions(parsed.data.suggestions);
        setNotice(manualQuery
          ? "Manual Pexels search results are ready. Preview a clip, then add it to the editable timeline."
          : "AI matched Pexels footage to transcript moments. Preview a clip, then add it to the editable timeline.");
      } else {
        const parsed = ShortMusicSuggestionsResponseSchema.safeParse(body);
        if (!parsed.success || parsed.data.suggestions.length === 0) {
          throw new Error("AI returned invalid web music suggestions.");
        }
        setWebMusicSuggestions(parsed.data.suggestions);
        setNotice("AI matched instrumental tracks to this message. Preview a track, then add it to the editable timeline.");
      }
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : "Could not find web media for this short.");
    } finally {
      setMediaSearchKind(null);
    }
  }

  function addWebBroll(suggestion: ShortBrollSuggestion) {
    if (!project) return;
    if (project.brollClips.length >= 10) {
      setError("A short can have up to 10 B-roll clips.");
      return;
    }
    const startSeconds = Math.max(project.startSeconds, suggestion.startSeconds);
    const endSeconds = Math.min(
      project.endSeconds,
      suggestion.endSeconds,
      startSeconds + suggestion.durationSeconds,
    );
    if (endSeconds - startSeconds < 2) {
      setError("This B-roll suggestion no longer fits the short. Search again after changing the clip range.");
      return;
    }
    const clip: ShortBrollClip = {
      id: crypto.randomUUID(),
      fileName: suggestion.title,
      videoUrl: suggestion.videoUrl,
      sourceDurationSeconds: suggestion.durationSeconds,
      startSeconds,
      endSeconds,
      fit: "cover",
      provider: "pexels",
      providerPageUrl: suggestion.providerPageUrl,
      creatorName: suggestion.creatorName,
      creatorUrl: suggestion.creatorUrl,
      licenseName: suggestion.licenseName,
      licenseUrl: suggestion.licenseUrl,
    };
    updateProject({ brollClips: [...project.brollClips, clip] });
    setNotice("Pexels B-roll added at the AI-suggested timestamp. Preview and adjust its timeline range before publishing.");
    setError("");
  }

  function addWebMusic(suggestion: ShortMusicSuggestion) {
    if (!project) return;
    if (project.musicTracks.length >= 5) {
      setError("A short can have up to 5 instrumental tracks.");
      return;
    }
    const trackDuration = Math.min(suggestion.durationSeconds, project.endSeconds - project.startSeconds);
    if (trackDuration < 0.1) {
      setError("This instrumental track is too short for the current video range.");
      return;
    }
    const track: ShortMusicTrack = {
      id: crypto.randomUUID(),
      fileName: suggestion.title,
      audioUrl: suggestion.audioUrl,
      sourceDurationSeconds: suggestion.durationSeconds,
      startSeconds: project.startSeconds,
      endSeconds: project.startSeconds + trackDuration,
      volume: 0.12,
      fadeInSeconds: Math.min(1, trackDuration / 2),
      fadeOutSeconds: Math.min(2, trackDuration / 2),
      duckUnderSpeech: true,
      duckVolume: 0.15,
      provider: "jamendo",
      providerPageUrl: suggestion.providerPageUrl,
      creatorName: suggestion.artistName,
      creatorUrl: suggestion.creatorUrl,
      licenseName: suggestion.licenseName,
      licenseUrl: suggestion.licenseUrl,
      commercialLicenseConfirmed: false,
    };
    updateProject({ musicTracks: [...project.musicTracks, track] });
    setNotice("Jamendo instrumental added. Press Play to start the preview with music. Obtain and confirm its commercial license before publishing.");
    setError("");
  }

  async function saveMusicFavorite(track: ShortMusicTrack) {
    const favorite = ShortMusicFavoriteSchema.parse({
      id: crypto.randomUUID(),
      fileName: track.fileName,
      audioUrl: track.audioUrl,
      sourceDurationSeconds: track.sourceDurationSeconds,
      volume: track.volume,
      provider: track.provider,
      ...(track.providerPageUrl ? { providerPageUrl: track.providerPageUrl } : {}),
      ...(track.creatorName ? { creatorName: track.creatorName } : {}),
      ...(track.creatorUrl ? { creatorUrl: track.creatorUrl } : {}),
      ...(track.licenseName ? { licenseName: track.licenseName } : {}),
      ...(track.licenseUrl ? { licenseUrl: track.licenseUrl } : {}),
    });
    if (musicFavorites.some((item) => item.audioUrl === favorite.audioUrl)) {
      setNotice("This sound is already in your reusable music library.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body = await requestJson("/api/ebook/shorts/music-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", favorite }),
      });
      const parsed = ShortMusicLibrarySchema.safeParse(body);
      if (!parsed.success) throw new Error("The Shorts music library returned an invalid response.");
      setMusicFavorites(parsed.data.favorites);
      setNotice(`Saved “${favorite.fileName}” to your reusable music library.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this sound.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMusicFavorite(id: string) {
    setBusy(true);
    setError("");
    try {
      const body = await requestJson("/api/ebook/shorts/music-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove", id }),
      });
      const parsed = ShortMusicLibrarySchema.safeParse(body);
      if (!parsed.success) throw new Error("The Shorts music library returned an invalid response.");
      setMusicFavorites(parsed.data.favorites);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not remove this saved sound.");
    } finally {
      setBusy(false);
    }
  }

  function addSavedMusicFavorite(favorite: ShortMusicFavorite) {
    if (!project) return;
    if (project.musicTracks.length >= 5) {
      setError("A short can have up to 5 instrumental tracks.");
      return;
    }
    const duration = Math.min(favorite.sourceDurationSeconds, project.endSeconds - project.startSeconds);
    if (duration < 0.1) {
      setError("This saved sound is too short for the current video range.");
      return;
    }
    const track = ShortMusicTrackSchema.parse({
      ...favorite,
      id: crypto.randomUUID(),
      startSeconds: project.startSeconds,
      endSeconds: project.startSeconds + duration,
      fadeInSeconds: Math.min(1, duration / 2),
      fadeOutSeconds: Math.min(2, duration / 2),
      duckUnderSpeech: true,
      duckVolume: 0.15,
      commercialLicenseConfirmed: false,
    });
    updateProject({ musicTracks: [...project.musicTracks, track] });
    setNotice("Saved sound added at a low level with speech ducking. Adjust its timeline and volume as needed.");
  }

  function changeBrollRange(id: string, field: "startSeconds" | "endSeconds", value: string) {
    if (!project || value.trim() === "") return;
    const clip = project.brollClips.find((item) => item.id === id);
    const next = Number(value);
    if (!clip || !Number.isFinite(next)) return;
    const startSeconds = field === "startSeconds"
      ? Math.max(project.startSeconds, Math.min(next, clip.endSeconds - 0.1))
      : clip.startSeconds;
    const endSeconds = field === "endSeconds"
      ? Math.max(clip.startSeconds + 0.1, Math.min(next, project.endSeconds, startSeconds + clip.sourceDurationSeconds))
      : Math.min(clip.endSeconds, startSeconds + clip.sourceDurationSeconds);
    updateProject({
      brollClips: project.brollClips.map((item) =>
        item.id === id ? { ...item, startSeconds, endSeconds } : item,
      ),
    });
  }

  function changeMusicRange(id: string, field: "startSeconds" | "endSeconds", value: string) {
    if (!project || value.trim() === "") return;
    const track = project.musicTracks.find((item) => item.id === id);
    const next = Number(value);
    if (!track || !Number.isFinite(next)) return;
    const startSeconds = field === "startSeconds"
      ? Math.max(project.startSeconds, Math.min(next, track.endSeconds - 0.1))
      : track.startSeconds;
    const endSeconds = field === "endSeconds"
      ? Math.max(track.startSeconds + 0.1, Math.min(next, project.endSeconds, startSeconds + track.sourceDurationSeconds))
      : Math.min(track.endSeconds, startSeconds + track.sourceDurationSeconds);
    const fadeLimit = (endSeconds - startSeconds) / 2;
    updateProject({
      musicTracks: project.musicTracks.map((item) =>
        item.id === id
          ? {
            ...item,
            startSeconds,
            endSeconds,
            fadeInSeconds: Math.min(item.fadeInSeconds, fadeLimit),
            fadeOutSeconds: Math.min(item.fadeOutSeconds, fadeLimit),
          }
          : item,
      ),
    });
  }

  function updateMusicTrack(id: string, patch: Partial<ShortMusicTrack>) {
    if (!project) return;
    updateProject({
      musicTracks: project.musicTracks.map((track) =>
        track.id === id ? { ...track, ...patch } : track,
      ),
    });
  }

  function updateOverlay(id: string, patch: Partial<ShortOverlay>) {
    if (!project) return;
    updateProject({
      overlays: project.overlays.map((overlay) =>
        overlay.id === id ? { ...overlay, ...patch } : overlay,
      ),
    });
  }

  async function alignTranscriptToSource() {
    if (!project || project.source.type !== "upload") return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let file = localFileRef.current;
      if (!file) {
        const blob = await getShortSource(project.slug);
        if (blob) file = new File([blob], project.source.fileName, { type: blob.type });
      }
      if (!file) throw new Error("Re-select the authorized source video before aligning transcript timing.");
      if (file.size > 100 * 1024 * 1024) {
        throw new Error("Precise alignment supports source videos up to 100 MB. Larger files can keep using estimated timing.");
      }
      const form = new FormData();
      form.append("file", file);
      form.append("metadata", JSON.stringify({
        captions: project.captions,
        startSeconds: project.startSeconds,
        endSeconds: project.endSeconds,
      }));
      const response = await fetch("/api/ebook/shorts/align", { method: "POST", body: form });
      const body: unknown = await response.json();
      if (!response.ok) {
        const parsedError = ErrorSchema.safeParse(body);
        throw new Error(parsedError.success ? parsedError.data.error : `Alignment failed (HTTP ${response.status}).`);
      }
      const aligned = AlignmentResponseSchema.safeParse(body);
      if (!aligned.success) throw new Error("The transcript alignment service returned invalid timings.");
      updateProject({ wordTimings: aligned.data.wordTimings });
      setNotice(
        `Aligned ${aligned.data.matchedWords} of ${aligned.data.totalWords} transcript words to the source audio. Unmatched words keep estimated timing; existing hand-tuned cuts were left unchanged.`,
      );
    } catch (alignmentError) {
      setError(alignmentError instanceof Error ? alignmentError.message : "Could not align transcript timing.");
    } finally {
      setBusy(false);
    }
  }

  async function findCleanupSuggestions() {
    if (!project || project.captions.length === 0) return;
    setBusy(true);
    setError("");
    setNotice("");
    setCleanupSuggestions([]);
    try {
      const body = await requestJson("/api/ebook/shorts/cleanup-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments: project.captions }),
      });
      const parsed = CleanupSuggestionsResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error("The cleanup agent returned invalid suggestions.");
      const availableSuggestions = parsed.data.suggestions.filter((suggestion) =>
        !project.transcriptCuts.some((cut) =>
          cut.segmentIndex === suggestion.segmentIndex && cut.wordIndex === suggestion.wordIndex,
        ),
      );
      setCleanupSuggestions(availableSuggestions);
      setNotice(
        `Found ${availableSuggestions.length} possible filler word${availableSuggestions.length === 1 ? "" : "s"} and ${pauseSuggestions.length} long transcript gap${pauseSuggestions.length === 1 ? "" : "s"}. Review each before applying.`,
      );
    } catch (suggestionError) {
      setError(suggestionError instanceof Error ? suggestionError.message : "Could not suggest transcript cleanup.");
    } finally {
      setBusy(false);
    }
  }

  function applyCleanupSuggestion(suggestion: CleanupSuggestion) {
    const caption = project?.captions[suggestion.segmentIndex];
    const word = caption && getTranscriptWords(caption.text)[suggestion.wordIndex];
    if (!word || word.text !== suggestion.wordText) {
      setError("This cleanup suggestion no longer matches the transcript. Request fresh suggestions.");
      return;
    }
    if (project?.source.type === "youtube" && caption) {
      updateProject({
        captions: project.captions.map((item, index) =>
          index === suggestion.segmentIndex
            ? {
              ...item,
              text: getTranscriptWords(item.text)
                .filter((entry) => entry.index !== suggestion.wordIndex)
                .map((entry) => entry.text)
                .join(" "),
            }
            : item,
        ),
      });
      setCleanupSuggestions((current) => current.filter((entry) =>
        entry.segmentIndex !== suggestion.segmentIndex || entry.wordIndex !== suggestion.wordIndex,
      ));
      setNotice("Caption word removed. YouTube playback remains unchanged; upload the authorized source to cut video moments.");
      return;
    }
    toggleTranscriptWord(suggestion.segmentIndex, suggestion.wordIndex);
    setCleanupSuggestions((current) => current.filter((entry) =>
      entry.segmentIndex !== suggestion.segmentIndex || entry.wordIndex !== suggestion.wordIndex,
    ));
  }

  function applyPauseSuggestion(suggestion: PauseSuggestion) {
    if (!project || project.pauseCuts.length >= 500) {
      setError("This short has reached the 500 pause-trim limit.");
      return;
    }
    updateProject({
      pauseCuts: [...project.pauseCuts, {
        id: crypto.randomUUID(),
        startSeconds: suggestion.startSeconds,
        endSeconds: suggestion.endSeconds,
        reason: "Long transcript gap",
      }],
    });
    setNotice("Long transcript gap added as a reviewable video cut.");
    setError("");
  }

  function removePauseCut(id: string) {
    if (!project) return;
    updateProject({ pauseCuts: project.pauseCuts.filter((cut) => cut.id !== id) });
  }

  function toggleTranscriptWord(segmentIndex: number, wordIndex: number) {
    if (!project) return;
    if (project.source.type === "youtube") {
      setError("YouTube link projects support caption text edits only. Upload the authorized source to cut video moments.");
      return;
    }
    const existingCut = project.transcriptCuts.find((cut) =>
      cut.segmentIndex === segmentIndex && cut.wordIndex === wordIndex,
    );
    if (existingCut) {
      updateProject({
        transcriptCuts: project.transcriptCuts.filter((cut) => cut.id !== existingCut.id),
      });
      setNotice(`Restored “${existingCut.wordText}” to the short.`);
      setError("");
      return;
    }

    if (project.transcriptCuts.length >= 5000) {
      setError("This short has reached the 5,000 word-cut limit.");
      return;
    }
    const caption = project.captions[segmentIndex];
    const word = caption ? getTranscriptWords(caption.text)[wordIndex] : undefined;
    const wordTiming = project.wordTimings.find((timing) =>
      timing.segmentIndex === segmentIndex && timing.wordIndex === wordIndex,
    );
    const range = caption
      ? getTranscriptWordTimeRange(caption, wordIndex, project.startSeconds, project.endSeconds, wordTiming)
      : null;
    if (!caption || !word || !range) {
      setError("Could not determine a usable time range for that transcript word.");
      return;
    }
    const cut: ShortTranscriptCut = {
      id: crypto.randomUUID(),
      segmentIndex,
      wordIndex,
      wordText: word.text,
      ...range,
    };
    updateProject({ transcriptCuts: [...project.transcriptCuts, cut] });
    setNotice(wordTiming
      ? `Removed “${word.text}” from the video. Tap the struck-through word to restore it.`
      : `Removed “${word.text}” using estimated timing. Tap the struck-through word to restore it.`);
    setError("");
  }

  function updateCaptionText(segmentIndex: number, text: string) {
    if (!project) return;
    const caption = project.captions[segmentIndex];
    if (!caption) return;
    if (project.source.type === "youtube") {
      if (caption.text === text) return;
      updateProject({
        captions: project.captions.map((item, index) =>
          index === segmentIndex ? { ...item, text } : item,
        ),
        transcriptCuts: project.transcriptCuts.filter((cut) => cut.segmentIndex !== segmentIndex),
        wordTimings: project.wordTimings.filter((timing) => timing.segmentIndex !== segmentIndex),
      });
      setNotice("Caption text updated. YouTube playback is unchanged; upload the authorized source to cut video moments.");
      setError("");
      return;
    }
    const currentText = getEditedTranscriptText(caption.text, segmentIndex, removedTranscriptWords);
    if (currentText === text) return;

    const deletedVisibleWordIndexes = getDeletedTranscriptWordIndexes(currentText, text);
    if (deletedVisibleWordIndexes && deletedVisibleWordIndexes.length > 0) {
      if (project.transcriptCuts.length + deletedVisibleWordIndexes.length > 5000) {
        setError("This short has reached the 5,000 word-cut limit.");
        return;
      }
      const visibleSourceWords = getTranscriptWords(caption.text).filter(
        (word) => !removedTranscriptWords.get(segmentIndex)?.has(word.index),
      );
      const newCuts = deletedVisibleWordIndexes.flatMap((visibleIndex) => {
        const word = visibleSourceWords[visibleIndex];
        const wordTiming = word
          ? project.wordTimings.find((timing) =>
            timing.segmentIndex === segmentIndex && timing.wordIndex === word.index,
          )
          : undefined;
        const range = word
          ? getTranscriptWordTimeRange(caption, word.index, project.startSeconds, project.endSeconds, wordTiming)
          : null;
        return word && range ? [{
          id: crypto.randomUUID(),
          segmentIndex,
          wordIndex: word.index,
          wordText: word.text,
          ...range,
        }] : [];
      });
      if (newCuts.length !== deletedVisibleWordIndexes.length) {
        setError("Could not determine safe cut timing for every deleted word.");
        return;
      }
      updateProject({ transcriptCuts: [...project.transcriptCuts, ...newCuts] });
      setNotice(
        `Deleted ${newCuts.length} transcript word${newCuts.length === 1 ? "" : "s"} and added matching video cuts. Fine-tune the cut times below if needed.`,
      );
      setError("");
      return;
    }

    updateProject({
      captions: project.captions.map((caption, index) =>
        index === segmentIndex ? { ...caption, text } : caption,
      ),
      transcriptCuts: project.transcriptCuts.filter((cut) => cut.segmentIndex !== segmentIndex),
      wordTimings: project.wordTimings.filter((timing) => timing.segmentIndex !== segmentIndex),
    });
    setNotice("Caption text updated. Existing word cuts in this line were cleared because the transcript alignment changed.");
    setError("");
  }

  function commitCaptionDraft(segmentIndex: number) {
    const draft = captionDrafts[segmentIndex];
    if (draft === undefined) return;
    setCaptionDrafts((current) => {
      const next = { ...current };
      delete next[segmentIndex];
      return next;
    });
    updateCaptionText(segmentIndex, draft);
  }

  function setImageOverlayPlacement(id: string, edge: "intro" | "outro") {
    if (!project) return;
    const overlay = project.overlays.find((item) => item.id === id);
    if (!overlay?.imageUrl) return;
    const duration = Math.min(3, project.endSeconds - project.startSeconds);
    const startSeconds = edge === "intro" ? project.startSeconds : project.endSeconds - duration;
    const endSeconds = edge === "intro" ? project.startSeconds + duration : project.endSeconds;
    updateOverlay(id, {
      startSeconds,
      endSeconds,
      left: 0,
      top: 0,
      width: 100,
      height: 100,
      imageFit: "cover",
      zIndex: 100,
    });
    setNotice(`Image set as a full-frame ${edge} for ${duration.toFixed(1)} seconds. Drag the timeline handles to adjust its duration.`);
    setError("");
  }

  function startOverlayTimelineDrag(event: PointerEvent<HTMLDivElement>, id: string) {
    if (!project) return;
    const target = event.target instanceof HTMLElement
      ? event.target.closest<HTMLElement>("[data-overlay-range-action]")
      : null;
    const action = target?.dataset.overlayRangeAction;
    const overlay = project.overlays.find((item) => item.id === id);
    const bounds = event.currentTarget.getBoundingClientRect();
    if (
      !overlay
      || (action !== "start" && action !== "move" && action !== "end")
      || bounds.width <= 0
    ) return;
    event.preventDefault();
    overlayTimelineDragRef.current = {
      id,
      action,
      clientX: event.clientX,
      trackWidth: bounds.width,
      startSeconds: overlay.startSeconds,
      endSeconds: overlay.endSeconds,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveOverlayTimeline(event: PointerEvent<HTMLDivElement>) {
    const drag = overlayTimelineDragRef.current;
    if (!drag || !project) return;
    const projectDuration = project.endSeconds - project.startSeconds;
    const delta = (event.clientX - drag.clientX) / drag.trackWidth * projectDuration;
    const originalDuration = drag.endSeconds - drag.startSeconds;
    let startSeconds = drag.startSeconds;
    let endSeconds = drag.endSeconds;
    if (drag.action === "move") {
      startSeconds = Math.max(
        project.startSeconds,
        Math.min(project.endSeconds - originalDuration, drag.startSeconds + delta),
      );
      endSeconds = startSeconds + originalDuration;
    } else if (drag.action === "start") {
      startSeconds = Math.max(
        project.startSeconds,
        Math.min(drag.endSeconds - 0.1, drag.startSeconds + delta),
      );
    } else {
      endSeconds = Math.min(
        project.endSeconds,
        Math.max(drag.startSeconds + 0.1, drag.endSeconds + delta),
      );
    }
    updateOverlay(drag.id, { startSeconds, endSeconds });
  }

  function changeOverlayNumber(id: string, field: "startSeconds" | "endSeconds" | "left" | "top" | "width" | "height", value: string) {
    const overlay = project?.overlays.find((item) => item.id === id);
    const next = Number(value);
    if (!overlay || !Number.isFinite(next)) return;
    if (field === "startSeconds" && next >= overlay.endSeconds) {
      setError("An overlay must end after it starts.");
      return;
    }
    if (field === "endSeconds" && next <= overlay.startSeconds) {
      setError("An overlay must end after it starts.");
      return;
    }
    if (field === "left") updateOverlay(id, { left: Math.min(next, 100 - overlay.width) });
    else if (field === "top") updateOverlay(id, { top: Math.min(next, 100 - overlay.height) });
    else if (field === "width") updateOverlay(id, { width: Math.min(next, 100 - overlay.left) });
    else if (field === "height") updateOverlay(id, { height: Math.min(next, 100 - overlay.top) });
    else updateOverlay(id, { [field]: next });
    setError("");
  }

  function makeProject(video: Video, startSeconds: number, endSeconds: number, title: string): ShortProject {
    if (
      (video.sermonStartSeconds !== undefined && startSeconds < video.sermonStartSeconds)
      || (video.sermonEndSeconds !== undefined && endSeconds > video.sermonEndSeconds)
    ) {
      throw new Error("Keep the short inside the source video's saved sermon boundaries.");
    }
    const projectSlug = `${createShortSlug(video.title)}-${video.videoId.slice(0, 5).toLocaleLowerCase()}-${Date.now().toString(36)}`;
    return ShortProjectSchema.parse({
      slug: projectSlug,
      title,
      description: "",
      sourceVideoId: video.videoId,
      source: { type: "youtube", videoId: video.videoId, videoTitle: video.title },
      startSeconds,
      endSeconds,
      frameSlots: [{
        startSeconds,
        endSeconds,
        aspectRatio: "9:16",
        fit: "cover",
        keyframes: [{ timeSeconds: startSeconds, x: 50, y: 50, zoom: 1, fit: "cover" }],
      }],
      captions: filterCaptions(video, startSeconds, endSeconds),
      overlays: [],
      captionsEnabled: true,
      captionPosition: "bottom",
      captionSize: "medium",
      captionFontSize: 5.2,
      captionFontFamily: "sans",
      captionStyle: "bold-box",
      captionTextColor: "#ffffff",
      captionBackgroundColor: "#000000",
      captionBackgroundOpacity: 0.78,
      status: "draft",
      updatedAt: new Date().toISOString(),
    });
  }

  function createProject() {
    const video = videos.find((item) => item.videoId === selectedVideoId);
    const segments = video ? filterSermonSegments(video.segments, video) : [];
    if (!video || segments.length === 0) {
      setError("No complete transcript lines fall inside this video's saved sermon boundaries.");
      return;
    }
    const startSeconds = video.sermonStartSeconds ?? segments[0].startSeconds;
    const endSeconds = Math.min(
      segments[segments.length - 1].endSeconds,
      startSeconds + 60,
      video.sermonEndSeconds ?? Number.POSITIVE_INFINITY,
    );
    if (endSeconds <= startSeconds) {
      setError("This transcript does not contain a usable clip range.");
      return;
    }
    setProject(makeProject(video, startSeconds, endSeconds, `${video.title} Short`));
    setSeekRequestSeconds(null);
    setLocalVideoUrl(null);
    localFileRef.current = null;
    setCurrentTime(startSeconds);
    setSuggestions([]);
    setSuggestionsVideoId("");
    setSuggestionsSourceSlug("");
    setSuggestedBoundaries(null);
    setError("");
    setNotice("");
  }

  async function openProject(slug: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson(`/api/ebook/shorts/${encodeURIComponent(slug)}`, { cache: "no-store" });
      const parsed = ShortProjectSchema.safeParse(body);
      if (!parsed.success) throw new Error("The saved short has an invalid format.");
      skipHistoryRef.current = true;
      setProject(parsed.data);
      setSeekRequestSeconds(null);
      if (parsed.data.sourceVideoId) setSelectedVideoId(parsed.data.sourceVideoId);
      setCurrentTime(parsed.data.startSeconds);
      setSuggestions([]);
      setSuggestionsVideoId("");
      setSuggestionsSourceSlug("");
      setSuggestedBoundaries(null);
      setLocalVideoUrl(null);
      localFileRef.current = null;
      if (parsed.data.source.type === "upload" && !parsed.data.source.sourceUrl) {
        const blob = await getShortSource(parsed.data.slug);
        if (blob) {
          const file = new File([blob], parsed.data.source.fileName, { type: blob.type });
          localFileRef.current = file;
          setLocalVideoUrl(URL.createObjectURL(blob));
        }
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not open this short.");
    } finally {
      setBusy(false);
    }
  }

  function updateProject(patch: Partial<ShortProject>, baseProject?: ShortProject) {
    setProject((current) => baseProject
      ? { ...baseProject, ...patch }
      : current ? { ...current, ...patch } : current);
  }

  function beginRangeDraft() {
    if (!project) return;
    const initial = { startSeconds: project.startSeconds, endSeconds: project.endSeconds };
    rangeDraftRef.current = initial;
    setRangeDraft(initial);
  }

  function changeRangeDraft(field: "startSeconds" | "endSeconds", value: string) {
    if (!project) return;
    const nextValue = Number(value);
    if (!Number.isFinite(nextValue)) return;
    const current = rangeDraftRef.current ?? {
      startSeconds: project.startSeconds,
      endSeconds: project.endSeconds,
    };
    const next = { ...current, [field]: nextValue };
    rangeDraftRef.current = next;
    setRangeDraft(next);
  }

  function commitRangeDraft(field: "startSeconds" | "endSeconds", value: string) {
    if (!rangeDraftRef.current) return;
    const nextValue = Number(value);
    const currentValue = project?.[field];
    rangeDraftRef.current = null;
    setRangeDraft(null);
    if (Number.isFinite(nextValue) && nextValue !== currentValue) updateRange(field, String(nextValue));
  }

  function seekTimeline(seconds: number) {
    setSeekRequestSeconds(Math.max(0, seconds));
  }

  function updateTimelineRange(item: ShortsTimelineItem, startSeconds: number, endSeconds: number) {
    if (!project) return;
    if (item.kind === "cut") {
      const cut = project.transcriptCuts.find((entry) => entry.id === item.id);
      const caption = cut && project.captions[cut.segmentIndex];
      if (!cut || !caption) return;
      const minimum = Math.max(project.startSeconds, caption.startSeconds);
      const maximum = Math.min(project.endSeconds, caption.endSeconds);
      const minimumDuration = Math.min(0.1, (maximum - minimum) / 2);
      const start = Math.max(minimum, Math.min(startSeconds, endSeconds - minimumDuration));
      const end = Math.max(start + minimumDuration, Math.min(maximum, endSeconds));
      updateProject({
        transcriptCuts: project.transcriptCuts.map((entry) =>
          entry.id === item.id ? { ...entry, startSeconds: start, endSeconds: end } : entry,
        ),
      });
    } else if (item.kind === "pause") {
      updateProject({
        pauseCuts: project.pauseCuts.map((cut) =>
          cut.id === item.id ? { ...cut, startSeconds, endSeconds } : cut,
        ),
      });
    } else if (item.kind === "broll") {
      updateProject({
        brollClips: project.brollClips.map((clip) =>
          clip.id === item.id
            ? { ...clip, startSeconds, endSeconds: Math.min(endSeconds, startSeconds + clip.sourceDurationSeconds) }
            : clip,
        ),
      });
    } else if (item.kind === "music") {
      updateProject({
        musicTracks: project.musicTracks.map((track) =>
          track.id === item.id
            ? { ...track, startSeconds, endSeconds: Math.min(endSeconds, startSeconds + track.sourceDurationSeconds) }
            : track,
        ),
      });
    } else if (item.kind === "overlay") {
      updateOverlay(item.id, { startSeconds, endSeconds });
    }
  }

  function updateRange(
    field: "startSeconds" | "endSeconds",
    value: string,
    rangeOverride?: { startSeconds: number; endSeconds: number },
    title?: string,
    projectOverride?: ShortProject,
  ) {
    const activeProject = projectOverride ?? project;
    if (!activeProject || value.trim() === "") return;
    const nextValue = Number(value);
    const startSeconds = rangeOverride?.startSeconds
      ?? (field === "startSeconds" ? nextValue : activeProject.startSeconds);
    const endSeconds = rangeOverride?.endSeconds
      ?? (field === "endSeconds" ? nextValue : activeProject.endSeconds);
    if (!Number.isFinite(nextValue) || startSeconds < 0 || endSeconds <= startSeconds) {
      setError("Enter a valid start and end time; the end must be after the start.");
      return;
    }
    const activeVideo = activeProject.source.type === "youtube" ? selectedVideo : undefined;
    const activeTranscript = activeProject.sourceTranscript
      ?? (activeVideo ? filterSermonSegments(activeVideo.segments, activeVideo) : []);
    const activeBounds = activeProject.sourceDurationSeconds
      ? { start: 0, end: activeProject.sourceDurationSeconds }
      : getTranscriptBounds(activeTranscript, activeVideo) ?? sourceVideoBounds;
    if (activeBounds && (startSeconds < activeBounds.start || endSeconds > activeBounds.end)) {
      setError("Keep the short inside the available transcript/video time range.");
      return;
    }
    const frameSlots = resizeFrameSlots(activeProject.frameSlots, startSeconds, endSeconds);
    if (frameSlots.length === 0 || frameSlots.length > 100) {
      setError("The clip range could not be applied to its framing slots.");
      return;
    }
    const overlays = activeProject.overlays.flatMap((overlay) => {
      const overlayStart = Math.max(startSeconds, overlay.startSeconds);
      const overlayEnd = Math.min(endSeconds, overlay.endSeconds);
      return overlayEnd > overlayStart
        ? [{ ...overlay, startSeconds: overlayStart, endSeconds: overlayEnd }]
        : [];
    });
    const brollClips = activeProject.brollClips.flatMap((clip) => {
      const clipStart = Math.max(startSeconds, clip.startSeconds);
      const clipEnd = Math.min(endSeconds, clip.endSeconds);
      return clipEnd - clipStart >= 0.1
        ? [{ ...clip, startSeconds: clipStart, endSeconds: clipEnd }]
        : [];
    });
    const musicTracks = activeProject.musicTracks.flatMap((track) => {
      const trackStart = Math.max(startSeconds, track.startSeconds);
      const trackEnd = Math.min(endSeconds, track.endSeconds);
      return trackEnd - trackStart >= 0.1
        ? [{ ...track, startSeconds: trackStart, endSeconds: trackEnd }]
        : [];
    });
    const captions = activeTranscript
      .filter((segment) => segment.endSeconds > startSeconds && segment.startSeconds < endSeconds)
      .slice(0, 5000);
    const transcriptCuts = activeProject.transcriptCuts.flatMap((cut) => {
      const sourceCaption = activeProject.captions[cut.segmentIndex];
      if (!sourceCaption) return [];
      const segmentIndex = captions.findIndex((caption) =>
        caption.startSeconds === sourceCaption.startSeconds
        && caption.endSeconds === sourceCaption.endSeconds
        && caption.text === sourceCaption.text,
      );
      if (segmentIndex < 0) return [];
      const cutStart = Math.max(cut.startSeconds, startSeconds);
      const cutEnd = Math.min(cut.endSeconds, endSeconds);
      return cutEnd > cutStart ? [{ ...cut, segmentIndex, startSeconds: cutStart, endSeconds: cutEnd }] : [];
    });
    const wordTimings = activeProject.wordTimings.flatMap((timing) => {
      const sourceCaption = activeProject.captions[timing.segmentIndex];
      if (!sourceCaption) return [];
      const segmentIndex = captions.findIndex((caption) =>
        caption.startSeconds === sourceCaption.startSeconds
        && caption.endSeconds === sourceCaption.endSeconds
        && caption.text === sourceCaption.text,
      );
      return segmentIndex >= 0
        && timing.startSeconds >= startSeconds
        && timing.endSeconds <= endSeconds
        ? [{ ...timing, segmentIndex }]
        : [];
    });
    const pauseCuts = activeProject.pauseCuts.flatMap((cut) => {
      const start = Math.max(startSeconds, cut.startSeconds);
      const end = Math.min(endSeconds, cut.endSeconds);
      return end > start ? [{ ...cut, startSeconds: start, endSeconds: end }] : [];
    });
    updateProject({
      ...(title ? { title } : {}),
      startSeconds,
      endSeconds,
      frameSlots,
      captions,
      transcriptCuts,
      wordTimings,
      pauseCuts,
      overlays,
      brollClips,
      musicTracks,
    }, projectOverride);
    setWebBrollSuggestions([]);
    setWebMusicSuggestions([]);
    setMediaSuggestionsProjectSlug("");
    setCurrentTime((time) => Math.max(startSeconds, Math.min(endSeconds, time)));
    if (
      overlays.length !== activeProject.overlays.length
      || brollClips.length !== activeProject.brollClips.length
      || musicTracks.length !== activeProject.musicTracks.length
    ) {
      setNotice("Layers outside the new clip range were removed.");
    }
    setError("");
  }

  function setKeyframe(
    timeSeconds: number,
    x: number,
    y: number,
    zoom: number,
    fit?: ShortCropKeyframe["fit"],
    persistFit = false,
  ) {
    if (!project) return;
    const index = project.frameSlots.findIndex((slot) =>
      timeSeconds >= slot.startSeconds && timeSeconds <= slot.endSeconds,
    );
    if (index < 0) return;
    const frame = {
      timeSeconds,
      x,
      y,
      zoom,
      fit: fit ?? getFramePosition(project.frameSlots[index], timeSeconds).fit,
    };
    const frameSlots = project.frameSlots.map((slot, slotIndex) => {
      if (slotIndex < index) return slot;
      if (slotIndex > index) {
        return persistFit
          ? {
            ...slot,
            fit: frame.fit ?? slot.fit,
            keyframes: slot.keyframes.map((keyframe) => ({
              ...keyframe,
              fit: frame.fit ?? slot.fit,
            })),
          }
          : slot;
      }
      const keyframes = [
        ...slot.keyframes.filter((item) => item.timeSeconds < timeSeconds - 0.1),
        frame,
      ].sort((a, b) => a.timeSeconds - b.timeSeconds);
      return { ...slot, ...(persistFit ? { fit: frame.fit ?? slot.fit } : {}), keyframes };
    });
    updateProject({ frameSlots });
  }

  function splitFrameSlot() {
    if (!project || !activeSlot || !framePosition) return;
    if (currentTime < activeSlot.startSeconds + 0.5 || currentTime > activeSlot.endSeconds - 0.5) {
      setError("Move the playhead at least half a second inside a framing slot before splitting it.");
      return;
    }
    const left = {
      ...activeSlot,
      endSeconds: currentTime,
      keyframes: [
        ...activeSlot.keyframes.filter((frame) => frame.timeSeconds < currentTime),
        { timeSeconds: currentTime, x: framePosition.x, y: framePosition.y, zoom: framePosition.zoom, fit: framePosition.fit },
      ],
    };
    const right = {
      ...activeSlot,
      startSeconds: currentTime,
      keyframes: [
        { timeSeconds: currentTime, x: framePosition.x, y: framePosition.y, zoom: framePosition.zoom, fit: framePosition.fit },
        ...activeSlot.keyframes.filter((frame) => frame.timeSeconds > currentTime),
      ],
    };
    const frameSlots = [...project.frameSlots];
    frameSlots.splice(activeSlotIndex, 1, left, right);
    updateProject({ frameSlots });
    setError("");
  }

  function updateFrameBackground(
    patch: Partial<Pick<ShortFrameSlot, "backgroundMode" | "backgroundColor">>,
  ) {
    if (!project) return;
    updateProject({
      frameSlots: project.frameSlots.map((slot, index) =>
        index === activeSlotIndex ? { ...slot, ...patch } : slot,
      ),
    });
  }

  async function addAiSuggestions() {
    const uploadProject = project?.source.type === "upload"
      && project.sourceTranscript?.length
      ? project
      : null;
    const video = uploadProject ? undefined : selectedVideo;
    const segments = uploadProject?.sourceTranscript
      ?? (video ? filterSermonSegments(video.segments, video) : undefined);
    if (!segments?.length) {
      setError(video?.segments.length
        ? "No complete transcript lines fall inside this video's saved sermon boundaries."
        : "Choose a video or uploaded short with a timestamped transcript first.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setSuggestions([]);
    setSuggestionsVideoId("");
    setSuggestionsSourceSlug("");
    setSuggestedBoundaries(null);
    try {
      const body = await requestJson("/api/ebook/shorts/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(uploadProject
            ? { sourceSlug: uploadProject.slug, title: uploadProject.title }
            : { videoId: video?.videoId, title: video?.title }),
          segments,
          instructions: agentInstructions,
        }),
      });
      const parsed = SuggestionResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error("AI returned invalid short suggestions.");
      setSuggestions(parsed.data.suggestions);
      setSuggestionsVideoId(parsed.data.videoId ?? "");
      setSuggestionsSourceSlug(parsed.data.sourceSlug ?? "");
      if (parsed.data.videoId) setSelectedVideoId(parsed.data.videoId);
      setSuggestedBoundaries({
        videoStartSeconds: parsed.data.videoStartSeconds,
        videoEndSeconds: parsed.data.videoEndSeconds,
        sermonStartSeconds: parsed.data.sermonStartSeconds,
        sermonEndSeconds: parsed.data.sermonEndSeconds,
      });
      setNotice("Generated clip ideas are saved on the server. Check the detected sermon boundaries and preview each clip.");
    } catch (suggestionError) {
      setError(suggestionError instanceof Error ? suggestionError.message : "Could not suggest short clips.");
    } finally {
      setBusy(false);
    }
  }

  async function useSuggestion(suggestion: Suggestion) {
    setError("");
    let recoveringSource = false;
    try {
      if (suggestionsSourceSlug) {
        let uploadProject = project?.source.type === "upload"
          && project.slug === suggestionsSourceSlug
          ? project
          : null;
        if (!uploadProject) {
          recoveringSource = true;
          setBusy(true);
          const body = await requestJson(
            `/api/ebook/shorts/${encodeURIComponent(suggestionsSourceSlug)}`,
            { cache: "no-store" },
          );
          const parsed = ShortProjectSchema.safeParse(body);
          if (!parsed.success) throw new Error("The uploaded source draft for this AI moment has an invalid format.");
          const restoredProject = parsed.data;
          if (restoredProject.source.type !== "upload") {
            throw new Error("The AI moment does not point to an uploaded source draft.");
          }
          uploadProject = restoredProject;
          setSeekRequestSeconds(null);
          setSelectedVideoId("");
          if (restoredProject.source.sourceUrl) {
            localFileRef.current = null;
            setLocalVideoUrl(null);
          } else {
            const blob = await getShortSource(restoredProject.slug);
            if (!blob) throw new Error("The uploaded source file is no longer available in this browser.");
            const file = new File([blob], restoredProject.source.fileName, { type: blob.type });
            localFileRef.current = file;
            setLocalVideoUrl(URL.createObjectURL(blob));
          }
        }
        updateRange(
          "startSeconds",
          String(suggestion.startSeconds),
          { startSeconds: suggestion.startSeconds, endSeconds: suggestion.endSeconds },
          suggestion.title,
          uploadProject,
        );
        setCurrentTime(suggestion.startSeconds);
        setNotice("AI moment opened in its uploaded source draft. Your framing, captions, and edit layers remain editable.");
        setScrollEditorOnUpdate(true);
        return;
      }

      let video = videos.find((item) => item.videoId === suggestionsVideoId);
      if (!video && suggestionsVideoId) {
        recoveringSource = true;
        setBusy(true);
        const body = await requestJson("/api/ebook/videos", { cache: "no-store" });
        const catalog = DirectorVideoCatalogSchema.safeParse(body);
        if (!catalog.success) throw new Error("The saved video catalog could not be restored.");
        setVideos(catalog.data.videos);
        video = catalog.data.videos.find((item) => item.videoId === suggestionsVideoId);
      }
      if (!video) {
        throw new Error("The source transcript for this AI moment is no longer available.");
      }
      setProject(makeProject(video, suggestion.startSeconds, suggestion.endSeconds, suggestion.title));
      setSeekRequestSeconds(null);
      setSelectedVideoId(video.videoId);
      setLocalVideoUrl(null);
      localFileRef.current = null;
      setCurrentTime(suggestion.startSeconds);
      setNotice("AI moment opened as a new draft. Adjust the clip, then save or publish it.");
      setScrollEditorOnUpdate(true);
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : "Could not open this AI suggestion.");
    } finally {
      if (recoveringSource) setBusy(false);
    }
  }

  async function saveDraft() {
    if (!project) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", project }),
      });
      const parsed = z.object({ project: ShortProjectSchema }).safeParse(body);
      if (!parsed.success) throw new Error("The saved short response is invalid.");
      skipHistoryRef.current = true;
      setProject(parsed.data.project);
      await refreshShorts();
      setNotice("Short draft saved privately.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this short.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadSourceForPublish(input: ShortProject): Promise<ShortProject> {
    if (input.source.type !== "upload" || input.source.sourceUrl) return input;
    let file = localFileRef.current;
    if (!file) {
      const blob = await getShortSource(input.slug);
      if (blob) file = new File([blob], input.source.fileName, { type: blob.type });
    }
    if (!file) throw new Error("Re-select the authorized source video before publishing this uploaded short.");
    const contentType = file.type || (file.name.toLocaleLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4");
    if (contentType !== "video/mp4" && contentType !== "video/webm") {
      throw new Error("Use an MP4 or WebM source video.");
    }
    const uploadBody = await requestJson("/api/ebook/shorts/source", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, contentType, size: file.size }),
    });
    const upload = UploadResponseSchema.safeParse(uploadBody);
    if (!upload.success) throw new Error("The source upload service returned an invalid response.");
    const uploadResponse = await fetch(upload.data.presignedUrl, {
      method: "PUT",
      headers: { "Content-Type": upload.data.contentType },
      body: file,
    });
    if (!uploadResponse.ok) throw new Error(`Video upload failed (HTTP ${uploadResponse.status}). Check R2 upload CORS and try again.`);
    return {
      ...input,
      source: { type: "upload", fileName: file.name, sourceUrl: upload.data.sourceUrl },
    };
  }

  async function captureYoutubeProject() {
    if (!project || project.source.type !== "youtube") return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project }),
      });
      const parsed = ShortCaptureCreateResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error("The Shorts capture service returned an invalid job.");
      setCaptureJob({
        jobId: parsed.data.jobId,
        status: parsed.data.status,
        progress: 0,
        error: null,
        downloadUrl: null,
        fileName: `${project.slug}.mp4`,
      });
      setNotice("Capture queued on the server. It will play this preview in real time and save the MP4 to private storage.");
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : "Could not start Shorts capture.");
    } finally {
      setBusy(false);
    }
  }

  async function exportProject() {
    if (!project) return;
    setBusy(true);
    setError("");
    setNotice("");
    setExportProgress(0);
    setExportDownloadUrl(null);
    try {
      if (project.source.type !== "upload") {
        throw new Error("YouTube-only projects are preview-only. Select an authorized source upload to export a video file.");
      }
      let file = localFileRef.current;
      if (!file) {
        const blob = await getShortSource(project.slug);
        if (blob) file = new File([blob], project.source.fileName, { type: blob.type });
      }
      if (!file) throw new Error("Re-select the authorized source video before exporting this short.");
      const result = await exportShortVideo(project, file, setExportProgress);
      setExportDownloadUrl(URL.createObjectURL(result.blob));
      setExportFileName(`${project.slug}.${result.extension}`);
      setNotice("Export finished. Tap Download to save the video to your device.");
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Could not export this short.");
    } finally {
      setBusy(false);
      setExportProgress(null);
    }
  }

  async function publishProject(asNewShort = false) {
    if (!project) return;
    if (asNewShort && (project.source.type !== "upload" || project.status !== "published")) {
      setError("Only an already-published uploaded short can be published as a separate new short.");
      return;
    }
    const unlicensedTrack = project.musicTracks.find((track) =>
      track.provider === "jamendo" && !track.commercialLicenseConfirmed,
    );
    if (unlicensedTrack) {
      setError(`Confirm the Jamendo commercial license for “${unlicensedTrack.fileName}” before publishing.`);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const uploadedProject = await uploadSourceForPublish(project);
      const publishable = asNewShort
        ? {
          ...uploadedProject,
          slug: `${createShortSlug(uploadedProject.title)}-${crypto.randomUUID().slice(0, 8)}`,
          status: "draft" as const,
        }
        : uploadedProject;
      const body = await requestJson("/api/ebook/shorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish", project: { ...publishable, status: "published" } }),
      });
      const parsed = z.object({ project: ShortProjectSchema }).safeParse(body);
      if (!parsed.success) throw new Error("The published short response is invalid.");
      skipHistoryRef.current = true;
      setProject(parsed.data.project);
      await refreshShorts();
      setNotice(asNewShort
        ? "Published as a new short. The previous uploaded short remains in the Library."
        : "Short published. Its public page is ready to share.");
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Could not publish this short.");
    } finally {
      setBusy(false);
    }
  }

  async function publishYoutubeShortDirectly() {
    const url = directYoutubeUrl.trim();
    if (!url || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = await requestJson("/api/ebook/shorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish-youtube", url }),
      });
      const parsed = z.object({ project: ShortProjectSchema }).safeParse(body);
      if (!parsed.success) throw new Error("The direct YouTube Short response is invalid.");
      skipHistoryRef.current = true;
      setProject(parsed.data.project);
      setSelectedVideoId("");
      setLocalVideoUrl(null);
      localFileRef.current = null;
      setCurrentTime(0);
      setSuggestions([]);
      setSuggestionsVideoId("");
      setSuggestionsSourceSlug("");
      setDirectYoutubeUrl("");
      await refreshShorts();
      setNotice("YouTube Short published directly to the Library without transcript captions or timestamped transcript data.");
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "Could not publish this YouTube Short.");
    } finally {
      setBusy(false);
    }
  }

  async function unpublishProject(slug = project?.slug) {
    if (!slug) return;
    const title = publishedShorts.find((short) => short.slug === slug)?.title
      ?? shorts.find((short) => short.slug === slug)?.title
      ?? (project?.slug === slug ? project.title : slug);
    if (!window.confirm(
      `Unpublish "${title}" from the public Library? It will remain in Shorts Studio as a draft.`,
    )) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestJson("/api/ebook/shorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unpublish", slug }),
      });
      if (project?.slug === slug) {
        const body = await requestJson(`/api/ebook/shorts/${encodeURIComponent(slug)}`, { cache: "no-store" });
        const parsed = ShortProjectSchema.safeParse(body);
        if (!parsed.success) throw new Error("The unpublished short response is invalid.");
        skipHistoryRef.current = true;
        setProject(parsed.data);
      }
      await refreshShorts();
      setNotice(`"${title}" was removed from the public Library and kept as a draft.`);
    } catch (unpublishError) {
      setError(unpublishError instanceof Error ? unpublishError.message : "Could not unpublish this short.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteProject(slug = project?.slug) {
    if (!slug || (project?.slug === slug && project.status === "published")) return;
    const savedShort = shorts.find((short) => short.slug === slug);
    if (savedShort?.status === "published") return;
    const title = savedShort?.title ?? (project?.slug === slug ? project.title : "this draft");
    const isSavedDraft = savedShort?.status === "draft";
    if (!window.confirm(
      isSavedDraft
        ? `Permanently delete "${title}" and its saved edit history? This cannot be undone.`
        : `Discard the unsaved draft "${title}"? This cannot be undone.`,
    )) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (isSavedDraft) {
        await requestJson("/api/ebook/shorts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "delete", slug }),
        });
      }
      if (project?.slug === slug) {
        setProject(null);
        setLocalVideoUrl(null);
        localFileRef.current = null;
      }
      await refreshShorts();
      try {
        await deleteShortSource(slug);
        setNotice(isSavedDraft ? "Private short draft and its edit history deleted." : "Unsaved short draft discarded.");
      } catch {
        setNotice(isSavedDraft
          ? "Private short draft deleted, but its local browser source could not be removed."
          : "Unsaved draft discarded, but its local browser source could not be removed.");
      }
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this short.");
    } finally {
      setBusy(false);
    }
  }

  async function startFromUploadedSource(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setSourceTranscribing(true);
    setError("");
    setNotice("");
    try {
      if (file.size === 0 || file.size > MAX_VIDEO_SOURCE_FILE_BYTES) {
        throw new Error("Source videos must be non-empty and 500 MB or smaller.");
      }
      const contentType = getVideoContentType(file);
      const sourceFile = file.type === contentType
        ? file
        : new File([file], file.name, { type: contentType, lastModified: file.lastModified });
      const durationSeconds = await readMediaDuration(sourceFile, "video");
      const transcriptionSegments = await transcribeVideoSource(sourceFile);
      const segments = transcriptionSegments.flatMap((segment) => {
        if (segment.startSeconds >= durationSeconds) return [];
        const endSeconds = Math.min(segment.endSeconds, durationSeconds);
        return endSeconds > segment.startSeconds ? [{ ...segment, endSeconds }] : [];
      });
      if (segments.length === 0) {
        throw new Error("Deepgram did not return usable speech timestamps for this video.");
      }

      const next = createUploadedShortProject(sourceFile.name, durationSeconds, segments);
      localFileRef.current = sourceFile;
      if (localVideoUrl?.startsWith("blob:")) URL.revokeObjectURL(localVideoUrl);
      setLocalVideoUrl(URL.createObjectURL(sourceFile));
      skipHistoryRef.current = true;
      setProject(next);
      setSelectedVideoId("");
      setCurrentTime(next.startSeconds);
      setSeekRequestSeconds(null);
      setSuggestions([]);
      setSuggestionsVideoId("");
      setSuggestionsSourceSlug("");
      setSuggestedBoundaries(null);

      let storageWarning = "";
      try {
        await saveShortSource(next.slug, sourceFile);
      } catch (storageError) {
        storageWarning = storageError instanceof Error
          ? ` The browser could not persist the source (${storageError.message}); it remains available for this session.`
          : " The browser could not persist the source; it remains available for this session.";
      }
      setNotice(`Video transcribed with Deepgram. Edit the opening clip, then save or publish the short.${storageWarning}`);
    } catch (sourceError) {
      setError(sourceError instanceof Error ? sourceError.message : "Could not transcribe this uploaded source.");
    } finally {
      setSourceTranscribing(false);
      setBusy(false);
    }
  }

  async function selectSourceFile(file: File | undefined) {
    if (!project || !file) return;
    if (file.size === 0 || file.size > MAX_VIDEO_SOURCE_FILE_BYTES) {
      setError("Source videos must be non-empty and 500 MB or smaller.");
      return;
    }
    let contentType: "video/mp4" | "video/webm";
    try {
      contentType = getVideoContentType(file);
    } catch (sourceError) {
      setError(sourceError instanceof Error ? sourceError.message : "Choose an MP4 or WebM video file.");
      return;
    }
    const sourceFile = file.type === contentType
      ? file
      : new File([file], file.name, { type: contentType, lastModified: file.lastModified });
    setBusy(true);
    setError("");
    try {
      if (localVideoUrl?.startsWith("blob:")) URL.revokeObjectURL(localVideoUrl);
      const url = URL.createObjectURL(sourceFile);
      localFileRef.current = sourceFile;
      setLocalVideoUrl(url);
      updateProject({
        source: { type: "upload", fileName: sourceFile.name },
        wordTimings: [],
      });
      try {
        await saveShortSource(project.slug, sourceFile);
        setNotice("Source saved in this browser for editing. It will upload to R2 only when you publish.");
      } catch (storageError) {
        setNotice(storageError instanceof Error
          ? `Source is available for this session but could not be persisted in browser storage: ${storageError.message}`
          : "Source is available for this session but could not be persisted in browser storage.");
      }
    } catch (sourceError) {
      setError(sourceError instanceof Error ? sourceError.message : "Could not keep this source in browser storage.");
    } finally {
      setBusy(false);
    }
  }

  function renderDraftItems(items: ShortSummary[]) {
    return items.map((short) => {
      return (
        <li key={short.slug}>
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={() => openProject(short.slug)}
              disabled={busy}
              className={`min-h-12 min-w-0 flex-1 rounded-xl border px-3 py-2 text-left ${
                project?.slug === short.slug
                  ? "border-cyan-700 bg-cyan-950/30"
                  : "border-slate-800 bg-slate-900/40"
              }`}
            >
              <span className="block truncate text-sm font-semibold text-white">{short.title}</span>
              <span className="mt-0.5 block text-xs text-slate-400">{short.status} · {short.sourceType}</span>
            </button>
            {short.status === "draft" && (
              <button
                type="button"
                onClick={() => void deleteProject(short.slug)}
                disabled={busy}
                aria-label={`Delete draft ${short.title}`}
                className="min-h-12 min-w-12 rounded-lg border border-rose-900 px-1 text-xs font-semibold text-rose-300 disabled:opacity-50"
              >
                Delete
              </button>
            )}
          </div>
        </li>
      );
    });
  }

  function renderPublishedItems(items: typeof publishedShorts) {
    return (
      <DragReorderList
        items={items}
        getKey={(short) => short.slug}
        getLabel={(short) => short.title}
        onReorder={(reordered) => savePublishedOrder(reordered.map((short) => short.slug))}
        disabled={busy || Boolean(shortSearch.trim())}
        label="Published Shorts order"
        listClassName="grid max-h-[55dvh] gap-3 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-2 lg:max-h-[70dvh] 2xl:grid-cols-3"
        itemClassName="min-w-0"
        renderItem={(short, _index, dragHandle) => {
          const orderIndex = publishedShorts.findIndex((item) => item.slug === short.slug);
          return (
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => openProject(short.slug)}
                disabled={busy}
                aria-label={`Open ${short.title} in Shorts Studio`}
                className={`min-h-16 min-w-0 flex-1 rounded-xl border px-3 py-2 text-left ${
                  project?.slug === short.slug
                    ? "border-cyan-700 bg-cyan-950/30"
                    : "border-slate-800 bg-slate-900/40"
                }`}
              >
                <span className="block line-clamp-2 text-sm font-semibold text-white">{short.title}</span>
                <span className="mt-1 block text-xs text-slate-400">published · {short.sourceType}</span>
              </button>
              <span className="w-6 shrink-0 text-center text-xs tabular-nums text-slate-400">
                {orderIndex < 0 ? "—" : orderIndex + 1}
              </span>
              <button
                type="button"
                onClick={() => void unpublishProject(short.slug)}
                disabled={busy}
                aria-label={`Unpublish ${short.title}`}
                className="min-h-12 rounded-lg border border-amber-800 px-2 text-xs font-semibold text-amber-100 disabled:opacity-50"
              >
                Unpublish
              </button>
              {dragHandle}
            </div>
          );
        }}
      />
    );
  }

  if (loading) {
    return <p className="py-12 text-center text-sm text-slate-400">Loading Shorts Studio…</p>;
  }

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      <header>
        <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-cyan-300">Transcript-powered editing</p>
        <h2 className="mt-2 text-2xl font-bold text-white">Shorts Studio</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-400">
          Build shareable web shorts from saved transcripts, or publish an existing YouTube Short directly without transcript captions. YouTube embeds need no source download; authorized uploads unlock clean, manually keyframed reframing.
        </p>
      </header>

      {error && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-4 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-4 text-sm text-emerald-200">{notice}</p>}

      <section className="space-y-3 rounded-2xl border border-emerald-900/70 bg-emerald-950/15 p-4 sm:p-6">
        <div>
          <h3 className="text-sm font-bold text-white">Publish an existing YouTube Short</h3>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">
            Paste its YouTube URL to publish the original video directly. No transcript is required, and no transcript timestamps or captions are added.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className="block text-sm font-medium text-slate-300">
            YouTube URL
            <input
              type="url"
              value={directYoutubeUrl}
              onChange={(event) => setDirectYoutubeUrl(event.target.value)}
              placeholder="https://youtube.com/shorts/…"
              className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={publishYoutubeShortDirectly}
            disabled={busy || !directYoutubeUrl.trim()}
            className="min-h-12 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-white disabled:opacity-50"
          >
            {busy ? "Publishing…" : "Publish to Library Shorts"}
          </button>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 sm:p-6">
        <label className="block text-sm font-medium text-slate-300">
          Select a saved sermon transcript
          <select
            value={selectedVideoId}
            onChange={(event) => {
              setSelectedVideoId(event.target.value);
              setProject(null);
              setLocalVideoUrl(null);
              localFileRef.current = null;
              setSuggestions([]);
              setSuggestionsVideoId("");
              setSuggestionsSourceSlug("");
              setSuggestedBoundaries(null);
              setError("");
              setNotice("");
            }}
            className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white focus:border-cyan-400 focus:outline-none"
          >
            <option value="">Choose a video…</option>
            {videos.some((video) =>
              video.contentType === "sermon" && video.status === "published" && video.segments.length > 0,
            ) && (
              <optgroup label="Published sermons">
                {videos.filter((video) =>
                  video.contentType === "sermon" && video.status === "published" && video.segments.length > 0,
                ).map((video) => (
                  <option key={video.videoId} value={video.videoId}>{video.title}</option>
                ))}
              </optgroup>
            )}
            {videos.some((video) =>
              video.contentType === "sermon" && video.status !== "published" && video.segments.length > 0,
            ) && (
              <optgroup label="Books-only sermons">
                {videos.filter((video) =>
                  video.contentType === "sermon" && video.status !== "published" && video.segments.length > 0,
                ).map((video) => (
                  <option key={video.videoId} value={video.videoId}>{video.title}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <p className="text-sm leading-relaxed text-slate-400">
          Published sermons and private books-only sermons with saved transcripts are available here. Saved sermon boundaries limit imported captions, AI suggestions, and clip ranges.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={addAiSuggestions}
            disabled={busy || !(project?.source.type === "upload"
              ? project.sourceTranscript?.length
              : selectedVideoSegments.length)}
            className="min-h-12 rounded-xl bg-violet-500 px-5 text-sm font-bold text-white disabled:opacity-50"
          >
            {busy ? "Finding AI moments…" : "Find AI moments"}
          </button>
          <button
            type="button"
            onClick={createProject}
            disabled={busy || !selectedVideoId}
            className="min-h-12 rounded-xl border border-slate-600 px-5 text-sm font-semibold text-slate-200 disabled:opacity-50"
          >
            Start manual draft
          </button>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-cyan-900/70 bg-cyan-950/15 p-4 sm:p-6">
        <div>
          <h3 className="text-base font-semibold text-white">Start from an uploaded video</h3>
          <p className="mt-1 text-sm leading-relaxed text-slate-400">
            Upload an authorized MP4/WebM up to 500 MB. Deepgram transcribes it, then Shorts Studio opens a captioned, editable vertical draft. The source stays in this browser while editing and uploads to public storage only when you publish.
          </p>
        </div>
        <label className="block text-sm font-medium text-slate-300">
          Source video
          <input
            type="file"
            accept="video/mp4,video/webm,.mp4,.webm"
            disabled={busy}
            onChange={(event) => {
              void startFromUploadedSource(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
            className="mt-2 block min-h-12 w-full text-base text-slate-300 file:mr-3 file:min-h-12 file:rounded-lg file:border-0 file:bg-slate-700 file:px-4 file:text-sm file:font-semibold file:text-white"
          />
        </label>
        {sourceTranscribing && <p role="status" className="text-sm text-cyan-200">Transcribing the uploaded video with Deepgram…</p>}
      </section>

      <section className="space-y-3 rounded-2xl border border-violet-900/70 bg-violet-950/20 p-4 sm:p-6">
        <div>
          <h3 className="text-base font-semibold text-white">Reusable AI editor instructions</h3>
          <p className="mt-1 text-sm text-slate-400">
            These preferences are saved for every video and guide clip style without changing transcript evidence or timestamps.
          </p>
        </div>
        <textarea
          rows={3}
          maxLength={4000}
          value={agentInstructions}
          onChange={(event) => setAgentInstructions(event.target.value)}
          placeholder="For example: favor complete teaching points, keep the opening direct, and avoid clips that end during a prayer."
          className="min-h-24 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-base text-white placeholder:text-slate-500"
        />
        <button
          type="button"
          onClick={() => void saveAgentInstructions()}
          disabled={busy}
          className="min-h-12 rounded-lg border border-violet-700 px-4 text-sm font-semibold text-violet-100 disabled:opacity-50"
        >
          Save reusable instructions
        </button>
      </section>

      {suggestions.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-lg font-semibold text-white">AI clip ideas</h3>
          {suggestedBoundaries && (
            <div className="grid gap-3 rounded-xl border border-amber-900/70 bg-amber-950/20 p-4 sm:grid-cols-2">
              <p className="text-sm text-slate-200">
                Main video transcript: {formatTime(suggestedBoundaries.videoStartSeconds)}–{formatTime(suggestedBoundaries.videoEndSeconds)}
              </p>
              <div className="space-y-2">
                <p className="text-sm text-amber-100">
                  AI sermon estimate: {suggestedBoundaries.sermonStartSeconds === null || suggestedBoundaries.sermonEndSeconds === null
                    ? "Could not confidently detect both boundaries."
                    : `${formatTime(suggestedBoundaries.sermonStartSeconds)}–${formatTime(suggestedBoundaries.sermonEndSeconds)}`}
                </p>
                {suggestedBoundaries.sermonStartSeconds !== null
                  && suggestedBoundaries.sermonEndSeconds !== null
                  && selectedVideo && (
                    <button
                      type="button"
                      onClick={() => void saveSermonBoundaries(
                        selectedVideo,
                        suggestedBoundaries.sermonStartSeconds,
                        suggestedBoundaries.sermonEndSeconds,
                      )}
                      disabled={busy}
                      className="min-h-12 rounded-lg border border-amber-800 px-3 text-xs font-semibold text-amber-100 disabled:opacity-50"
                    >
                      Save AI sermon boundaries to source video
                    </button>
                  )}
              </div>
            </div>
          )}
          <p className="text-sm text-slate-400">Tap a suggestion card to open and edit that clip.</p>
          <ul className="grid gap-3 lg:grid-cols-2">
            {suggestions.map((suggestion, index) => (
              <li key={`${suggestion.startSeconds}-${index}`}>
                <button
                  type="button"
                  onClick={() => useSuggestion(suggestion)}
                  disabled={busy || (!suggestionsVideoId && !suggestionsSourceSlug)}
                  aria-label={`Edit ${suggestion.title} in Shorts Studio`}
                  className="block min-h-48 w-full cursor-pointer rounded-xl border border-cyan-700 bg-cyan-950/40 p-4 text-left text-white shadow-sm transition-colors hover:border-cyan-400 hover:bg-cyan-950/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50"
                >
                  <span className="block font-semibold text-white">{suggestion.title}</span>
                  <span className="mt-2 block text-sm text-cyan-100">{suggestion.hook}</span>
                  <span className="mt-2 block text-xs leading-relaxed text-slate-300">{suggestion.reason}</span>
                  <span className="mt-2 block text-xs text-slate-300">{formatTime(suggestion.startSeconds)}–{formatTime(suggestion.endSeconds)}</span>
                  <span className="mt-3 inline-flex min-h-12 items-center rounded-lg bg-cyan-400 px-4 text-sm font-bold text-slate-950">
                    Edit this short
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={`grid items-start gap-4 lg:gap-5 ${project ? "lg:grid-cols-[minmax(14rem,0.7fr)_minmax(0,1.8fr)]" : "grid-cols-1"}`}>
        <aside className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-white">Your shorts <span className="text-sm font-normal text-slate-400">({savedShortCount})</span></h3>
          </div>
          {savedShortCount > 0 && (
            <label className="block text-xs font-medium text-slate-300">
              Find a saved short
              <input
                type="search"
                value={shortSearch}
                onChange={(event) => setShortSearch(event.target.value)}
                placeholder="Search title, status, or source"
                className="mt-1 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </label>
          )}
          {savedShortCount > 0 && (
            <div role="group" aria-label="Filter saved shorts" className="grid grid-cols-3 gap-1">
              {([
                ["all", `All (${savedShortCount})`],
                ["draft", `Drafts (${shorts.filter((short) => short.status === "draft").length})`],
                ["published", `Published (${publishedShorts.length})`],
              ] as const).map(([filter, label]) => (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={shortFilter === filter}
                  onClick={() => setShortFilter(filter)}
                  className={`min-h-12 rounded-lg border px-1 text-xs font-semibold ${
                    shortFilter === filter
                      ? "border-cyan-700 bg-cyan-950/40 text-cyan-100"
                      : "border-slate-800 text-slate-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {shortFilter !== "draft" && publishedShorts.length > 0 && (
            <p className="text-xs leading-relaxed text-slate-400">
              Published shorts are grouped below in public Library order. Drag a handle to rearrange; focus a handle and use the arrow keys as an alternative.
              {shortSearch.trim() ? " Clear search to rearrange the full list." : ""}
            </p>
          )}
          {savedShortCount === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-700 p-4 text-sm text-slate-400">Saved drafts and published shorts will appear here.</p>
          ) : !hasVisibleShorts ? (
            <p className="rounded-xl border border-dashed border-slate-700 p-4 text-sm text-slate-400">
              {shortFilter === "all" ? "No saved shorts match that search." : `No ${shortFilter} shorts match that search.`}
            </p>
          ) : shortFilter === "all" ? (
            <div className="space-y-4">
              {visibleShorts.some((short) => short.status === "draft") && (
                <section aria-label="Draft shorts">
                  <h4 className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-300">
                    Drafts<span className="font-normal text-slate-500">{visibleShorts.filter((short) => short.status === "draft").length}</span>
                  </h4>
                  <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                    {renderDraftItems(visibleShorts.filter((short) => short.status === "draft"))}
                  </ul>
                </section>
              )}
              {visiblePublishedShorts.length > 0 && (
                <section aria-label="Published shorts">
                  <h4 className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-300">
                    Published<span className="font-normal text-slate-500">{visiblePublishedShorts.length}</span>
                  </h4>
                  {renderPublishedItems(visiblePublishedShorts)}
                </section>
              )}
            </div>
          ) : shortFilter === "draft" ? (
            <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {renderDraftItems(visibleShorts)}
            </ul>
          ) : (
            renderPublishedItems(visiblePublishedShorts)
          )}
        </aside>

        {!project ? (
          <section className="hidden">
            Choose a transcribed video to start editing, or open a saved short.
          </section>
        ) : (
          <section
            ref={editorRef}
            className="fixed inset-0 z-[70] flex h-dvh flex-col gap-2 overflow-hidden bg-slate-950 p-2 pt-[max(env(safe-area-inset-top),0.5rem)] pb-[max(env(safe-area-inset-bottom),0.5rem)] sm:gap-3 sm:p-3 lg:pb-3"
          >
            <div className="flex shrink-0 flex-col gap-2 border-b border-slate-800 pb-2 sm:gap-3 sm:pb-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <h3 className="truncate text-base font-bold text-white sm:text-lg">Editing: {project.title}</h3>
                <p className="mt-1 truncate text-xs text-slate-400">{project.status} · {formatTime(currentTime)} · frame {activeSlot?.aspectRatio ?? "9:16"}</p>
              </div>
              <div className="flex w-full shrink-0 gap-2 overflow-x-auto lg:w-auto">
                <button
                  type="button"
                  onClick={() => setProject(null)}
                  className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-slate-700 px-2 text-xs font-semibold text-slate-200 sm:px-4 sm:text-sm lg:flex-none"
                >
                  <span className="sm:hidden">Close</span><span className="hidden sm:inline">Close editor</span>
                </button>
                <button
                  type="button"
                  onClick={undoProjectEdit}
                  disabled={!hasPendingHistory && undoProjects.length === 0}
                  className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-slate-700 px-2 text-xs font-semibold text-slate-200 disabled:opacity-40 sm:px-4 sm:text-sm lg:flex-none"
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={redoProjectEdit}
                  disabled={redoProjects.length === 0}
                  className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-slate-700 px-2 text-xs font-semibold text-slate-200 disabled:opacity-40 sm:px-4 sm:text-sm lg:flex-none"
                >
                  Redo
                </button>
                <button type="button" onClick={saveDraft} disabled={busy} className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-slate-700 px-2 text-xs font-semibold text-white disabled:opacity-50 sm:px-4 sm:text-sm lg:flex-none">
                  <span className="sm:hidden">Save</span><span className="hidden sm:inline">Save draft</span>
                </button>
                <button type="button" onClick={() => publishProject()} disabled={busy} className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-emerald-400 px-2 text-xs font-bold text-slate-950 disabled:opacity-50 sm:px-4 sm:text-sm lg:flex-none">
                  <span className="sm:hidden">{busy ? "…" : project.status === "published" ? "Update" : "Publish"}</span>
                  <span className="hidden sm:inline">{busy ? "Publishing…" : project.status === "published" ? "Update published short" : "Publish to Library"}</span>
                </button>
                {project.source.type === "upload" && project.status === "published" && (
                  <button
                    type="button"
                    onClick={() => publishProject(true)}
                    disabled={busy}
                    className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-emerald-700 px-2 text-xs font-semibold text-emerald-100 disabled:opacity-50 sm:px-4 sm:text-sm lg:flex-none"
                  >
                    {busy ? "Publishing…" : "Publish as new short"}
                  </button>
                )}
                {project.status === "published" && (
                  <button type="button" onClick={() => void unpublishProject()} disabled={busy} className="flex min-h-12 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-amber-800 px-2 text-xs font-semibold text-amber-200 disabled:opacity-50 sm:px-4 sm:text-sm lg:flex-none">
                    Unpublish
                  </button>
                )}
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.82fr)] lg:grid-rows-1 lg:gap-3">
              <div className="flex h-[43dvh] shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60 p-1.5 sm:h-[44dvh] sm:p-2 lg:h-auto lg:min-h-0 lg:shrink">
                <ShortsPlayer
                  project={project}
                  localVideoUrl={localVideoUrl}
                  editable
                  compactPreview
                  onTimeChange={setCurrentTime}
                  seekRequestSeconds={seekRequestSeconds}
                  onCropChange={setKeyframe}
                  onOverlayChange={updateOverlay}
                />
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-slate-800 bg-slate-900/60 p-3 [touch-action:pan-y] sm:p-4 lg:flex-none" style={{ WebkitOverflowScrolling: "touch" }}>
                {savedVersions.length > 0 && (
                  <section className="grid gap-2 rounded-xl border border-slate-700 bg-slate-950/70 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <label className="block text-xs text-slate-300">
                      Saved versions · {savedVersions.length} kept
                      <select
                        value={selectedVersionId}
                        onChange={(event) => setSelectedVersionId(event.target.value)}
                        className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                      >
                        <option value="">Choose a saved version…</option>
                        {savedVersions.map((version) => (
                          <option key={version.id} value={version.id}>
                            {new Date(version.savedAt).toLocaleString()} · {version.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => void restoreSavedVersion()}
                      disabled={busy || !selectedVersionId}
                      className="min-h-12 rounded-lg border border-cyan-800 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-50"
                    >
                      Restore to editor
                    </button>
                  </section>
                )}
                <section className="space-y-2 rounded-xl border border-emerald-900/70 bg-emerald-950/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h4 className="text-sm font-semibold text-emerald-100">Download video file</h4>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        {project.source.type === "youtube"
                          ? "The host captures this composed YouTube preview, including its framing, captions, overlays, B-roll, and music."
                          : "Renders locally in this tab from your authorized upload, including cuts, framing, captions, overlays, B-roll, and music. Keep the screen awake and this tab in the foreground."}
                      </p>
                      {project.source.type === "youtube" && (
                        <p className="mt-1 text-xs text-amber-200">Server capture runs in real time. Output quality depends on the YouTube playback and the capture worker must be online.</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void (project.source.type === "youtube" ? captureYoutubeProject() : exportProject())}
                      disabled={busy || Boolean(captureJob && !["completed", "failed"].includes(captureJob.status))}
                      className="min-h-12 rounded-lg bg-emerald-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"
                    >
                      {project.source.type === "youtube"
                        ? captureJob && !["completed", "failed"].includes(captureJob.status)
                          ? `${captureStatusLabels[captureJob.status]} ${Math.round(captureJob.progress * 100)}%`
                          : "Capture MP4"
                        : exportProgress === null ? "Render export" : `Rendering ${Math.round(exportProgress * 100)}%`}
                    </button>
                  </div>
                  {(exportProgress !== null || (captureJob && !["completed", "failed"].includes(captureJob.status))) && (
                    <div
                      role="progressbar"
                      aria-label="Video export progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round((project.source.type === "youtube" ? captureJob?.progress ?? 0 : exportProgress ?? 0) * 100)}
                      className="h-2 overflow-hidden rounded-full bg-slate-800"
                    >
                      <div
                        className="h-full bg-emerald-400 transition-[width]"
                        style={{
                          width: `${(project.source.type === "youtube" ? captureJob?.progress ?? 0 : exportProgress ?? 0) * 100}%`,
                        }}
                      />
                    </div>
                  )}
                  {captureJob && (
                    <p
                      role={captureJob.status === "failed" ? "alert" : "status"}
                      className={`text-xs ${captureJob.status === "failed" ? "text-rose-200" : "text-slate-300"}`}
                    >
                      {captureJob.status === "failed"
                        ? captureJob.error ?? captureStatusLabels.failed
                        : `${captureStatusLabels[captureJob.status]}${captureJob.status === "completed" ? ". The private download link is refreshed when used." : "…"}`}
                    </p>
                  )}
                  {exportDownloadUrl && (
                    <a
                      href={exportDownloadUrl}
                      download={exportFileName}
                      className="flex min-h-12 w-full items-center justify-center rounded-lg border border-emerald-700 px-4 text-sm font-bold text-emerald-100 sm:w-auto"
                    >
                      Download {exportFileName}
                    </a>
                  )}
                  {captureJob?.downloadUrl && (
                    <a
                      href={captureJob.downloadUrl}
                      className="flex min-h-12 w-full items-center justify-center rounded-lg border border-emerald-700 px-4 text-sm font-bold text-emerald-100 sm:w-auto"
                    >
                      Download {captureJob.fileName}
                    </a>
                  )}
                  <p className="text-[11px] leading-relaxed text-slate-500">
                    {project.source.type === "youtube"
                      ? "Capture records at 30 fps using the selected frame ratio (up to 1280px on the long edge). Keep the worker online; the MP4 is stored in private R2."
                      : "Browser export records in real time at 720p. Short playback cuts are applied; mixed frame ratios are letterboxed to the first framing slot. Some remote media may be blocked by its host&apos;s CORS policy."}
                  </p>
                </section>
                <ShortsTimeline
                  startSeconds={project.startSeconds}
                  endSeconds={project.endSeconds}
                  currentTime={currentTime}
                  items={timelineItems}
                  onSeek={seekTimeline}
                  onRangeChange={updateTimelineRange}
                />
                <details open className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/70 p-3">
                  <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-cyan-100">
                    Clip timing and framing
                  </summary>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm font-medium text-slate-300">
                    Start (seconds)
                    <input
                      type="number"
                      min={sourceVideoBounds?.start ?? 0}
                      max={Math.max(sourceVideoBounds?.start ?? 0, displayedRange.endSeconds - 0.1)}
                      step="0.1"
                      value={project.startSeconds}
                      onChange={(event) => updateRange("startSeconds", event.target.value)}
                      className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white disabled:opacity-50"
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-300">
                    End (seconds)
                    <input
                      type="number"
                      min={project.startSeconds + 0.1}
                      max={sourceVideoBounds?.end}
                      step="0.1"
                      value={project.endSeconds}
                      onChange={(event) => updateRange("endSeconds", event.target.value)}
                      className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white disabled:opacity-50"
                    />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs text-slate-400">
                    Trim start · {formatTime(displayedRange.startSeconds)}
                    <input
                      type="range"
                      min={sourceVideoBounds?.start ?? 0}
                      max={Math.max(
                        sourceVideoBounds?.start ?? 0,
                        Math.min(project.endSeconds - 0.1, sourceVideoBounds?.end ?? project.endSeconds),
                      )}
                      step="0.1"
                      value={displayedRange.startSeconds}
                      onPointerDown={beginRangeDraft}
                      onPointerUp={(event) => commitRangeDraft("startSeconds", event.currentTarget.value)}
                      onPointerCancel={(event) => commitRangeDraft("startSeconds", event.currentTarget.value)}
                      onKeyUp={(event) => commitRangeDraft("startSeconds", event.currentTarget.value)}
                      onBlur={(event) => commitRangeDraft("startSeconds", event.currentTarget.value)}
                      onChange={(event) => changeRangeDraft("startSeconds", event.target.value)}
                      className="min-h-12 w-full accent-cyan-400"
                    />
                  </label>
                  <label className="block text-xs text-slate-400">
                    Trim end · {formatTime(displayedRange.endSeconds)}
                    <input
                      type="range"
                      min={project.startSeconds + 0.1}
                      max={Math.max(project.startSeconds + 0.1, sourceVideoBounds?.end ?? project.endSeconds)}
                      step="0.1"
                      value={displayedRange.endSeconds}
                      onPointerDown={beginRangeDraft}
                      onPointerUp={(event) => commitRangeDraft("endSeconds", event.currentTarget.value)}
                      onPointerCancel={(event) => commitRangeDraft("endSeconds", event.currentTarget.value)}
                      onKeyUp={(event) => commitRangeDraft("endSeconds", event.currentTarget.value)}
                      onBlur={(event) => commitRangeDraft("endSeconds", event.currentTarget.value)}
                      onChange={(event) => changeRangeDraft("endSeconds", event.target.value)}
                      className="min-h-12 w-full accent-cyan-400"
                    />
                  </label>
                </div>
                <p className="text-xs text-slate-400">
                  Clip length: {formatTime(project.endSeconds - project.startSeconds)} · limited by available source video
                </p>
                <p className="text-xs text-slate-500">
                  Sliders cover the full source; use the seconds fields for precise timing.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => framePosition && setKeyframe(currentTime, framePosition.x, framePosition.y, framePosition.zoom, framePosition.fit)}
                    className="min-h-12 rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-200"
                  >
                    Save position here
                  </button>
                  <button type="button" onClick={splitFrameSlot} disabled={busy || project.frameSlots.length >= 100} className="min-h-12 rounded-lg border border-cyan-800 px-4 text-sm font-semibold text-cyan-200 disabled:opacity-50">
                    Split framing slot
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">
                  Dragging saves a position at this time and holds it until you make another crop change. Use the playhead to add a later position.
                </p>
                </details>

              <details className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-cyan-100">
                  Short details and source
                </summary>
                <div className="mt-3 space-y-3">
                <div className="grid items-start gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  {project.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={project.thumbnailUrl}
                      alt="Current short thumbnail"
                      className="aspect-video w-full rounded-lg border border-slate-800 object-cover"
                    />
                  ) : (
                    <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-slate-700 text-xs text-slate-500">
                      No custom thumbnail
                    </div>
                  )}
                  <div className="space-y-2">
                    <h4 className="text-sm font-semibold text-white">Short thumbnail</h4>
                    <p className="text-xs leading-relaxed text-slate-400">
                      Used on the public Shorts card and in link previews when a platform supports them. A wide image works well for link previews.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <label className="flex min-h-12 cursor-pointer items-center rounded-lg border border-cyan-800 px-3 text-sm font-semibold text-cyan-100">
                        {project.thumbnailUrl ? "Replace thumbnail" : "Upload thumbnail"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={busy}
                          onChange={(event) => {
                            void uploadThumbnail(event.target.files?.[0]);
                            event.target.value = "";
                          }}
                          className="sr-only"
                        />
                      </label>
                      {project.thumbnailUrl && (
                        <button
                          type="button"
                          onClick={() => updateProject({ thumbnailUrl: undefined })}
                          disabled={busy}
                          className="min-h-12 rounded-lg border border-slate-700 px-3 text-sm font-semibold text-slate-300 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">PNG, JPEG, or WebP · up to 10 MB</p>
                  </div>
                </div>
                <label className="block text-sm font-medium text-slate-300">
                  Short title
                  <input
                    type="text"
                    maxLength={120}
                    value={project.title}
                    onChange={(event) => updateProject({ title: event.target.value })}
                    className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white"
                  />
                </label>
                <label className="block text-sm font-medium text-slate-300">
                  Description
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={project.description}
                    onChange={(event) => updateProject({ description: event.target.value })}
                    className="mt-2 min-h-24 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-base text-white"
                  />
                </label>
                {selectedVideo && sermonBoundaryDraft && (
                  <div className="space-y-3 rounded-xl border border-amber-900/70 bg-amber-950/15 p-3">
                    <div>
                      <h4 className="text-sm font-semibold text-white">Source video and sermon boundaries</h4>
                      {sourceVideoBounds && (
                        <p className="mt-1 text-xs text-slate-400">
                          Transcript bounds: {formatTime(sourceVideoBounds.start)}–{formatTime(sourceVideoBounds.end)}
                        </p>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-sm text-slate-300">
                        Sermon starts (seconds)
                        <input
                          type="number"
                          min={sourceVideoBounds?.start ?? 0}
                          max={sourceVideoBounds?.end}
                          step="0.1"
                          value={sermonBoundaryDraft.start}
                          onChange={(event) => setSermonBoundaryDrafts((current) => ({
                            ...current,
                            [selectedVideo.videoId]: { ...sermonBoundaryDraft, start: event.target.value },
                          }))}
                          className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                        />
                      </label>
                      <label className="block text-sm text-slate-300">
                        Sermon ends (seconds)
                        <input
                          type="number"
                          min={sourceVideoBounds?.start ?? 0}
                          max={sourceVideoBounds?.end}
                          step="0.1"
                          value={sermonBoundaryDraft.end}
                          onChange={(event) => setSermonBoundaryDrafts((current) => ({
                            ...current,
                            [selectedVideo.videoId]: { ...sermonBoundaryDraft, end: event.target.value },
                          }))}
                          className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const start = sermonBoundaryDraft.start.trim() ? Number(sermonBoundaryDraft.start) : null;
                        const end = sermonBoundaryDraft.end.trim() ? Number(sermonBoundaryDraft.end) : null;
                        if (
                          (start !== null && !Number.isFinite(start))
                          || (end !== null && !Number.isFinite(end))
                        ) {
                          setError("Enter valid numeric sermon times.");
                          return;
                        }
                        void saveSermonBoundaries(selectedVideo, start, end);
                      }}
                      disabled={busy}
                      className="min-h-12 rounded-lg border border-amber-800 px-4 text-sm font-semibold text-amber-100 disabled:opacity-50"
                    >
                      Save sermon boundaries
                    </button>
                  </div>
                )}
                <label className="block text-sm font-medium text-slate-300">
                  Video source
                  <select
                    value={project.source.type}
                    onChange={(event) => {
                      if (event.target.value === "youtube" && project.sourceVideoId) {
                        const video = videos.find((item) => item.videoId === project.sourceVideoId);
                        if (video) updateProject({ source: { type: "youtube", videoId: video.videoId, videoTitle: video.title } });
                      } else if (event.target.value === "upload") {
                        updateProject({ source: { type: "upload", fileName: project.source.type === "upload" ? project.source.fileName : "source.mp4" } });
                      }
                    }}
                    className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white"
                  >
                    <option value="youtube">YouTube embed (best-effort crop)</option>
                    <option value="upload">Authorized MP4/WebM upload (reliable crop)</option>
                  </select>
                </label>
                {project.source.type === "upload" && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <label className="block text-sm font-medium text-slate-300">
                      Original video file
                      <input
                        type="file"
                        accept="video/mp4,video/webm,.mp4,.webm"
                        onChange={(event) => void selectSourceFile(event.target.files?.[0])}
                        className="mt-2 min-h-12 w-full text-base text-slate-300 file:mr-3 file:min-h-12 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:text-sm file:font-semibold file:text-white"
                      />
                    </label>
                    <p className="text-xs leading-relaxed text-slate-400">
                      The file stays in this browser while editing and uploads to public R2 storage only when you publish. Use only footage you own or are authorized to publish.
                    </p>
                    <p className="text-xs text-slate-500">
                      {localFileRef.current?.name ?? (project.source.sourceUrl ? project.source.fileName : "No local source selected")}
                    </p>
                  </div>
                )}
                </div>
              </details>
              <details className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-cyan-100">
                  B-roll and instrumental music
                </summary>
                <div className="mt-3 space-y-4">
                  <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-white">B-roll cutaways</h4>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          Find transcript-matched cutaways with AI or search Pexels directly. Preview each result before adding it to the timeline.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void findWebMedia("broll")}
                          disabled={busy || mediaSearchKind !== null || project.captions.length === 0 || project.brollClips.length >= 10}
                          className="min-h-12 rounded-lg bg-cyan-500 px-4 text-xs font-bold text-slate-950 disabled:opacity-50"
                        >
                          {mediaSearchKind === "broll" ? "Finding web B-roll…" : "Find web B-roll with AI"}
                        </button>
                        <label className="flex min-h-12 cursor-pointer items-center rounded-lg border border-cyan-800 px-3 text-xs font-semibold text-cyan-100">
                          Upload my own
                          <input
                            type="file"
                            accept="video/mp4,video/webm,.mp4,.webm"
                            disabled={busy || project.brollClips.length >= 10}
                            onChange={(event) => {
                              void addBrollClip(event.target.files?.[0]);
                              event.target.value = "";
                            }}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>
                    <label className="block text-xs font-medium text-slate-300">
                      Manual Pexels search
                      <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                        <input
                          type="search"
                          value={manualBrollQuery}
                          onChange={(event) => setManualBrollQuery(event.target.value)}
                          maxLength={120}
                          placeholder="e.g. sunrise over mountains"
                          className="min-h-12 min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void findWebMedia("broll", manualBrollQuery.trim())}
                          disabled={busy || mediaSearchKind !== null || manualBrollQuery.trim().length < 2 || project.brollClips.length >= 10}
                          className="min-h-12 rounded-lg border border-cyan-700 px-4 text-sm font-semibold text-cyan-100 disabled:opacity-50"
                        >
                          Search B-roll
                        </button>
                      </div>
                    </label>
                    {mediaSuggestionsProjectSlug === project.slug && webBrollSuggestions.length > 0 && (
                      <ul className="grid gap-3 sm:grid-cols-2">
                        {webBrollSuggestions.map((suggestion) => (
                          <li key={suggestion.id} className="min-w-0 space-y-3 rounded-lg border border-cyan-900/70 bg-slate-900 p-3">
                            <video
                              src={suggestion.videoUrl}
                              poster={suggestion.previewUrl}
                              muted
                              playsInline
                              controls
                              preload="none"
                              aria-label={`Preview ${suggestion.title}`}
                              className="aspect-video w-full rounded-lg bg-black object-cover"
                            />
                            <div>
                              <p className="text-sm font-semibold text-white">{suggestion.title}</p>
                              <p className="mt-1 text-xs text-cyan-200">
                                Suggested {formatTime(suggestion.startSeconds)}–{formatTime(suggestion.endSeconds)}
                              </p>
                              <p className="mt-1 text-xs leading-relaxed text-slate-300">{suggestion.reason}</p>
                              <p className="mt-1 text-xs text-slate-400">Search: {suggestion.query}</p>
                            </div>
                            <p className="text-xs leading-relaxed text-slate-400">
                              Video by{" "}
                              <a href={suggestion.creatorUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                                {suggestion.creatorName}
                              </a>
                              {" · "}
                              <a href={suggestion.providerPageUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                                Pexels source
                              </a>
                              {" · "}
                              <a href={suggestion.licenseUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                                license
                              </a>
                            </p>
                            <button
                              type="button"
                              onClick={() => addWebBroll(suggestion)}
                              disabled={project.brollClips.length >= 10}
                              className="min-h-12 w-full rounded-lg border border-cyan-700 px-3 text-sm font-semibold text-cyan-100 disabled:opacity-50"
                            >
                              Add to timeline
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {project.brollClips.length === 0 ? (
                      <p className="text-xs text-slate-500">No B-roll clips on the timeline yet. Web results are added only when you choose them.</p>
                    ) : (
                      <ul className="space-y-3">
                        {project.brollClips.map((clip, index) => (
                          <li key={clip.id} className="space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-white">B-roll {index + 1}</p>
                                <p className="truncate text-xs text-slate-400">{clip.fileName} · {formatTime(clip.sourceDurationSeconds)}</p>
                                {clip.creatorName && clip.providerPageUrl && (
                                  <a href={clip.providerPageUrl} target="_blank" rel="noreferrer" className="text-xs text-cyan-300 underline underline-offset-2">
                                    {clip.creatorName} · {clip.provider === "pexels" ? "Pexels" : "Uploaded"}
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => updateProject({
                                  brollClips: project.brollClips.filter((item) => item.id !== clip.id),
                                })}
                                className="min-h-12 min-w-12 rounded-lg border border-rose-900 px-3 text-xs font-semibold text-rose-200"
                              >
                                Remove
                              </button>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="block text-xs text-slate-400">
                                Show from
                                <input
                                  type="number"
                                  min={project.startSeconds}
                                  max={clip.endSeconds - 0.1}
                                  step="0.1"
                                  value={clip.startSeconds}
                                  onChange={(event) => changeBrollRange(clip.id, "startSeconds", event.target.value)}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                                />
                              </label>
                              <label className="block text-xs text-slate-400">
                                Show until
                                <input
                                  type="number"
                                  min={clip.startSeconds + 0.1}
                                  max={Math.min(project.endSeconds, clip.startSeconds + clip.sourceDurationSeconds)}
                                  step="0.1"
                                  value={clip.endSeconds}
                                  onChange={(event) => changeBrollRange(clip.id, "endSeconds", event.target.value)}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                                />
                              </label>
                              <label className="block text-xs text-slate-400 sm:col-span-2">
                                B-roll fit
                                <select
                                  value={clip.fit}
                                  onChange={(event) => updateProject({
                                    brollClips: project.brollClips.map((item) =>
                                      item.id === clip.id ? { ...item, fit: event.target.value as ShortBrollClip["fit"] } : item,
                                    ),
                                  })}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                                >
                                  <option value="cover">Fill the frame</option>
                                  <option value="contain">Show full B-roll frame</option>
                                </select>
                              </label>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-white">Instrumental bed</h4>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          AI searches Jamendo&apos;s commercial single-track catalog for transcript-matched instrumental music. Preview a result and add it to the editable timeline.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void findWebMedia("music")}
                          disabled={busy || mediaSearchKind !== null || project.captions.length === 0 || project.musicTracks.length >= 5}
                          className="min-h-12 rounded-lg bg-violet-400 px-4 text-xs font-bold text-slate-950 disabled:opacity-50"
                        >
                          {mediaSearchKind === "music" ? "Finding instrumental…" : "Find music with AI"}
                        </button>
                        <label className="flex min-h-12 cursor-pointer items-center rounded-lg border border-violet-800 px-3 text-xs font-semibold text-violet-100">
                          Upload my own
                          <input
                            type="file"
                            accept="audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/x-wav,.mp3,.m4a,.aac,.wav"
                            disabled={busy || project.musicTracks.length >= 5}
                            onChange={(event) => {
                              void addMusicTrack(event.target.files?.[0]);
                              event.target.value = "";
                            }}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>
                    {mediaSuggestionsProjectSlug === project.slug && webMusicSuggestions.length > 0 && (
                      <ul className="grid gap-3 sm:grid-cols-2">
                        {webMusicSuggestions.map((suggestion) => (
                          <li key={suggestion.id} className="min-w-0 space-y-3 rounded-lg border border-violet-900/70 bg-slate-900 p-3">
                            <div>
                              <p className="text-sm font-semibold text-white">{suggestion.title}</p>
                              <p className="text-xs text-violet-200">{suggestion.artistName} · {formatTime(suggestion.durationSeconds)}</p>
                              <p className="mt-1 text-xs leading-relaxed text-slate-300">{suggestion.reason}</p>
                              <p className="mt-1 text-xs text-slate-400">Search: {suggestion.query}</p>
                            </div>
                            <audio
                              src={suggestion.audioUrl}
                              controls
                              preload="none"
                              aria-label={`Preview ${suggestion.title} by ${suggestion.artistName}`}
                              className="w-full"
                            />
                            <p className="text-xs leading-relaxed text-slate-400">
                              By{" "}
                              <a href={suggestion.creatorUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                                {suggestion.artistName}
                              </a>
                              {" · "}
                              <a href={suggestion.providerPageUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                                Jamendo track
                              </a>
                              {" · "}
                              <a href={suggestion.licenseUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                                commercial license
                              </a>
                            </p>
                            <button
                              type="button"
                              onClick={() => addWebMusic(suggestion)}
                              disabled={project.musicTracks.length >= 5}
                              className="min-h-12 w-full rounded-lg border border-violet-700 px-3 text-sm font-semibold text-violet-100 disabled:opacity-50"
                            >
                              Add to timeline
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const duration = Math.min(suggestion.durationSeconds, project.endSeconds - project.startSeconds);
                                const track = ShortMusicTrackSchema.parse({
                                  id: crypto.randomUUID(),
                                  fileName: suggestion.title,
                                  audioUrl: suggestion.audioUrl,
                                  sourceDurationSeconds: suggestion.durationSeconds,
                                  startSeconds: project.startSeconds,
                                  endSeconds: project.startSeconds + duration,
                                  volume: 0.12,
                                  fadeInSeconds: Math.min(1, duration / 2),
                                  fadeOutSeconds: Math.min(2, duration / 2),
                                  duckUnderSpeech: true,
                                  duckVolume: 0.15,
                                  provider: "jamendo",
                                  providerPageUrl: suggestion.providerPageUrl,
                                  creatorName: suggestion.artistName,
                                  creatorUrl: suggestion.creatorUrl,
                                  licenseName: suggestion.licenseName,
                                  licenseUrl: suggestion.licenseUrl,
                                  commercialLicenseConfirmed: false,
                                });
                                void saveMusicFavorite(track);
                              }}
                              disabled={busy || musicFavorites.some((item) => item.audioUrl === suggestion.audioUrl)}
                              className="min-h-12 w-full rounded-lg border border-emerald-800 px-3 text-sm font-semibold text-emerald-100 disabled:opacity-50"
                            >
                              {musicFavorites.some((item) => item.audioUrl === suggestion.audioUrl)
                                ? "Saved to music library"
                                : "Save sound for reuse"}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <section className="space-y-3 rounded-lg border border-violet-900/70 bg-violet-950/10 p-3">
                      <div>
                        <h5 className="text-sm font-semibold text-violet-100">Reusable music library</h5>
                        <p className="mt-1 text-xs text-slate-400">Save sounds once, then add them to any short from your library.</p>
                      </div>
                      {musicFavorites.length === 0 ? (
                        <p className="text-xs text-slate-500">No saved sounds yet. Save a search result or timeline track to reuse it.</p>
                      ) : (
                        <ul className="space-y-2">
                          {musicFavorites.map((favorite) => (
                            <li key={favorite.id} className="space-y-2 rounded-lg border border-slate-800 bg-slate-900 p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold text-white">{favorite.fileName}</p>
                                  <p className="text-xs text-slate-400">
                                    {favorite.creatorName ? `${favorite.creatorName} · ` : ""}
                                    {favorite.provider === "jamendo" ? "Jamendo" : "Uploaded"} · {formatTime(favorite.sourceDurationSeconds)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void removeMusicFavorite(favorite.id)}
                                  disabled={busy}
                                  className="min-h-12 min-w-12 rounded-lg border border-rose-900 px-3 text-xs font-semibold text-rose-200 disabled:opacity-50"
                                >
                                  Remove
                                </button>
                              </div>
                              <audio src={favorite.audioUrl} controls preload="none" aria-label={`Preview saved sound ${favorite.fileName}`} className="w-full" />
                              <button
                                type="button"
                                onClick={() => addSavedMusicFavorite(favorite)}
                                disabled={busy || project.musicTracks.length >= 5}
                                className="min-h-12 w-full rounded-lg border border-violet-700 px-3 text-sm font-semibold text-violet-100 disabled:opacity-50"
                              >
                                Add saved sound to timeline
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                    {project.musicTracks.length === 0 ? (
                      <p className="text-xs text-slate-500">No instrumental tracks on the timeline yet.</p>
                    ) : (
                      <ul className="space-y-3">
                        {project.musicTracks.map((track, index) => (
                          <li key={track.id} className="space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-white">Instrumental {index + 1}</p>
                                <p className="truncate text-xs text-slate-400">{track.fileName} · {formatTime(track.sourceDurationSeconds)}</p>
                                {track.creatorName && track.providerPageUrl && (
                                  <a href={track.providerPageUrl} target="_blank" rel="noreferrer" className="text-xs text-violet-300 underline underline-offset-2">
                                    {track.creatorName} · {track.provider === "jamendo" ? "Jamendo" : "Uploaded"}
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => updateProject({
                                  musicTracks: project.musicTracks.filter((item) => item.id !== track.id),
                                })}
                                className="min-h-12 min-w-12 rounded-lg border border-rose-900 px-3 text-xs font-semibold text-rose-200"
                              >
                                Remove
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => void saveMusicFavorite(track)}
                              disabled={busy || musicFavorites.some((item) => item.audioUrl === track.audioUrl)}
                              className="min-h-12 w-full rounded-lg border border-emerald-800 px-3 text-sm font-semibold text-emerald-100 disabled:opacity-50"
                            >
                              {musicFavorites.some((item) => item.audioUrl === track.audioUrl)
                                ? "Saved to reusable music library"
                                : "Save sound for reuse"}
                            </button>
                            {track.provider === "jamendo" && (
                              <>
                                {!track.commercialLicenseConfirmed && (
                                  <p className="text-xs leading-relaxed text-amber-200">
                                    Publishing is blocked until you obtain the Jamendo commercial license and confirm it below.
                                  </p>
                                )}
                                <label className="flex min-h-12 items-center gap-3 rounded-lg border border-amber-900/70 bg-amber-950/20 px-3 text-xs leading-relaxed text-amber-100">
                                  <input
                                    type="checkbox"
                                    checked={track.commercialLicenseConfirmed}
                                    onChange={(event) => updateMusicTrack(track.id, {
                                      commercialLicenseConfirmed: event.target.checked,
                                    })}
                                    className="min-h-12 min-w-12 accent-amber-400"
                                  />
                                  I have obtained the Jamendo commercial license for public use of this track.
                                </label>
                              </>
                            )}
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="block text-xs text-slate-400">
                                Start at
                                <input
                                  type="number"
                                  min={project.startSeconds}
                                  max={track.endSeconds - 0.1}
                                  step="0.1"
                                  value={track.startSeconds}
                                  onChange={(event) => changeMusicRange(track.id, "startSeconds", event.target.value)}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                                />
                              </label>
                              <label className="block text-xs text-slate-400">
                                End at
                                <input
                                  type="number"
                                  min={track.startSeconds + 0.1}
                                  max={Math.min(project.endSeconds, track.startSeconds + track.sourceDurationSeconds)}
                                  step="0.1"
                                  value={track.endSeconds}
                                  onChange={(event) => changeMusicRange(track.id, "endSeconds", event.target.value)}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 text-base text-white"
                                />
                              </label>
                            </div>
                            <label className="block text-xs text-slate-400">
                              Music level · {Math.round(track.volume * 100)}%
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.01"
                                value={track.volume}
                                onChange={(event) => updateMusicTrack(track.id, { volume: Number(event.target.value) })}
                                className="min-h-12 w-full accent-violet-400"
                              />
                            </label>
                            <label className="flex min-h-12 items-center gap-3 rounded-lg border border-violet-900/70 bg-violet-950/20 px-3 text-xs text-violet-100">
                              <input
                                type="checkbox"
                                checked={track.duckUnderSpeech}
                                onChange={(event) => updateMusicTrack(track.id, {
                                  duckUnderSpeech: event.target.checked,
                                })}
                                className="min-h-12 min-w-12 accent-violet-400"
                              />
                              Duck this music under transcript speech
                            </label>
                            {track.duckUnderSpeech && (
                              <label className="block text-xs text-slate-400">
                                Music under speech · {Math.round(track.duckVolume * 100)}% of track level
                                <input
                                  type="range"
                                  min="0"
                                  max="1"
                                  step="0.05"
                                  value={track.duckVolume}
                                  onChange={(event) => updateMusicTrack(track.id, {
                                    duckVolume: Number(event.target.value),
                                  })}
                                  className="min-h-12 w-full accent-violet-400"
                                />
                              </label>
                            )}
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="block text-xs text-slate-400">
                                Fade in · {track.fadeInSeconds.toFixed(1)} sec
                                <input
                                  type="range"
                                  min="0"
                                  max={Math.min(10, (track.endSeconds - track.startSeconds) / 2)}
                                  step="0.1"
                                  value={Math.min(track.fadeInSeconds, (track.endSeconds - track.startSeconds) / 2)}
                                  onChange={(event) => updateMusicTrack(track.id, { fadeInSeconds: Number(event.target.value) })}
                                  className="min-h-12 w-full accent-violet-400"
                                />
                              </label>
                              <label className="block text-xs text-slate-400">
                                Fade out · {track.fadeOutSeconds.toFixed(1)} sec
                                <input
                                  type="range"
                                  min="0"
                                  max={Math.min(10, (track.endSeconds - track.startSeconds) / 2)}
                                  step="0.1"
                                  value={Math.min(track.fadeOutSeconds, (track.endSeconds - track.startSeconds) / 2)}
                                  onChange={(event) => updateMusicTrack(track.id, { fadeOutSeconds: Number(event.target.value) })}
                                  className="min-h-12 w-full accent-violet-400"
                                />
                              </label>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <p className="text-xs leading-relaxed text-amber-200">
                    Web B-roll and music stream from their providers rather than being copied into storage. Jamendo search requires API approval; publishing Jamendo music requires a confirmed commercial track license. A downloadable, merged video still requires an authorized source upload.
                  </p>
                </div>
              </details>
              <details open className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-cyan-100">
                  Framing and crop
                </summary>
                {activeSlot && framePosition && (
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <h4 className="text-sm font-semibold text-white">Current framing slot</h4>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-sm text-slate-300">
                        Aspect ratio
                        <select
                          value={activeSlot.aspectRatio}
                          onChange={(event) => {
                            const frameSlots = project.frameSlots.map((slot, index) =>
                              index === activeSlotIndex
                                ? { ...slot, aspectRatio: event.target.value as ShortFrameSlot["aspectRatio"] }
                                : slot,
                            );
                            updateProject({ frameSlots });
                          }}
                          className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                        >
                          <option value="9:16">9:16 vertical</option>
                          <option value="4:5">4:5 portrait</option>
                          <option value="1:1">1:1 square</option>
                          <option value="16:9">16:9 landscape</option>
                        </select>
                      </label>
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm text-slate-300">Video fit inside this frame</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-pressed={framePosition.fit === "contain"}
                          onClick={() => setKeyframe(currentTime, framePosition.x, framePosition.y, framePosition.zoom, "contain", true)}
                          className={`min-h-12 rounded-lg border px-3 text-sm font-semibold ${
                            framePosition.fit === "contain"
                              ? "border-cyan-400 bg-cyan-950 text-cyan-100"
                              : "border-slate-700 text-slate-300"
                          }`}
                        >
                          Show full 16:9
                        </button>
                        <button
                          type="button"
                          aria-pressed={framePosition.fit === "cover"}
                          onClick={() => setKeyframe(currentTime, framePosition.x, framePosition.y, framePosition.zoom, "cover", true)}
                          className={`min-h-12 rounded-lg border px-3 text-sm font-semibold ${
                            framePosition.fit === "cover"
                              ? "border-cyan-400 bg-cyan-950 text-cyan-100"
                              : "border-slate-700 text-slate-300"
                          }`}
                        >
                          Fill 9:16
                        </button>
                        <button
                          type="button"
                          onClick={() => setKeyframe(currentTime, 50, 50, 1, framePosition.fit)}
                          className="min-h-12 rounded-lg border border-slate-700 px-3 text-sm font-semibold text-slate-300"
                        >
                          Reset position
                        </button>
                      </div>
                      <p className="text-xs text-slate-500">
                        Fit changes are saved at the playhead and remain until another framing change.
                      </p>
                    </div>
                    {framePosition.fit === "contain" && (
                      <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-2 sm:items-end">
                        <label className="block text-sm text-slate-300">
                          Background fill
                          <select
                            value={activeSlot.backgroundMode}
                            onChange={(event) => updateFrameBackground({
                              backgroundMode: event.target.value as ShortFrameSlot["backgroundMode"],
                            })}
                            className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                          >
                            <option value="blur">Blurred video background</option>
                            <option value="color">Solid color</option>
                          </select>
                        </label>
                        {activeSlot.backgroundMode === "color" && (
                          <label className="flex min-h-12 items-center justify-between gap-3 text-sm text-slate-300">
                            Background color
                            <span className="flex items-center gap-2">
                              <input
                                type="color"
                                value={activeSlot.backgroundColor}
                                onChange={(event) => updateFrameBackground({ backgroundColor: event.target.value })}
                                className="min-h-12 min-w-12 cursor-pointer rounded-lg border border-slate-700 bg-slate-900 p-1"
                                aria-label="Choose background color"
                              />
                              <span className="font-mono text-xs text-slate-400">{activeSlot.backgroundColor}</span>
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                    {(["x", "y", "zoom"] as const).map((axis) => (
                      <label key={axis} className="block text-sm text-slate-300">
                        {axis === "x" ? "Horizontal position" : axis === "y" ? "Vertical position" : "Scale video in frame"} · {axis === "zoom" ? `${framePosition[axis].toFixed(2)}×` : `${Math.round(framePosition[axis])}%`}
                        <input
                          type="range"
                          min={axis === "zoom" ? 1 : 0}
                          max={axis === "zoom" ? 3 : 100}
                          step={axis === "zoom" ? 0.05 : 1}
                          value={framePosition[axis]}
                          onChange={(event) => setKeyframe(
                            currentTime,
                            axis === "x" ? Number(event.target.value) : framePosition.x,
                            axis === "y" ? Number(event.target.value) : framePosition.y,
                            axis === "zoom" ? Number(event.target.value) : framePosition.zoom,
                          )}
                          className="mt-1 min-h-12 w-full accent-cyan-400"
                        />
                      </label>
                    ))}
                    <p className="text-xs text-slate-500">
                      {activeSlot.keyframes.length} keyframe{activeSlot.keyframes.length === 1 ? "" : "s"} · slot {formatTime(activeSlot.startSeconds)}–{formatTime(activeSlot.endSeconds)}
                    </p>
                  </div>
                )}
              </details>
              <details className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-cyan-100">
                  Captions
                </summary>
                <div className="mt-3">
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-white">Subtitles</h4>
                    <label className="flex min-h-12 items-center gap-2 text-sm text-slate-300">
                      <input type="checkbox" checked={project.captionsEnabled} onChange={(event) => updateProject({ captionsEnabled: event.target.checked })} className="h-5 w-5 accent-cyan-400" />
                      Show captions
                    </label>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm text-slate-300">
                      Position
                      <select value={project.captionPosition} onChange={(event) => updateProject({ captionPosition: event.target.value as ShortProject["captionPosition"] })} className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white">
                        <option value="bottom">Bottom</option><option value="middle">Middle</option><option value="top">Top</option>
                      </select>
                    </label>
                    <label className="block text-sm text-slate-300">
                      Caption style
                      <select value={project.captionStyle} onChange={(event) => updateProject({ captionStyle: event.target.value as ShortProject["captionStyle"] })} className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white">
                        <option value="bold-box">Bold box</option>
                        <option value="clean">Clean</option>
                        <option value="outline">Outlined</option>
                        <option value="pill">Pill</option>
                        <option value="minimal">Minimal</option>
                      </select>
                    </label>
                    <label className="block text-sm text-slate-300">
                      Font
                      <select value={project.captionFontFamily} onChange={(event) => updateProject({ captionFontFamily: event.target.value as ShortProject["captionFontFamily"] })} className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white">
                        <option value="sans">Modern sans</option>
                        <option value="condensed">Condensed</option>
                        <option value="rounded">Rounded</option>
                        <option value="serif">Serif</option>
                      </select>
                    </label>
                    <label className="block text-sm text-slate-300">
                      Text color
                      <input
                        type="color"
                        value={project.captionTextColor}
                        onChange={(event) => updateProject({ captionTextColor: event.target.value })}
                        className="mt-2 h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-1"
                      />
                    </label>
                    {["bold-box", "pill"].includes(project.captionStyle) && (
                      <>
                        <label className="block text-sm text-slate-300">
                          Background fill
                          <select
                            value={project.captionBackgroundColor === "transparent" ? "transparent" : "color"}
                            onChange={(event) => updateProject({
                              captionBackgroundColor: event.target.value === "transparent"
                                ? "transparent"
                                : project.captionBackgroundColor === "transparent" ? "#000000" : project.captionBackgroundColor,
                            })}
                            className="mt-2 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                          >
                            <option value="color">Solid color</option>
                            <option value="transparent">No fill</option>
                          </select>
                        </label>
                        {project.captionBackgroundColor !== "transparent" && (
                          <label className="block text-sm text-slate-300">
                            Background color
                            <input
                              type="color"
                              value={project.captionBackgroundColor}
                              onChange={(event) => updateProject({ captionBackgroundColor: event.target.value })}
                              className="mt-2 h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-1"
                            />
                          </label>
                        )}
                      </>
                    )}
                  </div>
                  <label className="block text-sm text-slate-300">
                    Font size · {Math.round(((project.captionFontSize ?? (
                      project.captionSize === "small" ? 4.4 : project.captionSize === "large" ? 6.2 : 5.2
                    )) / 5.2) * 100)}%
                    <input
                      type="range"
                      min="3.5"
                      max="8"
                      step="0.1"
                      value={project.captionFontSize ?? (
                        project.captionSize === "small" ? 4.4 : project.captionSize === "large" ? 6.2 : 5.2
                      )}
                      onChange={(event) => updateProject({ captionFontSize: Number(event.target.value) })}
                      aria-label="Subtitle font size"
                      className="min-h-12 w-full accent-cyan-400"
                    />
                  </label>
                  {["bold-box", "pill"].includes(project.captionStyle) && project.captionBackgroundColor !== "transparent" && (
                    <label className="block text-sm text-slate-300">
                      Background opacity · {Math.round(project.captionBackgroundOpacity * 100)}%
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={project.captionBackgroundOpacity}
                        onChange={(event) => updateProject({ captionBackgroundOpacity: Number(event.target.value) })}
                        className="min-h-12 w-full accent-cyan-400"
                      />
                    </label>
                  )}
                  <p className="text-xs leading-relaxed text-slate-500">
                    Long transcript timestamps are split into timed phrases. Captions are capped at two lines on screen. Background controls apply to Bold box and Pill styles.
                  </p>
                  <div className="space-y-2 rounded-lg border border-amber-900/70 bg-amber-950/20 p-3">
                    <p className="text-xs leading-relaxed text-amber-100">
                      {project.source.type === "youtube"
                        ? "YouTube link projects use text-only caption edits to avoid playback buffering. Upload the authorized source video to enable word and pause cuts."
                        : "Tap a transcript word to remove its video moment. Tap the struck-through word again to restore it. This text-to-edit path is available only for uploaded videos."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void alignTranscriptToSource()}
                      disabled={busy || project.source.type !== "upload" || project.captions.length === 0}
                      className="min-h-12 w-full rounded-lg border border-amber-700 px-3 text-sm font-semibold text-amber-100 disabled:opacity-50 sm:w-auto"
                    >
                      {busy ? "Aligning source…" : "Align words to uploaded source"}
                    </button>
                    {project.wordTimings.length > 0 && (
                      <p className="text-xs text-emerald-200">
                        {project.wordTimings.length} words have precise source timing. YouTube-only edits keep estimated timing.
                      </p>
                    )}
                  </div>
                  <section className="space-y-3 rounded-lg border border-cyan-900/70 bg-cyan-950/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-cyan-100">AI transcript cleanup</h4>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          AI flags obvious filler words; long pauses are detected from timestamp gaps. Review and apply suggestions one at a time.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void findCleanupSuggestions()}
                        disabled={busy || project.captions.length === 0 || project.source.type !== "upload"}
                        className="min-h-12 rounded-lg border border-cyan-700 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-50"
                      >
                        {busy ? "Reviewing…" : "Find cleanup suggestions (source upload)"}
                      </button>
                    </div>
                    {(cleanupSuggestions.length > 0 || pauseSuggestions.length > 0) && (
                      <ul className="space-y-2">
                        {cleanupSuggestions.map((suggestion) => (
                          <li key={`${suggestion.segmentIndex}-${suggestion.wordIndex}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                            <p className="min-w-0 flex-1 text-xs text-slate-200">
                              Remove “{suggestion.wordText}” · {suggestion.reason}
                            </p>
                            <button
                              type="button"
                              onClick={() => applyCleanupSuggestion(suggestion)}
                              disabled={busy}
                              className="min-h-12 rounded-lg border border-cyan-700 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-50"
                            >
                              {project.source.type === "youtube" ? "Edit caption" : "Apply word cut"}
                            </button>
                          </li>
                        ))}
                        {pauseSuggestions.map((suggestion) => (
                          <li key={suggestion.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                            <p className="min-w-0 flex-1 text-xs text-slate-200">
                              Trim long pause · {formatTime(suggestion.startSeconds)}–{formatTime(suggestion.endSeconds)}
                            </p>
                            <button
                              type="button"
                              onClick={() => applyPauseSuggestion(suggestion)}
                              disabled={busy}
                              className="min-h-12 rounded-lg border border-orange-700 px-3 text-xs font-semibold text-orange-100 disabled:opacity-50"
                            >
                              Apply pause trim
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {project.pauseCuts.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-orange-100">Applied pause trims</p>
                        {project.pauseCuts.map((cut) => (
                          <div key={cut.id} className="flex min-h-12 items-center justify-between gap-2 rounded-lg border border-orange-900/70 px-2">
                            <span className="text-xs text-slate-300">{formatTime(cut.startSeconds)}–{formatTime(cut.endSeconds)}</span>
                            <button
                              type="button"
                              onClick={() => removePauseCut(cut.id)}
                              className="min-h-12 min-w-12 rounded-lg border border-rose-900 px-2 text-xs font-semibold text-rose-100"
                            >
                              Restore
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                  {project.captions.length === 0 ? (
                    <p className="text-xs text-slate-400">No transcript captions fall inside this clip range.</p>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {project.captions.map((caption, index) => (
                        <div key={`${caption.startSeconds}-${index}`} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                          {formatTime(caption.startSeconds)}–{formatTime(caption.endSeconds)}
                          <div className="flex flex-wrap gap-1">
                            {getTranscriptWords(caption.text).map((word) => {
                              if (project.source.type === "youtube") {
                                return (
                                  <span
                                    key={`${word.index}-${word.text}`}
                                    className="rounded px-1 text-sm font-medium text-slate-100"
                                  >
                                    {word.text}
                                  </span>
                                );
                              }
                              const cut = project.transcriptCuts.find((item) =>
                                item.segmentIndex === index && item.wordIndex === word.index,
                              );
                              return (
                                <button
                                  key={`${word.index}-${word.text}`}
                                  type="button"
                                  onClick={() => toggleTranscriptWord(index, word.index)}
                                  aria-pressed={Boolean(cut)}
                                  aria-label={cut
                                    ? `Restore removed word ${word.text}`
                                    : `Remove word ${word.text} from video`}
                                  className={`min-h-12 rounded-lg border px-2 text-sm font-medium ${
                                    cut
                                      ? "border-rose-700 bg-rose-950/60 text-rose-200 line-through"
                                      : "border-slate-700 bg-slate-900 text-slate-100"
                                  }`}
                                >
                                  {word.text}
                                </button>
                              );
                            })}
                          </div>
                          {project.source.type === "youtube" && (
                            <label className="block text-xs text-slate-400">
                              Caption text
                              <textarea
                                rows={2}
                                maxLength={2000}
                                value={captionDrafts[index] ?? caption.text}
                                onChange={(event) => setCaptionDrafts((current) => ({
                                  ...current,
                                  [index]: event.target.value,
                                }))}
                                onBlur={() => commitCaptionDraft(index)}
                                className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-base text-white"
                              />
                            </label>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                </div>
              </details>
              <details className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
                <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-cyan-100">
                  Frames and overlays
                </summary>
                <div className="mt-3">
                <div className="space-y-3 rounded-xl border border-fuchsia-900/70 bg-fuchsia-950/10 p-3">
                  <div>
                    <h4 className="text-sm font-semibold text-white">Frames and overlay layers</h4>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      Add text, an image/logo, or a transparent PNG frame. Set each layer’s timing and position in the short.
                    </p>
                  </div>
                  <section className="space-y-3 rounded-xl border border-cyan-900/70 bg-cyan-950/10 p-3">
                    <div>
                      <h5 className="text-sm font-semibold text-cyan-100">Reusable appearance presets</h5>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        Set your subtitle style and frame, add and position a logo, then save them together to apply to future shorts.
                      </p>
                    </div>
                    <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
                      <label className="block text-xs text-slate-300">
                        Preset name
                        <input
                          type="text"
                          maxLength={80}
                          value={appearancePresetName}
                          onChange={(event) => setAppearancePresetName(event.target.value)}
                          placeholder="e.g. Ministry brand"
                          className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                        />
                      </label>
                      <label className="block text-xs text-slate-300">
                        Logo to include
                        <select
                          value={appearanceLogoOverlayId === "none"
                            ? "none"
                            : project.overlays.some((overlay) => overlay.id === appearanceLogoOverlayId)
                              ? appearanceLogoOverlayId
                              : project.overlays.find((overlay) => overlay.type === "image")?.id ?? "none"}
                          onChange={(event) => setAppearanceLogoOverlayId(event.target.value)}
                          className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                        >
                          <option value="none">No logo</option>
                          {project.overlays.filter((overlay) => overlay.type === "image" && overlay.imageUrl).map((overlay, index) => (
                            <option key={overlay.id} value={overlay.id}>
                              {imageAssets.find((asset) => asset.imageUrl === overlay.imageUrl)?.fileName ?? `Image/logo ${index + 1}`}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => void saveAppearancePreset()}
                        disabled={busy || !appearancePresetName.trim() || appearancePresets.length >= 20}
                        className="min-h-12 rounded-lg bg-cyan-500 px-4 text-sm font-bold text-slate-950 disabled:opacity-50"
                      >
                        Save current look
                      </button>
                    </div>
                    {appearancePresets.length > 0 && (
                      <ul className="grid gap-2 lg:grid-cols-2">
                        {appearancePresets.map((preset) => (
                          <li key={preset.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-3">
                            <div>
                              <p className="text-sm font-semibold text-white">{preset.name}</p>
                              <p className="text-xs text-slate-400">
                                {preset.aspectRatio} · subtitles {preset.captionsEnabled ? "on" : "off"} · {preset.logo ? "logo included" : "no logo"}
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => applyAppearancePreset(preset)}
                                disabled={busy}
                                className="min-h-12 rounded-lg border border-cyan-700 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-50"
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeAppearancePreset(preset.id)}
                                disabled={busy}
                                className="min-h-12 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 disabled:opacity-50"
                              >
                                Remove
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <section className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h5 className="text-sm font-semibold text-white">Reusable image library</h5>
                        <p className="text-xs text-slate-400">Uploaded logos and frames are saved here for other shorts.</p>
                      </div>
                      <span className="text-xs text-slate-500">{imageAssets.length}/200 saved</span>
                    </div>
                    {imageAssets.length === 0 ? (
                      <p className="text-xs text-slate-500">Upload an image or transparent frame to add it to your library.</p>
                    ) : (
                      <ul className="grid gap-2 lg:grid-cols-2">
                        {imageAssets.map((image) => (
                          <li key={image.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2">
                            <span className="min-w-0 flex-1 truncate text-sm text-slate-200">{image.fileName}</span>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => addSavedImageToProject(image)}
                                disabled={busy || project.overlays.length >= 20}
                                className="min-h-12 rounded-lg border border-fuchsia-800 px-3 text-xs font-semibold text-fuchsia-100 disabled:opacity-50"
                              >
                                Add to short
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeSavedImage(image.id)}
                                disabled={busy}
                                className="min-h-12 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 disabled:opacity-50"
                              >
                                Remove
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={addTextOverlay}
                      disabled={busy || project.overlays.length >= 20}
                      className="min-h-12 rounded-lg border border-fuchsia-800 px-3 text-xs font-semibold text-fuchsia-100 disabled:opacity-50"
                    >
                      Add text overlay
                    </button>
                    <label className="flex min-h-12 cursor-pointer items-center rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200">
                      Add image/logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={busy || project.overlays.length >= 20}
                        onChange={(event) => {
                          void uploadOverlay(event.target.files?.[0], "image");
                          event.target.value = "";
                        }}
                        className="sr-only"
                      />
                    </label>
                    <label className="flex min-h-12 cursor-pointer items-center rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200">
                      Add transparent frame
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        disabled={busy || project.overlays.length >= 20}
                        onChange={(event) => {
                          void uploadOverlay(event.target.files?.[0], "frame");
                          event.target.value = "";
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <label className="block text-xs text-slate-400">
                    Describe a modern overlay preset
                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={overlayBrief}
                      onChange={(event) => setOverlayBrief(event.target.value)}
                      placeholder="e.g. refined charcoal and gold sermon title, minimal lower-third, subtle corner frame"
                      className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-3 text-base text-white placeholder:text-slate-500"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void generateOverlayPreset()}
                    disabled={busy || !overlayBrief.trim() || overlayPresets.length >= 20}
                    className="min-h-12 rounded-lg bg-fuchsia-500 px-4 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {busy ? "Generating overlay preset…" : "Generate & apply AI preset"}
                  </button>
                  {overlayPresets.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-300">Reusable presets · {overlayPresets.length}/20</p>
                      <ul className="grid gap-2 sm:grid-cols-2">
                        {overlayPresets.map((preset) => (
                          <li key={preset.id} className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                            <h5 className="text-sm font-semibold text-white">{preset.name}</h5>
                            <p className="mt-1 text-xs leading-relaxed text-slate-400">{preset.description}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => applyOverlayPreset(preset)}
                                disabled={busy || project.overlays.length + preset.layers.length > 20}
                                className="min-h-12 rounded-lg border border-fuchsia-700 px-3 text-xs font-semibold text-fuchsia-100 disabled:opacity-50"
                              >
                                Apply preset
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeOverlayPreset(preset.id)}
                                disabled={busy}
                                className="min-h-12 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-300 disabled:opacity-50"
                              >
                                Remove preset
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {project.overlays.length === 0 ? (
                    <p className="text-xs text-slate-500">No overlays added yet. Image uploads are stored for use in published shorts.</p>
                  ) : (
                    <ul className="space-y-3">
                      {project.overlays.map((overlay, index) => (
                        <li key={overlay.id} className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold uppercase text-slate-200">
                              {overlay.type === "frame" ? "Frame" : overlay.type === "image" ? "Image / logo" : "Text"} {index + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateProject({
                                overlays: project.overlays.filter((item) => item.id !== overlay.id),
                              })}
                              className="min-h-12 min-w-12 rounded-lg border border-rose-900 px-3 text-xs font-semibold text-rose-200"
                            >
                              Remove
                            </button>
                          </div>
                          <div className="space-y-2">
                            <p className="text-xs text-slate-400">
                              Layer order · {overlay.zIndex < 50 ? "behind subtitles" : "in front of subtitles"}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => updateOverlay(overlay.id, { zIndex: 0 })}
                                disabled={overlay.zIndex === 0}
                                className="min-h-12 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200 disabled:opacity-40"
                              >
                                Send to back
                              </button>
                              <button
                                type="button"
                                onClick={() => updateOverlay(overlay.id, { zIndex: 40 })}
                                disabled={overlay.zIndex === 40}
                                className="min-h-12 rounded-lg border border-cyan-900 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-40"
                              >
                                Behind subtitles
                              </button>
                              <button
                                type="button"
                                onClick={() => updateOverlay(overlay.id, { zIndex: Math.min(100, overlay.zIndex + 5) })}
                                disabled={overlay.zIndex === 100}
                                className="min-h-12 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200 disabled:opacity-40"
                              >
                                Bring forward
                              </button>
                              <button
                                type="button"
                                onClick={() => updateOverlay(overlay.id, { zIndex: 100 })}
                                disabled={overlay.zIndex === 100}
                                className="min-h-12 rounded-lg border border-cyan-900 px-3 text-xs font-semibold text-cyan-100 disabled:opacity-40"
                              >
                                Above subtitles
                              </button>
                            </div>
                          </div>
                          {overlay.type === "text" && (
                            <>
                              <textarea
                                rows={2}
                                maxLength={300}
                                value={overlay.text ?? ""}
                                onChange={(event) => updateOverlay(overlay.id, { text: event.target.value })}
                                aria-label={`Overlay ${index + 1} text`}
                                className="min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-base text-white"
                              />
                              <div className="grid gap-3 sm:grid-cols-3">
                                <label className="text-xs text-slate-400">
                                  Text color
                                  <input
                                    type="color"
                                    value={overlay.textColor}
                                    onChange={(event) => updateOverlay(overlay.id, { textColor: event.target.value })}
                                    className="mt-1 h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-1"
                                  />
                                </label>
                                <label className="text-xs text-slate-400">
                                  Color fill
                                  <select
                                    value={overlay.backgroundColor === "transparent" ? "transparent" : "solid"}
                                    onChange={(event) => updateOverlay(overlay.id, {
                                      backgroundColor: event.target.value === "transparent"
                                        ? "transparent"
                                        : overlay.backgroundColor === "transparent" ? "#111827" : overlay.backgroundColor,
                                    })}
                                    className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                                  >
                                    <option value="solid">Solid color</option>
                                    <option value="transparent">No fill</option>
                                  </select>
                                </label>
                                <label className="text-xs text-slate-400">
                                  Font size
                                  <input
                                    type="number"
                                    min="8"
                                    max="96"
                                    value={overlay.fontSize}
                                    onChange={(event) => {
                                      const size = Number(event.target.value);
                                      if (Number.isFinite(size)) updateOverlay(overlay.id, { fontSize: Math.max(8, Math.min(96, size)) });
                                    }}
                                    className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                                  />
                                </label>
                                {overlay.backgroundColor !== "transparent" && (
                                  <label className="text-xs text-slate-400">
                                    Fill color
                                    <input
                                      type="color"
                                      value={overlay.backgroundColor}
                                      onChange={(event) => updateOverlay(overlay.id, { backgroundColor: event.target.value })}
                                      className="mt-1 h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-1"
                                    />
                                  </label>
                                )}
                              </div>
                            </>
                          )}
                          {overlay.type === "frame" && !overlay.imageUrl && (
                            <label className="block text-xs text-slate-400">
                              Frame style
                              <select
                                value={overlay.frameStyle ?? "outline"}
                                onChange={(event) => updateOverlay(overlay.id, {
                                  frameStyle: event.target.value as ShortOverlay["frameStyle"],
                                })}
                                className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                              >
                                <option value="outline">Fine outline</option>
                                <option value="corner-brackets">Corner brackets</option>
                                <option value="neon">Soft neon</option>
                              </select>
                            </label>
                          )}
                          {overlay.type === "image" && overlay.imageUrl && (
                            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                              <p className="text-xs leading-relaxed text-slate-400">
                                Drag the image in the preview to position it, or drag its bottom-right handle to resize.
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => setImageOverlayPlacement(overlay.id, "intro")}
                                  className="min-h-12 rounded-lg border border-fuchsia-800 px-3 text-xs font-semibold text-fuchsia-100"
                                >
                                  Use as intro (up to 3 sec)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setImageOverlayPlacement(overlay.id, "outro")}
                                  className="min-h-12 rounded-lg border border-fuchsia-800 px-3 text-xs font-semibold text-fuchsia-100"
                                >
                                  Use as ending (up to 3 sec)
                                </button>
                              </div>
                              <label className="block text-xs text-slate-400">
                                Image fit
                                <select
                                  value={overlay.imageFit ?? "contain"}
                                  onChange={(event) => updateOverlay(overlay.id, {
                                    imageFit: event.target.value === "cover" ? "cover" : "contain",
                                  })}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                                >
                                  <option value="contain">Fit whole image</option>
                                  <option value="cover">Fill box (crop edges)</option>
                                </select>
                              </label>
                            </div>
                          )}
                          <div className="grid gap-3 sm:grid-cols-3">
                            <label className="text-xs text-slate-400">
                              Accent / border color
                              <input
                                type="color"
                                value={overlay.borderColor}
                                onChange={(event) => updateOverlay(overlay.id, { borderColor: event.target.value })}
                                className="mt-1 h-12 w-full rounded-lg border border-slate-700 bg-slate-900 p-1"
                              />
                            </label>
                            <label className="text-xs text-slate-400">
                              Border width
                              <input
                                type="number"
                                min="0"
                                max="12"
                                step="1"
                                value={overlay.borderWidth}
                                onChange={(event) => {
                                  const width = Number(event.target.value);
                                  if (Number.isFinite(width)) updateOverlay(overlay.id, { borderWidth: Math.max(0, Math.min(12, width)) });
                                }}
                                className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                              />
                            </label>
                            <label className="text-xs text-slate-400">
                              Corner radius
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="1"
                                value={overlay.borderRadius}
                                onChange={(event) => {
                                  const radius = Number(event.target.value);
                                  if (Number.isFinite(radius)) updateOverlay(overlay.id, { borderRadius: Math.max(0, Math.min(100, radius)) });
                                }}
                                className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                              />
                            </label>
                          </div>
                          <div className="space-y-1">
                            <p className="text-xs text-slate-400">
                              Timeline · {formatTime(overlay.startSeconds)}–{formatTime(overlay.endSeconds)}. Drag the bar to move it; drag either end to trim.
                            </p>
                            <div
                              className="relative h-12 touch-none select-none rounded-lg bg-slate-800"
                              onPointerDown={(event) => startOverlayTimelineDrag(event, overlay.id)}
                              onPointerMove={moveOverlayTimeline}
                              onPointerUp={() => { overlayTimelineDragRef.current = null; }}
                              onPointerCancel={() => { overlayTimelineDragRef.current = null; }}
                              onLostPointerCapture={() => { overlayTimelineDragRef.current = null; }}
                            >
                              <div
                                className="pointer-events-none absolute inset-y-2 rounded bg-fuchsia-500/60"
                                style={{
                                  left: `${(overlay.startSeconds - project.startSeconds) / (project.endSeconds - project.startSeconds) * 100}%`,
                                  width: `${(overlay.endSeconds - overlay.startSeconds) / (project.endSeconds - project.startSeconds) * 100}%`,
                                }}
                              />
                              <button
                                type="button"
                                data-overlay-range-action="move"
                                aria-label="Drag to move overlay timeline range"
                                className="absolute top-0 z-10 flex min-h-12 min-w-12 -translate-x-1/2 items-center justify-center rounded-lg border border-fuchsia-200 bg-fuchsia-800 text-[10px] font-bold uppercase text-white"
                                style={{
                                  left: `${(overlay.startSeconds + overlay.endSeconds - 2 * project.startSeconds) / (project.endSeconds - project.startSeconds) / 2 * 100}%`,
                                }}
                              >
                                Move
                              </button>
                              <button
                                type="button"
                                data-overlay-range-action="start"
                                aria-label="Drag to change overlay start time"
                                className="absolute top-0 z-20 flex min-h-12 min-w-12 -translate-x-1/2 items-center justify-center rounded-lg border-2 border-white bg-slate-950 text-xs font-bold text-white"
                                style={{
                                  left: `${(overlay.startSeconds - project.startSeconds) / (project.endSeconds - project.startSeconds) * 100}%`,
                                }}
                              >
                                |
                              </button>
                              <button
                                type="button"
                                data-overlay-range-action="end"
                                aria-label="Drag to change overlay end time"
                                className="absolute top-0 z-20 flex min-h-12 min-w-12 -translate-x-1/2 items-center justify-center rounded-lg border-2 border-white bg-slate-950 text-xs font-bold text-white"
                                style={{
                                  left: `${(overlay.endSeconds - project.startSeconds) / (project.endSeconds - project.startSeconds) * 100}%`,
                                }}
                              >
                                |
                              </button>
                            </div>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {([
                              ["startSeconds", "Show from (seconds)", project.startSeconds, project.endSeconds],
                              ["endSeconds", "Show until (seconds)", project.startSeconds, project.endSeconds],
                              ["left", "Left (%)", 0, 100],
                              ["top", "Top (%)", 0, 100],
                              ["width", "Width (%)", 1, 100],
                              ["height", "Height (%)", 1, 100],
                            ] as const).map(([field, label, min, max]) => (
                              <label key={field} className="text-xs text-slate-400">
                                {label}
                                <input
                                  type="number"
                                  min={min}
                                  max={max}
                                  step="0.1"
                                  value={overlay[field]}
                                  onChange={(event) => changeOverlayNumber(overlay.id, field, event.target.value)}
                                  className="mt-1 min-h-12 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-base text-white"
                                />
                              </label>
                            ))}
                          </div>
                          <label className="block text-xs text-slate-400">
                            Opacity · {Math.round(overlay.opacity * 100)}%
                            <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.05"
                              value={overlay.opacity}
                              onChange={(event) => updateOverlay(overlay.id, { opacity: Number(event.target.value) })}
                              className="min-h-12 w-full accent-fuchsia-400"
                            />
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                </div>
              </details>
              <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-4">
                {project.status === "draft" && (
                  <button type="button" onClick={() => void deleteProject()} disabled={busy} className="min-h-12 rounded-xl border border-rose-900 px-4 text-sm font-semibold text-rose-300 disabled:opacity-50">
                    {shorts.some((short) => short.slug === project.slug) ? "Delete draft" : "Discard draft"}
                  </button>
                )}
                <button type="button" onClick={addAiSuggestions} disabled={busy || !(project.source.type === "upload" ? project.sourceTranscript?.length : selectedVideoSegments.length)} className="min-h-12 rounded-xl border border-violet-800 px-4 text-sm font-semibold text-violet-200 disabled:opacity-50">
                  {busy ? "Working…" : "Suggest moments with AI"}
                </button>
                {project.status === "published" && (
                  <a href={`/library/shorts/${project.slug}`} target="_blank" rel="noreferrer" className="flex min-h-12 items-center rounded-xl border border-slate-700 px-4 text-sm font-semibold text-slate-200">
                    View public page
                  </a>
                )}
              </div>
            </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
