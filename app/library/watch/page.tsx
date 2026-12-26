import Link from "next/link";
import LibraryNav from "../LibraryNav";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readLibraryWelcomeContent } from "@/lib/library-welcome-content";
import { listPublicTrailers, readPublicTrailer } from "@/lib/trailer-store";
import { MusicCard, SermonCard, ShortCard } from "../LibraryMediaCards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Watch & Listen | Pastor Josh Digital Library",
  description: "Browse sermons, short videos, trailers, and music from the library.",
};

type TrailerPreview = NonNullable<Awaited<ReturnType<typeof readPublicTrailer>>>;

const ROW_CLASS = "flex min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-3 [scrollbar-width:thin]";

function newest<T>(items: T[], getDate: (item: T) => string): T[] {
  return [...items]
    .sort((left, right) => Date.parse(getDate(right)) - Date.parse(getDate(left)))
    .slice(0, 4);
}

function TrailerCard({ trailer, light }: { trailer: TrailerPreview; light: boolean }) {
  const href = `/library/trailers/${encodeURIComponent(trailer.slug)}`;
  const cardTheme = light ? "border-slate-200 bg-white" : "border-slate-800 bg-slate-900/70";

  return (
    <article className={`w-[78vw] max-w-[320px] shrink-0 snap-start overflow-hidden rounded-2xl border ${cardTheme}`}>
      {trailer.sourceType === "upload" && trailer.videoUrl ? (
        <video
          src={trailer.videoUrl}
          controls
          playsInline
          preload="none"
          aria-label={`Play trailer ${trailer.title}`}
          className="w-full bg-black"
          style={{ aspectRatio: trailer.aspectRatio.replace(":", " / ") }}
        />
      ) : trailer.videoId ? (
        <Link href={href} className="group relative block overflow-hidden bg-slate-900" style={{ aspectRatio: trailer.aspectRatio.replace(":", " / ") }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`https://i.ytimg.com/vi/${encodeURIComponent(trailer.videoId)}/hqdefault.jpg`}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          <span className="absolute bottom-3 left-3 rounded-full bg-black/75 px-3 py-1 text-xs font-semibold text-white">
            Watch trailer
          </span>
        </Link>
      ) : (
        <Link href={href} className="flex min-h-40 items-center justify-center bg-slate-900 text-sm font-semibold text-white">
          Watch trailer
        </Link>
      )}
      <div className="p-4">
        <Link href={href} className={`font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>
          {trailer.title}
        </Link>
      </div>
    </article>
  );
}

export default async function LibraryWatchPage() {
  const [branding, content] = await Promise.all([
    readLibraryBranding(),
    readLibraryWelcomeContent(),
  ]);
  const trailerCatalog = branding.trailersEnabled ? await listPublicTrailers() : null;
  const trailerRecords = trailerCatalog
    ? await Promise.all(trailerCatalog.trailers.slice(0, 4).map(({ slug }) => readPublicTrailer(slug)))
    : [];
  const trailers = trailerRecords.flatMap((trailer) => trailer ? [trailer] : []);
  const sermons = newest(content.sermons, (video) => video.addedAt);
  const shorts = newest(content.shorts, (short) => short.updatedAt);
  const music = newest(content.music, (video) => video.addedAt);
  const light = branding.colorMode === "light";
  const heading = light ? "text-slate-950" : "text-white";
  const body = light ? "text-slate-600" : "text-slate-400";
  const sectionLink = light
    ? "text-cyan-800 border-slate-300"
    : "text-cyan-300 border-slate-700";
  const emptyState = `rounded-2xl border p-5 text-sm ${light ? "border-slate-200 bg-white text-slate-600" : "border-slate-800 bg-slate-900/50 text-slate-400"}`;

  return (
    <div
      data-pjdl-mode={branding.colorMode}
      style={{ colorScheme: branding.colorMode }}
      className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}
    >
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-5xl px-5 pb-24 pt-8 lg:px-10 lg:pb-12">
        <header className="mb-8">
          <p className={`text-xs font-bold uppercase tracking-[0.2em] ${light ? "text-cyan-700" : "text-cyan-300"}`}>
            {branding.shortName}
          </p>
          <h1 className={`mt-2 text-3xl font-bold tracking-tight ${heading}`}>Watch &amp; Listen</h1>
          <p className={`mt-3 max-w-2xl text-sm leading-relaxed ${body}`}>
            Browse the latest sermons, shorts, trailers, and music.
          </p>
        </header>

        <section aria-labelledby="sermons-heading" className="border-t border-slate-800/60 py-7 first:border-t-0 lg:py-8">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="sermons-heading" className={`text-xl font-bold ${heading}`}>Sermons</h2>
            <Link href="/library/videos" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${sectionLink}`}>
              All sermons
            </Link>
          </div>
          {sermons.length ? (
            <div role="region" aria-label="Latest sermons" tabIndex={0} className={ROW_CLASS}>
              {sermons.map((video) => <SermonCard key={video.videoId} video={video} light={light} accentColor={branding.accentColor} />)}
            </div>
          ) : (
            <p className={emptyState}>No published sermons are available yet.</p>
          )}
        </section>

        <section aria-labelledby="shorts-heading" className="border-t border-slate-800/60 py-7 lg:py-8">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="shorts-heading" className={`text-xl font-bold ${heading}`}>Shorts</h2>
            <Link href="/library/shorts" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${sectionLink}`}>
              All shorts
            </Link>
          </div>
          {shorts.length ? (
            <div role="region" aria-label="Latest shorts" tabIndex={0} className={ROW_CLASS}>
              {shorts.map((short) => <ShortCard key={short.slug} short={short} light={light} accentColor={branding.accentColor} />)}
            </div>
          ) : (
            <p className={emptyState}>No published shorts are available yet.</p>
          )}
        </section>

        {branding.trailersEnabled && (
          <section aria-labelledby="trailers-heading" className="border-t border-slate-800/60 py-7 lg:py-8">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="trailers-heading" className={`text-xl font-bold ${heading}`}>Trailers</h2>
              <Link href="/library/trailers" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${sectionLink}`}>
                All trailers
              </Link>
            </div>
            {trailers.length ? (
              <div role="region" aria-label="Latest trailers" tabIndex={0} className={ROW_CLASS}>
                {trailers.map((trailer) => <TrailerCard key={trailer.slug} trailer={trailer} light={light} />)}
              </div>
            ) : (
              <p className={emptyState}>No published trailers are available yet.</p>
            )}
          </section>
        )}

        <section aria-labelledby="music-heading" className="border-t border-slate-800/60 py-7 lg:py-8">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <p className={`text-xs font-bold uppercase tracking-[0.2em] ${body}`}>Listen</p>
              <h2 id="music-heading" className={`mt-1 text-xl font-bold ${heading}`}>Music</h2>
            </div>
            <Link href="/library/music" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${sectionLink}`}>
              All music
            </Link>
          </div>
          {music.length ? (
            <div role="region" aria-label="Latest music" tabIndex={0} className={ROW_CLASS}>
              {music.map((video) => <MusicCard key={video.videoId} video={video} light={light} accentColor={branding.accentColor} />)}
            </div>
          ) : (
            <p className={emptyState}>No published music is available yet.</p>
          )}
        </section>
      </main>
    </div>
  );
}
