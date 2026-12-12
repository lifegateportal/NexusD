import "./library.css";
import { z } from "zod";
import { askLibrary, loadBook, loadPublicLibrary, loadShort } from "./api";
import type {
  BookDetail,
  PublicBook,
  PublicFaq,
  PublicLibraryFeed,
  PublicShort,
  PublicVideo,
  ShortDetail,
} from "./contracts";

type Route =
  | { page: "welcome" | "books" | "videos" | "answers" | "shorts" | "ask" }
  | { page: "book"; slug: string }
  | { page: "read"; slug: string; chapter: number }
  | { page: "short"; slug: string };

type Shelf = {
  savedBooks: string[];
  lastRead: { slug: string; chapter: number } | null;
};

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const ShelfSchema = z.object({
  savedBooks: z.array(z.string()).max(500),
  lastRead: z.object({
    slug: z.string(),
    chapter: z.number().int().min(0).max(199),
  }).strict().nullable(),
}).strict();

const SHELF_KEY = "pjdl-public-shelf-v1";
const ACCENTS: Record<PublicLibraryFeed["branding"]["accentColor"], string> = {
  amber: "#fbbf24",
  cyan: "#22d3ee",
  emerald: "#34d399",
  rose: "#fb7185",
  violet: "#a78bfa",
};
const NAV_ITEMS = [
  { page: "welcome", label: "Welcome", icon: "⌂" },
  { page: "books", label: "Books", icon: "▤" },
  { page: "videos", label: "Videos", icon: "▷" },
  { page: "answers", label: "Answers", icon: "?" },
  { page: "shorts", label: "Shorts", icon: "▸" },
  { page: "ask", label: "Ask PJDL", icon: "✳" },
] as const;

const page = document.querySelector<HTMLElement>("#library-content");
const desktopNav = document.querySelector<HTMLElement>("#desktop-nav");
const mobileNav = document.querySelector<HTMLElement>("#mobile-nav");
const logo = document.querySelector<HTMLImageElement>("#brand-logo");
const brandName = document.querySelector<HTMLElement>("#brand-name");
const brandTagline = document.querySelector<HTMLElement>("#brand-tagline");
const statusMessage = document.querySelector<HTMLElement>("#connection-status");
const actionStatus = document.querySelector<HTMLElement>("#action-status");
const refreshButton = document.querySelector<HTMLButtonElement>("#refresh-library");
const shareButton = document.querySelector<HTMLButtonElement>("#share-library");
const installButton = document.querySelector<HTMLButtonElement>("#install-app");
const dialogRoot = document.querySelector<HTMLElement>("#dialog-root");

if (!page || !desktopNav || !mobileNav || !logo || !brandName || !brandTagline || !statusMessage || !actionStatus || !refreshButton || !shareButton || !installButton || !dialogRoot) {
  throw new Error("The PJDL public library shell is incomplete.");
}

const content = page;
const desktopNavigation = desktopNav;
const mobileNavigation = mobileNav;
const brandLogo = logo;
const brandNameElement = brandName;
const brandTaglineElement = brandTagline;
const statusElement = statusMessage;
const actionStatusElement = actionStatus;
const refreshButtonElement = refreshButton;
const shareButtonElement = shareButton;
const installButtonElement = installButton;
const dialogRootElement = dialogRoot;

let feed: PublicLibraryFeed | null = null;
let route = parseRoute();
let bookQuery = "";
let videoQuery = "";
let selectedPlaylist = "";
let answerQuery = "";
let selectedCategory = "";
let playingVideoId = "";
let askQuestion = "";
let askAnswer: Awaited<ReturnType<typeof askLibrary>> | null = null;
let askError = "";
let askBusy = false;
let deferredInstallPrompt: InstallPromptEvent | null = null;
const bookDetails = new Map<string, BookDetail>();
const shortDetails = new Map<string, ShortDetail>();
const failedDetails = new Map<string, string>();
const pendingDetails = new Set<string>();

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function parseRoute(): Route {
  const [pathname, query = ""] = window.location.hash.replace(/^#/, "").split("?", 2);
  const parts = pathname.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  if (!parts.length || parts[0] === "welcome") return { page: "welcome" };
  if (["books", "videos", "answers", "shorts", "ask"].includes(parts[0])) {
    const nextRoute = { page: parts[0] } as Route;
    if (parts[0] === "videos" && query) {
      playingVideoId = new URLSearchParams(query).get("video") ?? "";
    }
    return nextRoute;
  }
  if (parts[0] === "book" && parts[1]) return { page: "book", slug: parts[1] };
  if (parts[0] === "read" && parts[1]) {
    const chapter = Number.parseInt(parts[2] ?? "0", 10);
    return { page: "read", slug: parts[1], chapter: Number.isInteger(chapter) && chapter >= 0 ? chapter : 0 };
  }
  if (parts[0] === "short" && parts[1]) return { page: "short", slug: parts[1] };
  return { page: "welcome" };
}

function routeHref(pageName: string, value?: string, chapter?: number): string {
  if (pageName === "book" && value) return `#/book/${encodeURIComponent(value)}`;
  if (pageName === "read" && value) return `#/read/${encodeURIComponent(value)}/${chapter ?? 0}`;
  if (pageName === "short" && value) return `#/short/${encodeURIComponent(value)}`;
  return `#/${pageName}`;
}

function readShelf(): Shelf {
  try {
    const raw = localStorage.getItem(SHELF_KEY);
    if (!raw) return { savedBooks: [], lastRead: null };
    const parsed = ShelfSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
    actionStatusElement.textContent = "Your saved PJDL bookshelf has an invalid format.";
  } catch {
    actionStatusElement.textContent = "Your saved PJDL bookshelf could not be read.";
  }
  return { savedBooks: [], lastRead: null };
}

function saveShelf(shelf: Shelf): void {
  const parsed = ShelfSchema.safeParse(shelf);
  if (!parsed.success) throw new Error("The PJDL bookshelf update is invalid.");
  localStorage.setItem(SHELF_KEY, JSON.stringify(parsed.data));
}

function formatTime(seconds: number): string {
  const wholeSeconds = Math.floor(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function imageTag(url: string | null | undefined, alt: string, className: string): string {
  return url
    ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" class="${className}" loading="lazy">`
    : "";
}

function bookCard(book: PublicBook, savedBooks: string[] = []): string {
  const readingMinutes = Math.ceil(book.wordCount / 200);
  const cover = book.coverImageUrl
    ? imageTag(book.coverImageUrl, `${book.title} cover`, "book-cover-image")
    : `<div class="book-cover-fallback accent-${book.coverAccent}"><span>${escapeHtml(book.authorName)}</span><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml(book.subtitle)}</small></div>`;
  return `<article class="book-card">
    <a class="book-cover-link" href="${routeHref("book", book.slug)}" aria-label="View ${escapeHtml(book.title)}">
      <div class="book-cover accent-${book.coverAccent}">${cover}<span class="cover-open">Explore book <b aria-hidden="true">→</b></span></div>
    </a>
    <div class="book-card-copy">
      <p class="eyebrow">${escapeHtml(book.authorName)}</p>
      <h3><a href="${routeHref("book", book.slug)}">${escapeHtml(book.title)}</a></h3>
      <p class="book-summary">${escapeHtml(book.synopsis)}</p>
      <div class="book-meta"><span>${book.chapterCount} chapters</span><span>${readingMinutes} min read</span></div>
      <button type="button" class="text-button" data-action="toggle-book" data-slug="${escapeHtml(book.slug)}">
        ${savedBooks.includes(book.slug) ? "Remove from my list" : "Add to my list"}
      </button>
    </div>
  </article>`;
}

function videoCard(video: PublicVideo): string {
  const isPlaying = playingVideoId === video.videoId;
  const player = isPlaying
    ? `<iframe class="video-player" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.videoId)}?rel=0&modestbranding=1&playsinline=1${video.sermonStartSeconds !== undefined ? `&start=${Math.floor(video.sermonStartSeconds)}` : ""}${video.sermonEndSeconds !== undefined ? `&end=${Math.floor(video.sermonEndSeconds)}` : ""}" title="${escapeHtml(video.title)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
    : `<button class="video-thumbnail" type="button" data-action="play-video" data-video-id="${escapeHtml(video.videoId)}" aria-label="Play ${escapeHtml(video.title)}">
        <img src="https://i.ytimg.com/vi/${encodeURIComponent(video.videoId)}/hqdefault.jpg" alt="" loading="lazy">
        <span class="play-icon" aria-hidden="true">▶</span>
      </button>`;
  return `<article class="video-card">
    <div class="video-frame">${player}</div>
    <div class="video-copy"><p class="eyebrow">${escapeHtml(video.playlists.join(" · ") || "PJDL teaching")}</p><h3>${escapeHtml(video.title)}</h3>
      ${isPlaying ? `<button type="button" class="text-button" data-action="close-video">Close video</button>` : ""}
    </div>
  </article>`;
}

function shortCard(short: PublicShort): string {
  const cover = short.thumbnailUrl
    ? imageTag(short.thumbnailUrl, "", "short-image")
    : `<div class="short-placeholder"><span>▶</span></div>`;
  return `<a class="short-card" href="${routeHref("short", short.slug)}">
    ${cover}
    <span class="short-shade"></span>
    <span class="short-copy"><span class="eyebrow">PJDL short</span><strong>${escapeHtml(short.title)}</strong>${short.videoTitle ? `<small>${escapeHtml(short.videoTitle)}</small>` : ""}</span>
    <span class="play-icon short-play" aria-hidden="true">▶</span>
  </a>`;
}

function sectionHeader(kicker: string, title: string, href: string, action: string): string {
  return `<div class="section-heading"><div><p class="eyebrow">${escapeHtml(kicker)}</p><h2>${escapeHtml(title)}</h2></div><a class="outline-button" href="${href}">${escapeHtml(action)} <span aria-hidden="true">→</span></a></div>`;
}

function emptyMessage(message: string): string {
  return `<div class="empty-state"><span aria-hidden="true">✦</span><p>${escapeHtml(message)}</p></div>`;
}

function featured<T>(items: T[], selected: string[], getId: (item: T) => string, limit = 4): T[] {
  const selectedItems = selected.flatMap((id) => {
    const item = items.find((candidate) => getId(candidate) === id);
    return item ? [item] : [];
  });
  return (selectedItems.length ? selectedItems : items).slice(0, limit);
}

function renderBookGrid(books: PublicBook[], query = ""): string {
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle
    ? books.filter((book) => [book.title, book.authorName, book.synopsis].some((value) => value.toLocaleLowerCase().includes(needle)))
    : books;
  const shelf = readShelf();
  return `<div class="search-bar"><span aria-hidden="true">⌕</span><input type="search" data-search="books" value="${escapeHtml(query)}" placeholder="Search books, authors, or topics" aria-label="Search books"></div>
    <p class="result-count">${matches.length} ${matches.length === 1 ? "book" : "books"} published</p>
    ${matches.length ? `<div class="book-grid">${matches.map((book) => bookCard(book, shelf.savedBooks)).join("")}</div>` : emptyMessage(needle ? "No books match your search." : "No books have been published yet.")}`;
}

function renderHome(): string {
  if (!feed) return "";
  const { branding, books: catalog, videos: videoCatalog, shorts: shortCatalog, faqs } = feed;
  const shelf = readShelf();
  const books = catalog.books;
  const videos = videoCatalog.videos;
  const shorts = shortCatalog.shorts;
  const releases = [...books].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 4);
  const sections: string[] = [];

  for (const section of branding.sections) {
    if (section === "featuredSermons") {
      const selected = featured(videos, branding.featuredSermonIds, (video) => video.videoId);
      sections.push(`<section class="content-section">${sectionHeader("Watch and learn", "Featured teaching", routeHref("videos"), "All videos")}
        ${selected.length ? `<div class="video-grid">${selected.map(videoCard).join("")}</div>` : emptyMessage("No published teaching is available yet.")}</section>`);
    } else if (section === "featuredShorts") {
      const selected = featured(shorts, branding.featuredShortSlugs, (short) => short.slug);
      sections.push(`<section class="content-section">${sectionHeader("Small moments, lasting insight", "Featured shorts", routeHref("shorts"), "All shorts")}
        ${selected.length ? `<div class="short-grid">${selected.map(shortCard).join("")}</div>` : emptyMessage("No published shorts are available yet.")}</section>`);
    } else if (section === "featuredBooks") {
      const selected = featured(books, branding.featuredBookSlugs, (book) => book.slug);
      if (selected.length) sections.push(`<section class="content-section">${sectionHeader("Read · reflect · grow", "Books selected for you", routeHref("books"), "Browse books")}
        <div class="book-grid">${selected.map((book) => bookCard(book, shelf.savedBooks)).join("")}</div></section>`);
    } else if (section === "newReleases" && releases.length) {
      sections.push(`<section class="content-section">${sectionHeader("Fresh from the library", "New releases", routeHref("books"), "View collection")}
        <div class="book-grid">${releases.map((book) => bookCard(book, shelf.savedBooks)).join("")}</div></section>`);
    } else if (section === "continueReading" && shelf.lastRead) {
      const lastBook = books.find((book) => book.slug === shelf.lastRead?.slug);
      if (lastBook) sections.push(`<section class="content-section resume-card">
        <div><p class="eyebrow">Pick up where you left off</p><h2>${escapeHtml(lastBook.title)}</h2><p>Chapter ${shelf.lastRead.chapter + 1}</p></div>
        <a class="primary-button" href="${routeHref("read", lastBook.slug, shelf.lastRead.chapter)}">Continue reading</a></section>`);
    } else if (section === "myList") {
      const saved = shelf.savedBooks.flatMap((slug) => {
        const book = books.find((candidate) => candidate.slug === slug);
        return book ? [book] : [];
      });
      if (saved.length) sections.push(`<section class="content-section">${sectionHeader("Your personal shelf", "My reading list", routeHref("books"), "Find a book")}
        <div class="book-grid">${saved.slice(0, 4).map((book) => bookCard(book, shelf.savedBooks)).join("")}</div></section>`);
    } else if (section === "allBooks" && books.length) {
      sections.push(`<section class="content-section">${sectionHeader("Explore the collection", "The library", routeHref("books"), "See all books")}
        <div class="book-grid">${books.slice(0, 4).map((book) => bookCard(book, shelf.savedBooks)).join("")}</div></section>`);
    } else if (section === "topicCollections") {
      const collections = branding.topicCollections.map((collection) => {
        const resources = collection.resources.flatMap((resource) => {
          if (resource.kind === "book") {
            const book = books.find((item) => item.slug === resource.ref);
            return book ? [bookCard(book, shelf.savedBooks)] : [];
          }
          if (resource.kind === "video") {
            const video = videos.find((item) => item.videoId === resource.ref);
            return video ? [videoCard(video)] : [];
          }
          const faq = faqs.faqs.find((item) => item.id === resource.ref);
          return faq ? [`<a class="topic-answer" href="${routeHref("answers")}"><span class="eyebrow">${escapeHtml(faq.category)}</span><strong>${escapeHtml(faq.question)}</strong><span>Read answer →</span></a>`] : [];
        });
        return resources.length ? `<article class="topic-collection"><div><p class="eyebrow">Curated collection</p><h3>${escapeHtml(collection.title)}</h3><p>${escapeHtml(collection.description)}</p></div><div class="topic-resources">${resources.slice(0, 3).join("")}</div></article>` : "";
      }).filter(Boolean);
      if (collections.length) sections.push(`<section class="content-section">${sectionHeader("Curated pathways", "Explore by topic", routeHref("books"), "Browse")}
        ${collections.join("")}</section>`);
    }
  }

  const cover = branding.coverImageUrl
    ? `<div class="hero-art">${imageTag(branding.coverImageUrl, "", "hero-cover")}<span class="hero-art-caption">A library made for discovery</span></div>`
    : `<div class="hero-art hero-art-fallback"><div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div><span class="hero-art-mark">${escapeHtml(branding.shortName.slice(0, 1))}</span><span class="hero-art-caption">Read · Listen · Discover</span></div>`;
  return `<section class="hero hero-${branding.heroLayout}">
      <div class="hero-copy"><p class="hero-kicker"><span>${escapeHtml(branding.shortName)}</span><i></i>${escapeHtml(branding.tagline)}</p>
        <h1>${escapeHtml(branding.title)}</h1><p class="hero-description">${escapeHtml(branding.description)}</p>
        <div class="hero-actions">
          ${branding.askLibraryEnabled ? `<a class="primary-button" href="${routeHref("ask")}">Ask the library <span aria-hidden="true">↗</span></a>` : ""}
          <a class="secondary-button" href="${routeHref("books")}">Explore books</a>
          <a class="secondary-button" href="${routeHref("videos")}">Watch teaching</a>
        </div>
      </div>${cover}
    </section>
    ${sections.join("")}`;
}

function renderPageHeader(kicker: string, title: string, description: string): string {
  return `<header class="page-heading"><p class="eyebrow">${escapeHtml(kicker)}</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></header>`;
}

function renderBooksPage(): string {
  if (!feed) return "";
  return `${renderPageHeader("The collection", "Books", "Explore the published books and continue reading at your own pace.")}${renderBookGrid(feed.books.books, bookQuery)}`;
}

function renderVideosPage(): string {
  if (!feed) return "";
  const allVideos = feed.videos.videos;
  const playlists = [...new Set(allVideos.flatMap((video) => video.playlists))].sort((a, b) => a.localeCompare(b));
  const query = videoQuery.trim().toLocaleLowerCase();
  const matching = allVideos.filter((video) => (
    (!query || video.title.toLocaleLowerCase().includes(query))
    && (!selectedPlaylist || video.playlists.includes(selectedPlaylist))
  ));
  const ordered = selectedPlaylist
    ? [...matching].sort((a, b) => (feed?.videos.playlistOrders[selectedPlaylist]?.indexOf(a.videoId) ?? Number.MAX_SAFE_INTEGER)
      - (feed?.videos.playlistOrders[selectedPlaylist]?.indexOf(b.videoId) ?? Number.MAX_SAFE_INTEGER))
    : matching;
  return `${renderPageHeader("Watch · listen · learn", "Video library", "Published teaching, organized for easy discovery.")}<div class="filter-row">
      <div class="search-bar"><span aria-hidden="true">⌕</span><input type="search" data-search="videos" value="${escapeHtml(videoQuery)}" placeholder="Search videos" aria-label="Search videos"></div>
      <label class="select-label"><span class="visually-hidden">Filter by playlist</span><select data-filter="playlist"><option value="">All playlists</option>${playlists.map((playlist) => `<option value="${escapeHtml(playlist)}"${selectedPlaylist === playlist ? " selected" : ""}>${escapeHtml(playlist)}</option>`).join("")}</select></label>
    </div><p class="result-count">${ordered.length} ${ordered.length === 1 ? "video" : "videos"}</p>
    ${ordered.length ? `<div class="video-grid">${ordered.map(videoCard).join("")}</div>` : emptyMessage("No videos match your filters.")}`;
}

function renderFaqSource(faq: PublicFaq): string {
  return `<div class="faq-sources"><p class="eyebrow">Sources</p>${faq.sources.map((source) => {
    if (source.kind === "video" && source.videoId) {
      return `<button type="button" class="source-card" data-action="faq-video" data-video-id="${escapeHtml(source.videoId)}"><strong>[${escapeHtml(source.ref)}] ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span></button>`;
    }
    const slug = source.href.split("/").filter(Boolean).at(-1) ?? "";
    const book = feed?.books.books.find((item) => item.slug === slug);
    return book
      ? `<a class="source-card" href="${routeHref("book", book.slug)}"><strong>[${escapeHtml(source.ref)}] Read ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span></a>`
      : `<div class="source-card"><strong>[${escapeHtml(source.ref)}] ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span></div>`;
  }).join("")}</div>`;
}

function renderAnswersPage(): string {
  if (!feed) return "";
  const categories = [...new Set(feed.faqs.faqs.map((faq) => faq.category))].sort((a, b) => a.localeCompare(b));
  const needle = answerQuery.trim().toLocaleLowerCase();
  const faqs = feed.faqs.faqs.filter((faq) => (
    (!selectedCategory || faq.category === selectedCategory)
    && (!needle || `${faq.question} ${faq.answer} ${faq.category}`.toLocaleLowerCase().includes(needle))
  ));
  return `${renderPageHeader("Grounded in published teaching", "Pastoral answers", "Clear answers with links back to books and teaching in this library.")}<div class="filter-row">
      <div class="search-bar"><span aria-hidden="true">⌕</span><input type="search" data-search="answers" value="${escapeHtml(answerQuery)}" placeholder="Search questions or topics" aria-label="Search pastoral answers"></div>
      <label class="select-label"><span class="visually-hidden">Filter by category</span><select data-filter="category"><option value="">All topics</option>${categories.map((category) => `<option value="${escapeHtml(category)}"${selectedCategory === category ? " selected" : ""}>${escapeHtml(category)}</option>`).join("")}</select></label>
    </div><p class="result-count">${faqs.length} ${faqs.length === 1 ? "answer" : "answers"}</p>
    ${faqs.length ? `<div class="faq-list">${faqs.map((faq) => `<details class="faq-item"><summary><span class="faq-category">${escapeHtml(faq.category)}</span><strong>${escapeHtml(faq.question)}</strong><span class="faq-toggle" aria-hidden="true">+</span></summary>
      <div class="faq-answer">${faq.synopsis ? `<p class="faq-synopsis">${escapeHtml(faq.synopsis)}</p>` : ""}<div class="faq-body">${escapeHtml(faq.answer)}</div>${renderFaqSource(faq)}</div></details>`).join("")}</div>` : emptyMessage("No published answers match your search.")}`;
}

function renderShortsPage(): string {
  if (!feed) return "";
  return `${renderPageHeader("Short, thoughtful teaching", "Video shorts", "Brief moments of insight from the PJDL collection.")}${feed.shorts.shorts.length
    ? `<div class="short-grid">${feed.shorts.shorts.map(shortCard).join("")}</div>`
    : emptyMessage("No shorts have been published yet.")}`;
}

function renderBookRoute(slug: string, chapterIndex?: number): string {
  const book = bookDetails.get(slug);
  if (!book) {
    loadDetail("book", slug);
    return detailPlaceholder(failedDetails.get(`book:${slug}`));
  }
  if (chapterIndex !== undefined) return renderReader(book, chapterIndex);
  const summary = feed?.books.books.find((item) => item.slug === slug);
  const saved = readShelf().savedBooks.includes(slug);
  const cover = imageTag(book.coverImageUrl ?? summary?.coverImageUrl, `${book.title} cover`, "detail-cover");
  return `<a class="back-link" href="${routeHref("books")}">← All books</a><section class="book-detail">
    <div class="detail-cover-wrap">${cover || `<div class="detail-cover-fallback accent-${summary?.coverAccent ?? "amber"}">${escapeHtml(book.title)}</div>`}</div>
    <div class="detail-copy"><p class="eyebrow">${escapeHtml(book.authorName)}</p><h1>${escapeHtml(book.title)}</h1>${book.subtitle ? `<p class="detail-subtitle">${escapeHtml(book.subtitle)}</p>` : ""}
      <p class="detail-stats">${book.chapters.length} chapters <span>·</span> ${book.totalWordCount.toLocaleString()} words</p>
      <div class="detail-actions"><a class="primary-button" href="${routeHref("read", slug, 0)}">Start reading</a><button type="button" class="secondary-button" data-action="toggle-book" data-slug="${escapeHtml(slug)}">${saved ? "Remove from my list" : "Add to my list"}</button></div>
      ${book.aboutAuthor ? `<p class="author-note">${escapeHtml(book.aboutAuthor)}</p>` : ""}
    </div>
  </section><div class="book-introduction">${book.introduction ? `<h2>Introduction</h2>${renderTextBlocks(book.introduction)}` : ""}
    <h2>Contents</h2><ol class="chapter-list">${book.chapters.map((chapter, index) => `<li><a href="${routeHref("read", slug, index)}"><span>${String(chapter.number).padStart(2, "0")}</span><strong>${escapeHtml(chapter.title)}</strong><span aria-hidden="true">→</span></a></li>`).join("")}</ol>
  </div>`;
}

function renderReader(book: BookDetail, chapterIndex: number): string {
  if (!book.chapters.length) return `<a class="back-link" href="${routeHref("book", book.slug)}">← Book details</a>${emptyMessage("This book does not have any published chapters yet.")}`;
  const index = Math.min(chapterIndex, book.chapters.length - 1);
  const chapter = book.chapters[index];
  try {
    saveShelf({ ...readShelf(), lastRead: { slug: book.slug, chapter: index } });
  } catch {
    actionStatusElement.textContent = "Reading progress could not be saved on this device.";
  }
  return `<a class="back-link" href="${routeHref("book", book.slug)}">← ${escapeHtml(book.title)}</a><article class="reader">
    <p class="eyebrow">Chapter ${chapter.number} of ${book.chapters.length}</p><h1>${escapeHtml(chapter.title)}</h1>
    <div class="reader-body">${chapter.sections.map((section) => `${section.heading ? `<h2>${escapeHtml(section.heading)}</h2>` : ""}${renderTextBlocks(section.body)}`).join("")}</div>
    ${chapter.keyTakeaways.length ? `<section class="reader-reflection"><h2>Key takeaways</h2><ul>${chapter.keyTakeaways.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
    ${chapter.reflectionQuestions.length ? `<section class="reader-reflection"><h2>Reflect</h2><ul>${chapter.reflectionQuestions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
    <div class="reader-pager">${index > 0 ? `<a class="secondary-button" href="${routeHref("read", book.slug, index - 1)}">Previous chapter</a>` : "<span></span>"}${index < book.chapters.length - 1 ? `<a class="primary-button" href="${routeHref("read", book.slug, index + 1)}">Next chapter <span aria-hidden=\"true\">→</span></a>` : `<a class="primary-button" href="${routeHref("book", book.slug)}">Finish book</a>`}</div>
  </article>`;
}

function renderTextBlocks(value: string): string {
  return value.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`).join("");
}

function renderShortRoute(slug: string): string {
  const short = shortDetails.get(slug);
  if (!short) {
    loadDetail("short", slug);
    return detailPlaceholder(failedDetails.get(`short:${slug}`));
  }
  const player = short.source.type === "youtube"
    ? `<iframe class="short-player" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(short.source.videoId)}?start=${Math.floor(short.startSeconds)}&end=${Math.floor(short.endSeconds)}&rel=0&playsinline=1" title="${escapeHtml(short.title)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
    : `<video class="short-player" controls playsinline preload="metadata" src="${escapeHtml(short.source.sourceUrl)}" data-start="${short.startSeconds}" data-end="${short.endSeconds}" aria-label="${escapeHtml(short.title)}"></video>`;
  return `<a class="back-link" href="${routeHref("shorts")}">← All shorts</a><article class="short-detail">
    <header><p class="eyebrow">PJDL · Short</p><h1>${escapeHtml(short.title)}</h1>${short.description ? `<p>${escapeHtml(short.description)}</p>` : ""}</header>
    <div class="short-player-frame">${player}</div>
    ${short.captions.length ? `<details class="transcript"><summary>Read the transcript</summary><ol>${short.captions.map((caption) => `<li><time>${formatTime(caption.startSeconds)}</time>${escapeHtml(caption.text)}</li>`).join("")}</ol></details>` : ""}
  </article>`;
}

function detailPlaceholder(error?: string): string {
  return error
    ? `<a class="back-link" href="${routeHref("welcome")}">← Library home</a><div class="error-state" role="alert">${escapeHtml(error)}</div>`
    : `<div class="detail-loading" role="status"><span class="loading-spinner"></span><p>Loading from the PJDL library…</p></div>`;
}

function loadDetail(kind: "book" | "short", slug: string): void {
  const key = `${kind}:${slug}`;
  if (pendingDetails.has(key) || failedDetails.has(key)) return;
  pendingDetails.add(key);
  const load = kind === "book" ? loadBook(slug) : loadShort(slug);
  void load.then((result) => {
    if (kind === "book" && "book" in result) bookDetails.set(slug, result.book);
    if (kind === "short" && "short" in result) shortDetails.set(slug, result.short);
  }).catch((error: unknown) => {
    failedDetails.set(key, error instanceof Error ? error.message : "Could not load this library item.");
  }).finally(() => {
    pendingDetails.delete(key);
    if (route.page === kind && "slug" in route && route.slug === slug) render();
    if (kind === "book" && route.page === "read" && route.slug === slug) render();
  });
}

function renderAskPage(): string {
  if (!feed?.branding.askLibraryEnabled) return `${renderPageHeader("Explore the library", "Ask PJDL", "Ask a question grounded in published books and teaching.")}${emptyMessage("Ask the library is not available right now.")}`;
  const answer = askAnswer
    ? `<section class="ask-answer"><p class="eyebrow">PJDL response</p><div>${renderTextBlocks(askAnswer.answer)}</div>${askAnswer.sources.length ? `<h2>Sources</h2><ul>${askAnswer.sources.map((source) => `<li><strong>${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span></li>`).join("")}</ul>` : ""}</section>`
    : "";
  return `${renderPageHeader("Grounded in published teaching", "Ask the library", "Ask a question and get a response grounded in PJDL books and sermons.")}<form id="ask-form" class="ask-form">
    <label for="ask-question">Your question</label><textarea id="ask-question" name="query" rows="4" minlength="2" maxlength="2000" required placeholder="What would you like to explore?">${escapeHtml(askQuestion)}</textarea>
    <button class="primary-button" type="submit" ${askBusy ? "disabled" : ""}>${askBusy ? "Searching the library…" : "Ask PJDL"}</button>
    ${askError ? `<p class="form-error" role="alert">${escapeHtml(askError)}</p>` : ""}
  </form>${answer}`;
}

function renderPageContent(): string {
  if (!feed) return `<div class="detail-loading" role="status"><span class="loading-spinner"></span><p>Loading your library…</p></div>`;
  switch (route.page) {
    case "welcome": return renderHome();
    case "books": return renderBooksPage();
    case "videos": return renderVideosPage();
    case "answers": return renderAnswersPage();
    case "shorts": return renderShortsPage();
    case "ask": return renderAskPage();
    case "book": return renderBookRoute(route.slug);
    case "read": return renderBookRoute(route.slug, route.chapter);
    case "short": return renderShortRoute(route.slug);
  }
}

function renderNavigation(): void {
  if (!feed) return;
  const { branding } = feed;
  const links = NAV_ITEMS.filter((item) => item.page !== "ask" || branding.askLibraryEnabled);
  const logoContent = branding.logoImageUrl
    ? imageTag(branding.logoImageUrl, "", "navigation-logo")
    : `<span class="navigation-monogram">${escapeHtml(branding.shortName.slice(0, 1))}</span>`;
  const navLinks = links.map((item) => `<a href="${routeHref(item.page)}" class="nav-link${route.page === item.page ? " is-active" : ""}"><span class="nav-icon" aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`).join("");
  desktopNavigation.innerHTML = `<a class="sidebar-brand" href="${routeHref("welcome")}">${logoContent}<span><small>${escapeHtml(branding.shortName)}</small><strong>${escapeHtml(branding.title)}</strong></span></a><nav>${navLinks}</nav><p class="sidebar-note">Explore the books. Ask questions grounded in the author's words.</p>`;
  mobileNavigation.innerHTML = links.map((item) => `<a href="${routeHref(item.page)}" class="mobile-nav-link${route.page === item.page ? " is-active" : ""}"><span class="mobile-nav-icon" aria-hidden="true">${item.page === "welcome" && branding.logoImageUrl ? logoContent : item.icon}</span><span>${item.label}</span></a>`).join("");
}

function render(): void {
  if (feed) {
    const branding = feed.branding;
    document.documentElement.dataset.mode = branding.colorMode;
    document.documentElement.style.setProperty("--accent", ACCENTS[branding.accentColor]);
    brandLogo.src = branding.logoImageUrl ?? "/icons/pjdl.svg";
    brandLogo.alt = branding.logoImageUrl ? branding.title : "PJDL";
    brandNameElement.textContent = branding.shortName;
    brandTaglineElement.textContent = branding.tagline;
    document.title = `${branding.title} · ${branding.shortName}`;
    renderNavigation();
  }
  content.innerHTML = renderPageContent();
  updateVideoPlayback();
}

async function refreshFeed(showMessage = true): Promise<void> {
  if (showMessage) statusElement.textContent = "Refreshing PJDL content…";
  try {
    const updatedFeed = await loadPublicLibrary();
    feed = updatedFeed;
    bookDetails.clear();
    shortDetails.clear();
    failedDetails.clear();
    render();
    statusElement.textContent = showMessage ? "PJDL content is up to date." : "";
  } catch (error) {
    statusElement.textContent = "";
    if (!feed) {
      content.innerHTML = `<div class="connection-error"><p class="eyebrow">Library unavailable</p><h1>We couldn't connect to PJDL</h1><p>${escapeHtml(error instanceof Error ? error.message : "Please try again in a moment.")}</p><button class="primary-button" data-action="retry">Try again</button></div>`;
    } else if (showMessage) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not refresh PJDL content.";
    }
  }
}

function updateVideoPlayback(): void {
  const video = content.querySelector<HTMLVideoElement>("video[data-start][data-end]");
  if (!video) return;
  const start = Number(video.dataset.start);
  const end = Number(video.dataset.end);
  video.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(start) && start > 0) video.currentTime = start;
  }, { once: true });
  video.addEventListener("timeupdate", () => {
    if (Number.isFinite(end) && video.currentTime >= end) {
      video.pause();
      video.currentTime = end;
    }
  });
}

function onPageClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const control = target.closest<HTMLElement>("[data-action]");
  if (!control) return;
  const action = control.dataset.action;
  if (action === "play-video" || action === "faq-video") {
    playingVideoId = control.dataset.videoId ?? "";
    window.location.hash = routeHref("videos").slice(1);
    return;
  }
  if (action === "close-video") {
    playingVideoId = "";
    render();
    return;
  }
  if (action === "toggle-book") {
    const slug = control.dataset.slug;
    if (!slug) return;
    try {
      const shelf = readShelf();
      const savedBooks = shelf.savedBooks.includes(slug)
        ? shelf.savedBooks.filter((savedSlug) => savedSlug !== slug)
        : [...shelf.savedBooks, slug];
      saveShelf({ ...shelf, savedBooks });
      render();
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not update your reading list.";
    }
    return;
  }
  if (action === "retry") void refreshFeed();
}

function onPageInput(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.dataset.search) return;
  const searchKey = input.dataset.search;
  const cursor = input.selectionStart ?? input.value.length;
  if (searchKey === "books") bookQuery = input.value;
  if (searchKey === "videos") videoQuery = input.value;
  if (searchKey === "answers") answerQuery = input.value;
  render();
  const nextInput = content.querySelector<HTMLInputElement>(`[data-search="${searchKey}"]`);
  nextInput?.focus();
  nextInput?.setSelectionRange(cursor, cursor);
}

async function onPageSubmit(event: SubmitEvent): Promise<void> {
  const target = event.target;
  if (!(target instanceof HTMLFormElement) || target.id !== "ask-form") return;
  event.preventDefault();
  const data = new FormData(target);
  const query = String(data.get("query") ?? "").trim();
  if (query.length < 2) {
    askError = "Enter a question with at least two characters.";
    render();
    return;
  }
  askQuestion = query;
  askBusy = true;
  askError = "";
  askAnswer = null;
  render();
  try {
    askAnswer = await askLibrary(query);
  } catch (error) {
    askError = error instanceof Error ? error.message : "Could not answer your question.";
  } finally {
    askBusy = false;
    if (route.page === "ask") render();
  }
}

function onPageChange(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  if (target.dataset.filter === "playlist") selectedPlaylist = target.value;
  if (target.dataset.filter === "category") selectedCategory = target.value;
  render();
}

function hideInstallButtonWhenStandalone(): void {
  const standaloneNavigator = navigator as Navigator & { standalone?: boolean };
  if (window.matchMedia("(display-mode: standalone)").matches || standaloneNavigator.standalone) {
    installButtonElement.hidden = true;
  }
}

function showInstallInstructions(): void {
  const appleTouchDevice = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const instructions = appleTouchDevice
    ? "In Safari, tap Share, then choose Add to Home Screen."
    : "Open your browser menu and choose Install app or Add to Home Screen.";
  dialogRootElement.innerHTML = `<div class="dialog-backdrop" data-close-dialog></div><section class="install-dialog" role="dialog" aria-modal="true" aria-labelledby="install-title"><h2 id="install-title">Add PJDL to your Home Screen</h2><p>${instructions}</p><button class="primary-button" type="button" data-close-dialog>Close</button></section>`;
}

window.addEventListener("hashchange", () => {
  route = parseRoute();
  render();
  document.querySelector("#library-main")?.scrollTo({ top: 0 });
});
content.addEventListener("click", onPageClick);
content.addEventListener("input", onPageInput);
content.addEventListener("submit", (event) => void onPageSubmit(event));
content.addEventListener("change", onPageChange);
dialogRootElement.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("[data-close-dialog]")) dialogRootElement.replaceChildren();
});
refreshButtonElement.addEventListener("click", () => void refreshFeed());
shareButtonElement.addEventListener("click", async () => {
  try {
    if (navigator.share) {
      await navigator.share({ title: document.title, url: window.location.origin });
    } else {
      await navigator.clipboard.writeText(window.location.origin);
      actionStatusElement.textContent = "PJDL link copied.";
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not share the PJDL link.";
    }
  }
});
installButtonElement.addEventListener("click", async () => {
  if (!deferredInstallPrompt) {
    showInstallInstructions();
    return;
  }
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") installButtonElement.hidden = true;
  } catch (error) {
    actionStatusElement.textContent = error instanceof Error ? error.message : "Could not open the install prompt.";
    showInstallInstructions();
  }
});
window.addEventListener("beforeinstallprompt", (event: Event) => {
  event.preventDefault();
  deferredInstallPrompt = event as InstallPromptEvent;
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installButtonElement.hidden = true;
});
window.addEventListener("online", () => void refreshFeed(false));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && navigator.onLine) void refreshFeed(false);
});

hideInstallButtonWhenStandalone();
void refreshFeed(false);

if ("serviceWorker" in navigator && !import.meta.env.DEV) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      actionStatusElement.textContent = error instanceof Error
        ? `Home-screen install is unavailable: ${error.message}`
        : "Home-screen install is unavailable in this browser.";
    });
  });
}
