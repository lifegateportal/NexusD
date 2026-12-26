"use client";

import { useEffect, useRef, useState } from "react";
import { fetchPublicShortProject, getShortDuration } from "@/lib/shorts-client";
import { formatVideoDuration } from "@/lib/video-duration";

export default function ShortDurationBadge({
  slug,
  durationSeconds,
}: {
  slug: string;
  durationSeconds?: number;
}) {
  const badgeRef = useRef<HTMLSpanElement>(null);
  const [duration, setDuration] = useState(durationSeconds);
  const [error, setError] = useState("");

  useEffect(() => {
    if (duration !== undefined || error) return;
    const badge = badgeRef.current;
    if (!badge) return;

    let active = true;
    let observer: IntersectionObserver | null = null;
    const controller = new AbortController();
    const loadDuration = async () => {
      try {
        const project = await fetchPublicShortProject(slug, controller.signal);
        if (active) setDuration(getShortDuration(project));
      } catch (loadError: unknown) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load this short's duration.");
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      void loadDuration();
    } else {
      observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer?.disconnect();
        void loadDuration();
      }, { rootMargin: "300px" });
      observer.observe(badge);
    }

    return () => {
      active = false;
      controller.abort();
      observer?.disconnect();
    };
  }, [duration, error, slug]);

  return (
    <span
      ref={badgeRef}
      role={duration === undefined || error ? "status" : undefined}
      aria-label={
        duration !== undefined
          ? `Short duration ${formatVideoDuration(duration)}`
          : error
            ? "Short duration unavailable"
            : "Loading short duration"
      }
      className="absolute right-3 top-3 rounded bg-black/75 px-2 py-1 text-xs font-semibold tabular-nums text-white"
    >
      {duration !== undefined ? formatVideoDuration(duration) : error ? "Duration unavailable" : "..."}
    </span>
  );
}
