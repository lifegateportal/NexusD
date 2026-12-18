"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { LibraryVideoCatalogSchema } from "@/lib/schemas/library-video";

type MusicVideo = z.infer<typeof LibraryVideoCatalogSchema>["videos"][number];
const ErrorSchema = z.object({ error: z.string() });

export default function LibraryMusicManager({ musicVideoDisplayOrder }: { musicVideoDisplayOrder: string[] }) {
  const [videos, setVideos] = useState<MusicVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/library/music", { cache: "no-store" })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok) {
          const parsed = ErrorSchema.safeParse(body);
          throw new Error(parsed.success ? parsed.data.error : `Could not load music (HTTP ${response.status}).`);
        }
        const parsed = LibraryVideoCatalogSchema.safeParse(body);
        if (!parsed.success) throw new Error("The music catalog has an invalid format.");
        if (active) setVideos(parsed.data.videos);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load music.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const order = new Map(musicVideoDisplayOrder.map((videoId, index) => [videoId, index]));
  const orderedVideos = [...videos].sort((left, right) =>
    (order.get(left.videoId) ?? Number.MAX_SAFE_INTEGER)
    - (order.get(right.videoId) ?? Number.MAX_SAFE_INTEGER),
  );

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      <header>
        <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-cyan-300">Watch · Listen</p>
        <h1 className="mt-2 text-3xl font-bold text-white sm:text-4xl">Music</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">Music videos published to the library.</p>
      </header>

      {error && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-4 text-sm text-rose-200">{error}</p>}
      {loading ? (
        <p className="py-12 text-center text-sm text-slate-400">Loading Music...</p>
      ) : orderedVideos.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-sm text-slate-400">No Music videos have been published yet.</p>
      ) : (
        <ul className="grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {orderedVideos.map((video) => (
            <li key={video.videoId} className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
              <Link
                href={`/library/music/${encodeURIComponent(video.videoId)}`}
                aria-label={`Play ${video.title}`}
                className="group relative flex aspect-video items-center justify-center bg-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover opacity-85"
                />
                <span className="relative flex min-h-12 items-center gap-2 rounded-full bg-slate-950/90 px-5 text-sm font-bold text-white">
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-current"><path d="M8 5v14l11-7z" /></svg>
                  Play music video
                </span>
              </Link>
              <div className="p-4">
                <Link href={`/library/music/${encodeURIComponent(video.videoId)}`} className="font-semibold leading-snug text-white hover:text-cyan-300">
                  <h2 className="break-words">{video.title}</h2>
                </Link>
                <a href={video.youtubeUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-12 items-center text-xs font-semibold text-cyan-300">
                  Open on YouTube
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}