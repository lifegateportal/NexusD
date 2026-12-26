"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { PublicShortCatalogSchema } from "@/lib/schemas/video-short";
import { fetchPublicShortProject, getShortDuration } from "@/lib/shorts-client";
import { getShortThumbnailUrl } from "@/lib/short-video-utils";
import { formatVideoDuration } from "@/lib/video-duration";

const ErrorSchema = z.object({ error: z.string() });
type Short = z.infer<typeof PublicShortCatalogSchema>["shorts"][number];

function ShortCard({ short }: { short: Short }) {
  const cardRef = useRef<HTMLAnchorElement>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState(short.thumbnailUrl);
  const [thumbnailError, setThumbnailError] = useState("");
  const [durationSeconds, setDurationSeconds] = useState(short.durationSeconds);
  const [durationError, setDurationError] = useState("");

  useEffect(() => {
    const needsDuration = durationSeconds === undefined && !durationError;
    const needsThumbnail = !thumbnailUrl && !thumbnailError && short.sourceType === "youtube";
    if (!needsDuration && !needsThumbnail) return;
    const card = cardRef.current;
    if (!card) return;
    let active = true;
    let observer: IntersectionObserver | null = null;
    const controller = new AbortController();
    const loadShortDetails = async () => {
      try {
        const project = await fetchPublicShortProject(short.slug, controller.signal);
        const duration = getShortDuration(project);
        if (active && needsDuration) setDurationSeconds(duration);
        if (active && needsThumbnail) {
          const thumbnail = getShortThumbnailUrl(project);
          if (thumbnail) setThumbnailUrl(thumbnail);
          else setThumbnailError("No thumbnail is available for this short.");
        }
      } catch (error: unknown) {
        if (active) {
          const message = error instanceof Error ? error.message : "Could not load this short.";
          if (needsDuration) setDurationError(message);
          if (needsThumbnail) setThumbnailError(message);
        }
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      void loadShortDetails();
    } else {
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        void loadShortDetails();
      }, { rootMargin: "300px" });
      observer.observe(card);
    }

    return () => {
      active = false;
      controller.abort();
      observer?.disconnect();
    };
  }, [short.slug, short.sourceType, thumbnailError, thumbnailUrl, durationError, durationSeconds]);

  return (
    <Link
      ref={cardRef}
      href={`/library/shorts/${short.slug}`}
      aria-label={`Watch short ${short.title}`}
      className="relative block aspect-[9/16] min-h-48 overflow-hidden rounded-xl border border-slate-800 bg-gradient-to-br from-slate-800 via-slate-900 to-cyan-950"
    >
      {thumbnailUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumbnailUrl}
          alt=""
          onError={() => {
            setThumbnailError("The thumbnail image could not be loaded.");
            setThumbnailUrl(undefined);
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {!thumbnailUrl && thumbnailError && (
        <span role="status" className="absolute inset-x-2 top-2 line-clamp-3 rounded bg-black/70 p-2 text-center text-xs text-slate-200">
          Thumbnail unavailable: {thumbnailError}
        </span>
      )}
      {durationSeconds !== undefined ? (
        <span
          aria-label={`Short duration ${formatVideoDuration(durationSeconds)}`}
          className="absolute right-2 top-2 rounded bg-black/75 px-2 py-1 text-xs font-semibold tabular-nums text-white"
        >
          {formatVideoDuration(durationSeconds)}
        </span>
      ) : durationError ? (
        <span role="status" className="absolute bottom-16 right-2 rounded bg-black/75 px-2 py-1 text-[10px] text-amber-100">
          Duration unavailable
        </span>
      ) : null}
      <span aria-hidden className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-white shadow-lg">
        <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current"><path d="M8 5v14l11-7z" /></svg>
      </span>
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent p-3 pt-16">
        <span className="line-clamp-2 block text-sm font-bold leading-snug text-white sm:text-base">
          {short.title}
        </span>
        {short.videoTitle && (
          <span className="mt-1 line-clamp-1 block text-[11px] text-slate-200 sm:text-xs">
            From: {short.videoTitle}
          </span>
        )}
      </span>
    </Link>
  );
}

export default function ShortsList() {
  const [shorts, setShorts] = useState<Short[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/library/shorts", { cache: "no-store" })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok) {
          const parsed = ErrorSchema.safeParse(body);
          throw new Error(parsed.success ? parsed.data.error : `Could not load shorts (HTTP ${response.status}).`);
        }
        const parsed = PublicShortCatalogSchema.safeParse(body);
        if (!parsed.success) throw new Error("The published shorts catalog has an invalid format.");
        if (active) setShorts(parsed.data.shorts);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load published shorts.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  return (
    <div className="space-y-6">
      <header className="border-b border-slate-800 pb-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-amber-400">PJDL</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-white">Video Shorts</h1>
      </header>
      {error && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-4 text-sm text-rose-200">{error}</p>}
      {loading ? (
        <p className="py-12 text-center text-sm text-slate-400">Loading published shorts…</p>
      ) : shorts.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-700 p-10 text-center text-sm text-slate-400">
          No shorts have been published yet.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
          {shorts.map((short) => (
            <li key={short.slug}>
              <ShortCard short={short} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
