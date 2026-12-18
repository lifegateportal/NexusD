"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { LibraryVideoCatalogSchema, isMusicVideo, isSermonClip } from "@/lib/schemas/library-video";
import { LibraryBrandingSchema } from "@/lib/schemas/library-branding";

type Video = z.infer<typeof LibraryVideoCatalogSchema>["videos"][number];
const ErrorSchema = z.object({ error: z.string() }).strict();

export default function LibraryVideoOrderEditor({
  initialOrder,
  contentType = "sermon",
}: {
  initialOrder: string[];
  contentType?: "sermon" | "music";
}) {
  const router = useRouter();
  const isSermon = contentType === "sermon";
  const listRef = useRef<HTMLOListElement>(null);
  const sourceIndexRef = useRef<number | null>(null);
  const originalItemsRef = useRef<Video[]>([]);
  const displayItemsRef = useRef<Video[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [displayItems, setDisplayItems] = useState<Video[]>([]);
  const [draftOrder, setDraftOrder] = useState(initialOrder);
  const [savedOrder, setSavedOrder] = useState(initialOrder);
  const [sourceIndex, setSourceIndex] = useState<number | null>(null);
  const [targetIndex, setTargetIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    fetch(isSermon ? "/api/library/videos" : "/api/library/music", { cache: "no-store" })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok) {
          const parsed = ErrorSchema.safeParse(body);
          throw new Error(parsed.success ? parsed.data.error : `Could not load videos (HTTP ${response.status}).`);
        }
        const parsed = LibraryVideoCatalogSchema.safeParse(body);
        if (!parsed.success) throw new Error("The approved video catalog has an invalid format.");
        if (!active) return;
        const published = parsed.data.videos.filter(isSermon ? isSermonClip : isMusicVideo);
        const available = new Set(published.map((video) => video.videoId));
        const orderedIds = [
          ...initialOrder.filter((id) => available.has(id)),
          ...published.map((video) => video.videoId).filter((id) => !initialOrder.includes(id)),
        ];
        const byId = new Map(published.map((video) => [video.videoId, video]));
        const ordered = orderedIds.flatMap((id) => {
          const video = byId.get(id);
          return video ? [video] : [];
        });
        setVideos(published);
        setDisplayItems(ordered);
        displayItemsRef.current = ordered;
        setDraftOrder(orderedIds);
        setSavedOrder(orderedIds);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load published videos.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [initialOrder, isSermon]);

  const dirty = draftOrder.length !== savedOrder.length
    || draftOrder.some((videoId, index) => videoId !== savedOrder[index]);
  const countLabel = useMemo(
    () => `${displayItems.length} published ${isSermon ? "sermon" : "music video"}${displayItems.length === 1 ? "" : "s"}`,
    [displayItems.length, isSermon],
  );

  function startDrag(index: number, event: PointerEvent<HTMLButtonElement>) {
    if (busy || event.button !== 0) return;
    event.preventDefault();
    sourceIndexRef.current = index;
    originalItemsRef.current = displayItemsRef.current;
    setSourceIndex(index);
    setTargetIndex(index);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateTarget(event: PointerEvent<HTMLOListElement>) {
    const list = listRef.current;
    const currentIndex = sourceIndexRef.current;
    if (currentIndex === null || !list) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-order-index]")];
    if (!rows.length) return;
    const firstBounds = rows[0].getBoundingClientRect();
    const lastBounds = rows[rows.length - 1].getBoundingClientRect();
    let nextIndex: number | null = null;
    if (event.clientY <= firstBounds.top) nextIndex = 0;
    else if (event.clientY >= lastBounds.bottom) nextIndex = rows.length - 1;
    else {
      const target = rows.find((row) => {
        const bounds = row.getBoundingClientRect();
        return event.clientY >= bounds.top && event.clientY <= bounds.bottom;
      });
      if (target) nextIndex = Number(target.dataset.orderIndex);
    }
    if (nextIndex !== null) {
      if (currentIndex !== nextIndex) {
        const reordered = [...displayItemsRef.current];
        const [moved] = reordered.splice(currentIndex, 1);
        reordered.splice(nextIndex, 0, moved);
        displayItemsRef.current = reordered;
        sourceIndexRef.current = nextIndex;
        setDisplayItems(reordered);
        setSourceIndex(nextIndex);
      }
      setTargetIndex(nextIndex);
    }
    const bounds = list.getBoundingClientRect();
    if (event.clientY < bounds.top + 32) list.scrollTop -= 12;
    else if (event.clientY > bounds.bottom - 32) list.scrollTop += 12;
  }

  function finishDrag() {
    if (sourceIndexRef.current !== null) {
      setDraftOrder(displayItemsRef.current.map((video) => video.videoId));
    }
    sourceIndexRef.current = null;
    setSourceIndex(null);
    setTargetIndex(null);
  }

  function cancelDrag() {
    sourceIndexRef.current = null;
    displayItemsRef.current = originalItemsRef.current;
    setDisplayItems(originalItemsRef.current);
    setSourceIndex(null);
    setTargetIndex(null);
  }

  function resetOrder() {
    const reset = [...videos].sort((left, right) => left.title.localeCompare(right.title));
    const resetIds = reset.map((video) => video.videoId);
    setDisplayItems(reset);
    displayItemsRef.current = reset;
    setDraftOrder(resetIds);
    setNotice("Default alphabetical order restored. Save to publish it.");
    setError("");
  }

  async function saveOrder() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/library/branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSermon
          ? { contentType: "sermon", videoDisplayOrder: draftOrder }
          : { contentType: "music", musicVideoDisplayOrder: draftOrder }),
      });
      let body: unknown;
      try {
        body = await response.json() as unknown;
      } catch {
        throw new Error(`The library service returned an unreadable response (HTTP ${response.status}).`);
      }
      if (!response.ok) {
        const parsedError = ErrorSchema.safeParse(body);
        throw new Error(parsedError.success ? parsedError.data.error : `Could not save video order (HTTP ${response.status}).`);
      }
      const parsed = LibraryBrandingSchema.safeParse(body);
      if (!parsed.success) throw new Error("The library returned invalid appearance settings.");
      const order = isSermon ? parsed.data.videoDisplayOrder : parsed.data.musicVideoDisplayOrder;
      setSavedOrder(order);
      setDraftOrder(order);
      setNotice(`Public ${isSermon ? "sermon" : "music video"} order saved.`);
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save public video order.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-6 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/30 p-4 sm:p-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">Public {isSermon ? "Sermon" : "Music"} order</h2>
          <p className="mt-1 text-sm text-slate-400">Drag {isSermon ? "sermons" : "music videos"} into the order visitors see in the public library.</p>
        </div>
        <p className="text-xs text-slate-500">{countLabel}</p>
      </header>
      {error && <p role="alert" className="rounded-lg border border-rose-900 bg-rose-950/30 p-3 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-900 bg-emerald-950/30 p-3 text-sm text-emerald-200">{notice}</p>}
      {loading ? <p className="py-4 text-sm text-slate-400">Loading published {isSermon ? "sermons" : "music videos"}…</p> : videos.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-sm text-slate-400">No published {isSermon ? "sermons" : "music videos"} are available to arrange.</p>
      ) : (
        <ol
          ref={listRef}
          aria-label={`Public ${isSermon ? "sermon" : "music video"} order`}
          onPointerMove={updateTarget}
          onPointerUp={finishDrag}
          onPointerCancel={cancelDrag}
          className="max-h-80 divide-y divide-slate-800 overflow-y-auto overscroll-contain"
        >
          {displayItems.map((video, index) => (
            <li
              key={video.videoId}
              data-order-index={index}
              className={`flex min-w-0 items-center gap-3 py-2 transition-[background-color,box-shadow] duration-150 ${sourceIndex === index ? "relative z-10 rounded-lg bg-slate-800 shadow-lg ring-1 ring-cyan-400/70" : ""} ${targetIndex === index && sourceIndex !== null && sourceIndex !== index ? "border-t-2 border-cyan-400" : ""}`}
            >
              <span className="w-8 shrink-0 text-center text-sm tabular-nums text-slate-500">{index + 1}</span>
              <span className="min-w-0 flex-1 py-2 text-sm font-medium text-slate-200">{video.title}</span>
              <button
                type="button"
                aria-label={`Drag to reorder ${video.title}`}
                disabled={busy}
                onPointerDown={(event) => startDrag(index, event)}
                className="flex min-h-12 min-w-12 cursor-grab touch-none select-none items-center justify-center rounded-lg border border-slate-700 text-slate-300 active:cursor-grabbing disabled:opacity-40"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="h-5 w-5">
                  <circle cx="8" cy="5" r="1.5" /><circle cx="16" cy="5" r="1.5" />
                  <circle cx="8" cy="12" r="1.5" /><circle cx="16" cy="12" r="1.5" />
                  <circle cx="8" cy="19" r="1.5" /><circle cx="16" cy="19" r="1.5" />
                </svg>
              </button>
            </li>
          ))}
        </ol>
      )}
      {!loading && videos.length > 0 && (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3">
          <p className={`text-xs ${dirty ? "text-amber-300" : "text-slate-500"}`}>{dirty ? "Unsaved video order" : "Order is saved"}</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={resetOrder} className="min-h-12 rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50">Alphabetical</button>
            <button type="button" disabled={busy || !dirty} onClick={() => void saveOrder()} className="min-h-12 rounded-lg bg-cyan-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50">Save {isSermon ? "sermon" : "music"} order</button>
          </div>
        </footer>
      )}
    </section>
  );
}
