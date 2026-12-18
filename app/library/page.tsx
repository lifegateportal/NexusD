import Link from "next/link";
import LibraryHero from "./LibraryHero";
import LibraryNav from "./LibraryNav";
import LibraryGrid, { LibraryBookCard } from "./LibraryGrid";
import MyListPanel from "./MyListPanel";
import ContinueReadingSection from "./ContinueReadingSection";
import CommunityFeedback from "./CommunityFeedback";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readLibraryWelcomeContent } from "@/lib/library-welcome-content";
import type { LibraryVideo } from "@/lib/schemas/library-video";
import type { LibraryBranding } from "@/lib/schemas/library-branding";
import type { PublishedBookEntry } from "@/lib/schemas/published-book";

type PublicShort = Awaited<ReturnType<typeof readLibraryWelcomeContent>>["shorts"][number];
type PublicPastoralAnswer = Awaited<ReturnType<typeof readLibraryWelcomeContent>>["pastoralAnswers"][number];
type TopicResource =
  | { kind: "book"; item: PublishedBookEntry }
  | { kind: "video"; item: LibraryVideo }
  | { kind: "pastoralAnswer"; item: PublicPastoralAnswer };
type ResolvedTopicCollection = Omit<LibraryBranding["topicCollections"][number], "resources"> & { resources: TopicResource[] };

const ACCENT_TEXT: Record<LibraryBranding["accentColor"], string> = {
  amber: "text-amber-400",
  cyan: "text-cyan-400",
  emerald: "text-emerald-400",
  rose: "text-rose-400",
  violet: "text-violet-400",
};

const FEATURED_ROW_CLASS = "flex min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-3 [scrollbar-width:thin]";

function chooseSermons(videos: LibraryVideo[], ids: string[]) {
  if (ids.length) {
    const byId = new Map(videos.map((video) => [video.videoId, video]));
    return ids.flatMap((id) => {
      const video = byId.get(id);
      return video ? [video] : [];
    });
  }
  return [...videos]
    .sort((a, b) => new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime())
    .slice(0, 4);
}

function chooseMusic(videos: LibraryVideo[], ids: string[]) {
  if (ids.length) {
    const byId = new Map(videos.map((video) => [video.videoId, video]));
    return ids.flatMap((id) => {
      const video = byId.get(id);
      return video ? [video] : [];
    });
  }
  return [...videos]
    .sort((left, right) => Date.parse(right.addedAt) - Date.parse(left.addedAt))
    .slice(0, 4);
}

function chooseShorts(shorts: PublicShort[], slugs: string[]) {
  if (slugs.length) {
    const bySlug = new Map(shorts.map((short) => [short.slug, short]));
    return slugs.flatMap((slug) => {
      const short = bySlug.get(slug);
      return short ? [short] : [];
    });
  }
  return shorts.slice(0, 4);
}

function chooseBooks(books: PublishedBookEntry[], slugs: string[]) {
  const bySlug = new Map(books.map((book) => [book.slug, book]));
  return slugs.flatMap((slug) => {
    const book = bySlug.get(slug);
    return book ? [book] : [];
  });
}

function chooseNewReleases(books: PublishedBookEntry[]) {
  return [...books]
    .sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt))
    .slice(0, 8);
}

function chooseNewVideos(videos: LibraryVideo[], displayOrder: string[]) {
  const byId = new Map(videos.map((video) => [video.videoId, video]));
  const arranged = displayOrder.flatMap((videoId) => {
    const video = byId.get(videoId);
    return video ? [video] : [];
  });
  const arrangedIds = new Set(arranged.map((video) => video.videoId));
  const newlyPublished = videos
    .filter((video) => !arrangedIds.has(video.videoId))
    .sort((left, right) => Date.parse(right.addedAt) - Date.parse(left.addedAt))
  return [...newlyPublished, ...arranged].slice(0, 8);
}

function chooseNewMusic(videos: LibraryVideo[], displayOrder: string[]) {
  return chooseNewVideos(videos, displayOrder);
}

function chooseNewShorts(shorts: PublicShort[]) {
  return [...shorts]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, 8);
}

function resolveTopicCollections(
  collections: LibraryBranding["topicCollections"],
  books: PublishedBookEntry[],
  videos: LibraryVideo[],
  pastoralAnswers: PublicPastoralAnswer[],
): ResolvedTopicCollection[] {
  const booksBySlug = new Map(books.map((book) => [book.slug, book]));
  const videosById = new Map(videos.map((video) => [video.videoId, video]));
  const answersById = new Map(pastoralAnswers.map((answer) => [answer.id, answer]));
  return collections.map((collection) => {
    const resources: TopicResource[] = [];
    for (const resource of collection.resources) {
      if (resource.kind === "book") {
        const item = booksBySlug.get(resource.ref);
        if (item) resources.push({ kind: "book", item });
        continue;
      }
      if (resource.kind === "video") {
        const item = videosById.get(resource.ref);
        if (item) resources.push({ kind: "video", item });
        continue;
      }
      const item = answersById.get(resource.ref);
      if (item) resources.push({ kind: "pastoralAnswer", item });
    }
    return { ...collection, resources };
  }).filter((collection) => collection.resources.length > 0);
}

function SermonCard({ video, light, accentColor }: { video: LibraryVideo; light: boolean; accentColor: LibraryBranding["accentColor"] }) {
  return (
    <Link
      href={`/library/videos/${encodeURIComponent(video.videoId)}`}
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
        <span className="absolute bottom-3 left-3 rounded-full bg-black/75 px-3 py-1 text-xs font-semibold text-white">
          Watch sermon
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

function MusicCard({ video, light, accentColor }: { video: LibraryVideo; light: boolean; accentColor: LibraryBranding["accentColor"] }) {
  return (
    <Link
      href={`/library/music/${encodeURIComponent(video.videoId)}`}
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
        <span className="absolute bottom-3 left-3 rounded-full bg-black/75 px-3 py-1 text-xs font-semibold text-white">Play music</span>
      </div>
      <div className="p-4">
        <h3 className={`line-clamp-2 text-base font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>{video.title}</h3>
        <p className={`mt-2 text-xs ${ACCENT_TEXT[accentColor]}`}>Music video</p>
      </div>
    </Link>
  );
}

function ShortCard({ short, light, accentColor }: { short: PublicShort; light: boolean; accentColor: LibraryBranding["accentColor"] }) {
  return (
    <Link
      href={`/library/shorts/${encodeURIComponent(short.slug)}`}
      className={`group w-[48vw] max-w-[190px] shrink-0 snap-start overflow-hidden rounded-2xl border transition-colors ${light ? "border-slate-200 bg-white hover:border-slate-300" : "border-slate-800 bg-slate-900/70 hover:border-slate-700"}`}
    >
      <div className="relative aspect-[9/16] min-h-48 overflow-hidden bg-slate-900">
        {short.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={short.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-4xl text-white/50" aria-hidden>▶</div>
        )}
        <span className="absolute bottom-3 left-3 rounded-full bg-black/75 px-3 py-1 text-xs font-semibold text-white">Watch short</span>
      </div>
      <div className="p-4">
        <h3 className={`line-clamp-2 text-base font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>{short.title}</h3>
        <p className={`mt-2 text-xs ${ACCENT_TEXT[accentColor]}`}>{short.sourceType === "youtube" ? "Short teaching" : "Video short"}</p>
      </div>
    </Link>
  );
}

function TopicResourceCard({
  resource,
  branding,
}: {
  resource: TopicResource;
  branding: LibraryBranding;
}) {
  const light = branding.colorMode === "light";
  if (resource.kind === "book") {
    return (
      <div className="w-[54vw] max-w-[220px] shrink-0 snap-start">
        <LibraryBookCard book={resource.item} colorMode={branding.colorMode} accentColor={branding.accentColor} />
      </div>
    );
  }
  if (resource.kind === "video") {
    return <SermonCard video={resource.item} light={light} accentColor={branding.accentColor} />;
  }
  return (
    <Link
      href={`/library/faqs?answer=${encodeURIComponent(resource.item.id)}`}
      className={`flex w-[78vw] max-w-[320px] shrink-0 snap-start flex-col justify-between rounded-xl border p-4 ${light ? "border-slate-200 bg-white hover:border-slate-300" : "border-slate-800 bg-slate-900/70 hover:border-slate-700"}`}
    >
      <span>
        <span className={`text-xs font-semibold ${ACCENT_TEXT[branding.accentColor]}`}>Pastoral answer</span>
        <span className={`mt-2 block line-clamp-3 text-base font-semibold leading-snug ${light ? "text-slate-900" : "text-slate-100"}`}>{resource.item.question}</span>
      </span>
      <span className={`mt-4 text-xs ${light ? "text-slate-600" : "text-slate-400"}`}>{resource.item.category}</span>
    </Link>
  );
}

export default async function LibraryWelcomePage() {
  const [branding, content] = await Promise.all([
    readLibraryBranding(),
    readLibraryWelcomeContent(),
  ]);
  const light = branding.colorMode === "light";
  const featuredBooks = chooseBooks(content.books, branding.featuredBookSlugs);
  const newReleases = chooseNewReleases(content.books);
  const newVideos = chooseNewVideos(content.sermons, branding.videoDisplayOrder);
  const newMusic = chooseNewMusic(content.music, branding.musicVideoDisplayOrder);
  const newShorts = chooseNewShorts(content.shorts);
  const sermons = chooseSermons(content.sermons, branding.featuredSermonIds);
  const featuredMusic = chooseMusic(content.music, branding.featuredMusicVideoIds);
  const shorts = chooseShorts(content.shorts, branding.featuredShortSlugs);
  const topicCollections = resolveTopicCollections(branding.topicCollections, content.books, content.sermons, content.pastoralAnswers);

  return (
    <main data-pjdl-mode={branding.colorMode} style={{ colorScheme: branding.colorMode }} className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}>
      <LibraryNav branding={branding} />
      <header className={`sticky top-0 z-10 border-b px-5 py-4 ${light ? "border-slate-200 bg-white" : "border-slate-800/60 bg-slate-950"}`}>
        <div className="mx-auto max-w-6xl">
          <p className={`text-[10px] font-semibold uppercase tracking-[0.22em] ${ACCENT_TEXT[branding.accentColor]}`}>{branding.shortName}</p>
          <h1 className={`text-xl font-bold tracking-tight ${light ? "text-slate-950" : "text-slate-100"}`}>Welcome</h1>
        </div>
      </header>

      <LibraryHero branding={branding} />

      <div className="mx-auto max-w-6xl px-5">
        {branding.sections
          .filter((section) => {
            if (section === "featuredSermons" || section === "featuredShorts" || section === "myList") return true;
            if (section === "featuredMusic") return featuredMusic.length > 0;
            if (section === "featuredBooks") return featuredBooks.length > 0;
            if (section === "newVideos") return newVideos.length > 0;
            if (section === "newMusic") return newMusic.length > 0;
            if (section === "newShorts") return newShorts.length > 0;
            if (section === "continueReading" || section === "newReleases" || section === "allBooks") return content.books.length > 0;
            return topicCollections.length > 0;
          })
          .map((section) => (
            <section key={section} className="border-t border-slate-800/60 py-8 first:border-t-0 lg:py-10">
            {section === "featuredSermons" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Featured sermons</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>Teaching to return to</h2>
                  </div>
                  <Link href="/library/videos" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All sermons</Link>
                </div>
                {sermons.length ? (
                  <div role="region" aria-label="Featured sermons" tabIndex={0} className={FEATURED_ROW_CLASS}>
                    {sermons.map((video) => <SermonCard key={video.videoId} video={video} light={light} accentColor={branding.accentColor} />)}
                  </div>
                ) : (
                  <p className={`rounded-2xl border p-5 text-sm ${light ? "border-slate-200 bg-white text-slate-600" : "border-slate-800 bg-slate-900/50 text-slate-400"}`}>No published sermons are available yet.</p>
                )}
              </>
            )}
            {section === "featuredMusic" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Featured music</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>Music to listen to</h2>
                  </div>
                  <Link href="/library/music" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All music</Link>
                </div>
                <div role="region" aria-label="Featured music" tabIndex={0} className={FEATURED_ROW_CLASS}>
                  {featuredMusic.map((video) => <MusicCard key={video.videoId} video={video} light={light} accentColor={branding.accentColor} />)}
                </div>
              </>
            )}
            {section === "featuredShorts" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Featured shorts</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>A moment of insight</h2>
                  </div>
                  <Link href="/library/shorts" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All shorts</Link>
                </div>
                {shorts.length ? (
                  <div role="region" aria-label="Featured shorts" tabIndex={0} className={FEATURED_ROW_CLASS}>
                    {shorts.map((short) => <ShortCard key={short.slug} short={short} light={light} accentColor={branding.accentColor} />)}
                  </div>
                ) : (
                  <p className={`rounded-2xl border p-5 text-sm ${light ? "border-slate-200 bg-white text-slate-600" : "border-slate-800 bg-slate-900/50 text-slate-400"}`}>No published shorts are available yet.</p>
                )}
              </>
            )}
            {section === "featuredBooks" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Featured books</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>Books selected for you</h2>
                  </div>
                  <Link href="/library/books" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>Browse all books</Link>
                </div>
                <div role="region" aria-label="Featured books" tabIndex={0} className={FEATURED_ROW_CLASS}>
                  {featuredBooks.map((book) => (
                    <div key={book.slug} className="w-[54vw] max-w-[220px] shrink-0 snap-start">
                      <LibraryBookCard
                        book={book}
                        colorMode={branding.colorMode}
                        accentColor={branding.accentColor}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {section === "continueReading" && (
              <ContinueReadingSection books={content.books} light={light} />
            )}
            {section === "newReleases" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Recently published</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>New releases</h2>
                  </div>
                  <Link href="/library/books" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All books</Link>
                </div>
                <div role="region" aria-label="New book releases" tabIndex={0} className={FEATURED_ROW_CLASS}>
                  {newReleases.map((book) => (
                    <div key={book.slug} className="w-[54vw] max-w-[220px] shrink-0 snap-start">
                      <LibraryBookCard book={book} colorMode={branding.colorMode} accentColor={branding.accentColor} />
                    </div>
                  ))}
                </div>
              </>
            )}
            {section === "newVideos" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Recently published</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>New sermons</h2>
                  </div>
                  <Link href="/library/videos" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All sermons</Link>
                </div>
                <div role="region" aria-label="New sermons" tabIndex={0} className={FEATURED_ROW_CLASS}>
                  {newVideos.map((video) => <SermonCard key={video.videoId} video={video} light={light} accentColor={branding.accentColor} />)}
                </div>
              </>
            )}
            {section === "newMusic" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Recently published</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>New music</h2>
                  </div>
                  <Link href="/library/music" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All music</Link>
                </div>
                <div role="region" aria-label="New music" tabIndex={0} className={FEATURED_ROW_CLASS}>
                  {newMusic.map((video) => <MusicCard key={video.videoId} video={video} light={light} accentColor={branding.accentColor} />)}
                </div>
              </>
            )}
            {section === "newShorts" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Recently published</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>New shorts</h2>
                  </div>
                  <Link href="/library/shorts" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>All shorts</Link>
                </div>
                <div role="region" aria-label="New shorts" tabIndex={0} className={FEATURED_ROW_CLASS}>
                  {newShorts.map((short) => <ShortCard key={short.slug} short={short} light={light} accentColor={branding.accentColor} />)}
                </div>
              </>
            )}
            {section === "myList" && <MyListPanel colorMode={branding.colorMode} />}
            {section === "allBooks" && (
              <>
                <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>The collection</p>
                    <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>All books</h2>
                  </div>
                  <Link href="/library/books" className={`flex min-h-12 shrink-0 items-center rounded-xl border px-4 text-sm font-semibold ${light ? "border-slate-300 text-slate-700" : "border-slate-700 text-slate-200"}`}>Open book catalog</Link>
                </div>
                <LibraryGrid books={content.books} colorMode={branding.colorMode} accentColor={branding.accentColor} />
              </>
            )}
            {section === "topicCollections" && topicCollections.length > 0 && (
              <>
                <div className="mb-6">
                  <p className={`text-xs font-bold uppercase tracking-[0.2em] ${ACCENT_TEXT[branding.accentColor]}`}>Curated pathways</p>
                  <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>Explore by topic</h2>
                </div>
                <div className="space-y-8">
                  {topicCollections.map((collection) => (
                    <div key={collection.id}>
                      <h3 className={`text-lg font-bold ${light ? "text-slate-950" : "text-white"}`}>{collection.title}</h3>
                      {collection.description && <p className={`mt-1 max-w-3xl text-sm ${light ? "text-slate-600" : "text-slate-400"}`}>{collection.description}</p>}
                      <div role="region" aria-label={`${collection.title} resources`} tabIndex={0} className={`${FEATURED_ROW_CLASS} mt-4`}>
                        {collection.resources.map((resource) => {
                          const ref = resource.kind === "book"
                            ? resource.item.slug
                            : resource.kind === "video"
                              ? resource.item.videoId
                              : resource.item.id;
                          return <TopicResourceCard key={`${resource.kind}:${ref}`} resource={resource} branding={branding} />;
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
            </section>
          ))}
      </div>

      <section className={`mx-auto max-w-6xl border-t px-5 py-8 ${light ? "border-slate-200" : "border-slate-800"}`}>
        <div className="mb-3">
          <h2 className={`text-base font-bold ${light ? "text-slate-950" : "text-white"}`}>Share feedback</h2>
          <p className={`mt-1 text-sm ${light ? "text-slate-600" : "text-slate-400"}`}>Tell us what you think about the library.</p>
        </div>
        <CommunityFeedback resource={{ type: "library", id: "home" }} light={light} />
      </section>
    </main>
  );
}
