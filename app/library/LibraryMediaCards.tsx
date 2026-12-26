import Link from "next/link";
import type { LibraryBranding } from "@/lib/schemas/library-branding";
import type { LibraryVideo } from "@/lib/schemas/library-video";
import type { readLibraryWelcomeContent } from "@/lib/library-welcome-content";
import { formatVideoDuration } from "@/lib/video-duration";
import ShortDurationBadge from "./ShortDurationBadge";

type PublicShort = Awaited<ReturnType<typeof readLibraryWelcomeContent>>["shorts"][number];

export const ACCENT_TEXT: Record<LibraryBranding["accentColor"], string> = {
  amber: "text-amber-400",
  cyan: "text-cyan-400",
  emerald: "text-emerald-400",
  rose: "text-rose-400",
  violet: "text-violet-400",
};

export function SermonCard({ video, light, accentColor }: { video: LibraryVideo; light: boolean; accentColor: LibraryBranding["accentColor"] }) {
  return (
    <Link
      href={`/library/videos/${encodeURIComponent(video.videoId)}`}
      aria-label={`Watch sermon ${video.title}`}
      className={`group w-[78vw] max-w-[320px] shrink-0 snap-start overflow-hidden rounded-2xl border transition-colors ${light ? "border-slate-200 bg-white hover:border-slate-300" : "border-slate-800 bg-slate-900/70 hover:border-slate-700"}`}
    >
      <div className="relative aspect-video overflow-hidden bg-slate-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`https://i.ytimg.com/vi/${encodeURIComponent(video.videoId)}/hqdefault.jpg`}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {video.sermonStartSeconds !== undefined
          && video.sermonEndSeconds !== undefined
          && video.sermonEndSeconds > video.sermonStartSeconds && (
            <span
              aria-label={`Sermon duration ${formatVideoDuration(video.sermonEndSeconds - video.sermonStartSeconds)}`}
              className="absolute bottom-3 right-3 rounded bg-black/75 px-2 py-1 text-xs font-semibold tabular-nums text-white"
            >
              {formatVideoDuration(video.sermonEndSeconds - video.sermonStartSeconds)}
            </span>
          )}
        <span aria-hidden className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-white shadow-lg">
          <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current"><path d="M8 5v14l11-7z" /></svg>
        </span>
      </div>
      <div className="p-4">
        <h3 className={`line-clamp-2 text-base font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>{video.title}</h3>
        <p className={`mt-2 text-xs ${ACCENT_TEXT[accentColor]}`}>
          {video.playlists.length ? video.playlists.join(" · ") : "Sermon"}
        </p>
      </div>
    </Link>
  );
}

export function MusicCard({ video, light, accentColor }: { video: LibraryVideo; light: boolean; accentColor: LibraryBranding["accentColor"] }) {
  return (
    <Link
      href={`/library/music/${encodeURIComponent(video.videoId)}`}
      aria-label={`Play music ${video.title}`}
      className={`group w-[78vw] max-w-[320px] shrink-0 snap-start overflow-hidden rounded-2xl border transition-colors ${light ? "border-slate-200 bg-white hover:border-slate-300" : "border-slate-800 bg-slate-900/70 hover:border-slate-700"}`}
    >
      <div className="relative aspect-video overflow-hidden bg-slate-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`https://i.ytimg.com/vi/${encodeURIComponent(video.videoId)}/hqdefault.jpg`}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span aria-hidden className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-white shadow-lg">
          <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current"><path d="M8 5v14l11-7z" /></svg>
        </span>
      </div>
      <div className="p-4">
        <h3 className={`line-clamp-2 text-base font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>{video.title}</h3>
        <p className={`mt-2 text-xs ${ACCENT_TEXT[accentColor]}`}>Music video</p>
      </div>
    </Link>
  );
}

export function ShortCard({ short, light }: { short: PublicShort; light: boolean }) {
  return (
    <Link
      href={`/library/shorts/${encodeURIComponent(short.slug)}`}
      aria-label={`Watch short ${short.title}`}
      className={`group w-[48vw] max-w-[190px] shrink-0 snap-start overflow-hidden rounded-2xl border transition-colors ${light ? "border-slate-200 bg-white hover:border-slate-300" : "border-slate-800 bg-slate-900/70 hover:border-slate-700"}`}
    >
      <div className="relative aspect-[9/16] min-h-48 overflow-hidden bg-slate-900">
        {short.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={short.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-4xl text-white/50" aria-hidden>▶</div>
        )}
        <ShortDurationBadge slug={short.slug} durationSeconds={short.durationSeconds} />
        <span aria-hidden className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-white shadow-lg">
          <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current"><path d="M8 5v14l11-7z" /></svg>
        </span>
      </div>
      <div className="p-4">
        <h3 className={`line-clamp-2 text-base font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>{short.title}</h3>
      </div>
    </Link>
  );
}
