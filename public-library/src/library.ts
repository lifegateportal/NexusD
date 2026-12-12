import "./library.css";
import { z } from "zod";
import {
  AskRequestSchema,
  askLibrary,
  downloadBookEpub,
  loadBook,
  loadPublicLibrary,
  loadShort,
  loadTrailer,
} from "./api";
import type { AskRequestOptions } from "./api";
import { loadYouTubeApi } from "../../lib/youtube-iframe-api";
import type { YouTubePlayerInstance } from "../../lib/youtube-iframe-api";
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
  | { page: "welcome" | "books" | "videos" | "answers" | "shorts" | "trailers" | "ask" }
  | { page: "book"; slug: string }
  | { page: "read"; slug: string; chapter: number }
  | { page: "short" | "trailer"; slug: string };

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
const ReaderPreferencesSchema = z.object({
  theme: z.enum(["night", "parchment", "paper"]),
  fontSize: z.number().int().min(1).max(5),
  lineHeight: z.number().int().min(1).max(3),
  fontFamily: z.enum(["serif", "sans"]),
  bionicMode: z.boolean(),
}).strict();
const ReaderBookmarkSchema = z.object({
  id: z.string(),
  chapterIndex: z.number().int().min(0).max(199),
  paragraphText: z.string().max(120),
  addedAt: z.string().datetime(),
}).strict();
const ReaderAnnotationSchema = z.object({
  id: z.string(),
  slug: z.string(),
  chapterIndex: z.number().int().min(0).max(199),
  chapterTitle: z.string(),
  selectedText: z.string().min(1).max(600),
  note: z.string().max(2000),
  color: z.enum(["amber", "rose", "sky", "emerald"]),
  createdAt: z.number().finite(),
}).strict();
const ReaderPositionSchema = z.object({
  chapterIndex: z.number().int().min(0).max(199),
  scrollPercentage: z.number().min(0).max(1),
  lastReadAt: z.string().datetime(),
}).strict();
const AskHistorySourceSchema = z.object({
  ref: z.string(),
  kind: z.enum(["book", "video"]),
  title: z.string(),
  excerpt: z.string(),
  href: z.string().optional(),
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
  startSeconds: z.number().optional(),
  endSeconds: z.number().optional(),
}).strict();
const AskHistoryMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  sources: z.array(AskHistorySourceSchema).optional(),
  outline: z.boolean().optional(),
  transcript: z.boolean().optional(),
  artifactTitle: z.string().min(1).max(300).optional(),
}).strict();
const AskConversationSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  updatedAt: z.string().datetime(),
  messages: z.array(AskHistoryMessageSchema).max(1000),
}).strict();
const AskConversationsSchema = z.array(AskConversationSchema).max(100);

const SHELF_KEY = "pjdl-public-shelf-v1";
const READER_SETTINGS_KEY = "nexus_reader_settings";
const ASK_CONVERSATIONS_KEY = "nexus-library-ask-conversations-v1";
const ASK_ACTIVE_CHAT_KEY = "nexus-library-ask-active-chat-v1";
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
  { page: "trailers", label: "Trailers", icon: "▶" },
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
let answerPage = 0;
let playingVideoId = "";
let faqVideoId = "";
let trailerMomentIndex = 0;
let readerSpeechActive = false;
let readerScrollTimer: number | undefined;
let activeAskVideoId = "";
let askScope: AskRequestOptions["scope"] = "all";
let askPurpose: AskRequestOptions["purpose"] = "chat";
let askBookSlug = "";
let askChapterNumber: number | undefined;
let askVideoId = "";
let askBookLoading = false;
let askConversations = loadAskConversations();
let activeAskConversationId = loadActiveAskConversation(askConversations);
const restoredAskMessages = askConversations.find((conversation) => conversation.id === activeAskConversationId)?.messages ?? [];
let askQuestion = [...restoredAskMessages].reverse().find((message) => message.role === "user")?.content ?? "";
const restoredAskAnswer = [...restoredAskMessages].reverse().find((message) => message.role === "assistant");
let askAnswer: Awaited<ReturnType<typeof askLibrary>> | null = restoredAskAnswer
  ? { answer: restoredAskAnswer.content, sources: restoredAskAnswer.sources ?? [] }
  : null;
let askError = "";
let askBusy = false;
let deferredInstallPrompt: InstallPromptEvent | null = null;
const bookDetails = new Map<string, BookDetail>();
const shortDetails = new Map<string, ShortDetail>();
const trailerDetails = new Map<string, Awaited<ReturnType<typeof loadTrailer>>["trailer"]>();
const failedDetails = new Map<string, string>();
const pendingDetails = new Set<string>();
const shortYouTubePlayers = new Map<string, { player: YouTubePlayerInstance; timer: number }>();
let readerPreferences = loadReaderPreferences();

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function safeExternalUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.hostname === "nexusdirector.epicglobal.app" && url.pathname.startsWith("/library")) return null;
    return url.href;
  } catch {
    return null;
  }
}

function externalAttributionLink(url: string | undefined, label: string): string {
  const safeUrl = safeExternalUrl(url);
  return safeUrl
    ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`
    : escapeHtml(label);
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
  if (["books", "videos", "answers", "shorts", "trailers", "ask"].includes(parts[0])) {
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
  if (parts[0] === "trailer" && parts[1]) return { page: "trailer", slug: parts[1] };
  return { page: "welcome" };
}

function routeHref(pageName: string, value?: string, chapter?: number): string {
  if (pageName === "book" && value) return `#/book/${encodeURIComponent(value)}`;
  if (pageName === "read" && value) return `#/read/${encodeURIComponent(value)}/${chapter ?? 0}`;
  if (pageName === "short" && value) return `#/short/${encodeURIComponent(value)}`;
  if (pageName === "trailer" && value) return `#/trailer/${encodeURIComponent(value)}`;
  return `#/${pageName}`;
}

function readShelf(): Shelf {
  try {
    const raw = localStorage.getItem(SHELF_KEY);
    if (!raw) return { savedBooks: [], lastRead: null };
    const parsed = ShelfSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return { savedBooks: parsed.data.savedBooks, lastRead: parsed.data.lastRead ?? null };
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

function loadAskConversations(): z.infer<typeof AskConversationSchema>[] {
  try {
    const raw = localStorage.getItem(ASK_CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = AskConversationsSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
    actionStatusElement.textContent = "Saved Ask PJDL conversations have an invalid format.";
  } catch {
    actionStatusElement.textContent = "Saved Ask PJDL conversations could not be loaded.";
  }
  return [];
}

function loadActiveAskConversation(conversations: z.infer<typeof AskConversationSchema>[]): string {
  try {
    const savedId = localStorage.getItem(ASK_ACTIVE_CHAT_KEY);
    return conversations.some((conversation) => conversation.id === savedId) ? savedId ?? "" : "";
  } catch {
    actionStatusElement.textContent = "The active Ask PJDL conversation could not be restored.";
    return "";
  }
}

function saveAskConversations(conversations: z.infer<typeof AskConversationSchema>[], activeId: string): void {
  const parsed = AskConversationsSchema.safeParse(conversations);
  if (!parsed.success) throw new Error("The saved conversation update is invalid.");
  localStorage.setItem(ASK_CONVERSATIONS_KEY, JSON.stringify(parsed.data));
  if (activeId) localStorage.setItem(ASK_ACTIVE_CHAT_KEY, activeId);
  else localStorage.removeItem(ASK_ACTIVE_CHAT_KEY);
}

function loadReaderPreferences(): z.infer<typeof ReaderPreferencesSchema> {
  const defaults = {
    theme: "paper" as const,
    fontSize: 3,
    lineHeight: 2,
    fontFamily: "serif" as const,
    bionicMode: false,
  };
  try {
    const raw = localStorage.getItem(READER_SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = ReaderPreferencesSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
    actionStatusElement.textContent = "Your reader settings have an invalid format.";
  } catch {
    actionStatusElement.textContent = "Your reader settings could not be loaded.";
  }
  return defaults;
}

function readReaderBookmarks(slug: string): z.infer<typeof ReaderBookmarkSchema>[] {
  try {
    const raw = localStorage.getItem(`nexus_reader_bm_${slug}`);
    if (!raw) return [];
    const parsed = z.array(ReaderBookmarkSchema).max(50).safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
    actionStatusElement.textContent = "Saved reading bookmarks have an invalid format.";
  } catch {
    actionStatusElement.textContent = "Saved reading bookmarks could not be loaded.";
  }
  return [];
}

function readReaderPosition(slug: string): z.infer<typeof ReaderPositionSchema> | null {
  try {
    const raw = localStorage.getItem(`nexus_reader_pos_${slug}`);
    if (!raw) return null;
    const parsed = ReaderPositionSchema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
    actionStatusElement.textContent = "Saved reading progress has an invalid format.";
  } catch {
    actionStatusElement.textContent = "Saved reading progress could not be loaded.";
  }
  return null;
}

function saveReaderBookmarks(slug: string, bookmarks: z.infer<typeof ReaderBookmarkSchema>[]): void {
  const parsed = z.array(ReaderBookmarkSchema).max(50).safeParse(bookmarks);
  if (!parsed.success) throw new Error("The reading bookmark update is invalid.");
  localStorage.setItem(`nexus_reader_bm_${slug}`, JSON.stringify(parsed.data));
}

function readReaderAnnotations(slug: string): z.infer<typeof ReaderAnnotationSchema>[] {
  try {
    const raw = localStorage.getItem(`nx-ann-${slug}`);
    if (!raw) return [];
    const parsed = z.array(ReaderAnnotationSchema).max(1000).safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
    actionStatusElement.textContent = "Saved reading notes have an invalid format.";
  } catch {
    actionStatusElement.textContent = "Saved reading notes could not be loaded.";
  }
  return [];
}

function saveReaderAnnotations(slug: string, annotations: z.infer<typeof ReaderAnnotationSchema>[]): void {
  const parsed = z.array(ReaderAnnotationSchema).max(1000).safeParse(annotations);
  if (!parsed.success) throw new Error("The reading note update is invalid.");
  localStorage.setItem(`nx-ann-${slug}`, JSON.stringify(parsed.data));
}

function saveReaderPosition(slug: string, chapterIndex: number, scrollPercentage: number): void {
  const value = ReaderPositionSchema.safeParse({
    chapterIndex,
    scrollPercentage,
    lastReadAt: new Date().toISOString(),
  });
  if (!value.success) throw new Error("The reading progress update is invalid.");
  localStorage.setItem(`nexus_reader_pos_${slug}`, JSON.stringify(value.data));
}

function saveVisibleReaderPosition(): void {
  const reader = content.querySelector<HTMLElement>("[data-reader-content]");
  const main = document.querySelector<HTMLElement>("#library-main");
  if (!reader || !main) return;
  const slug = reader.dataset.slug;
  const chapterIndex = Number(reader.dataset.index);
  if (!slug || !Number.isInteger(chapterIndex)) {
    actionStatusElement.textContent = "Reading progress could not be saved because the chapter data is invalid.";
    return;
  }
  const maxScroll = Math.max(0, main.scrollHeight - main.clientHeight);
  try {
    saveReaderPosition(slug, chapterIndex, maxScroll ? main.scrollTop / maxScroll : 0);
  } catch (error) {
    actionStatusElement.textContent = error instanceof Error ? error.message : "Reading progress could not be saved.";
  }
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
      const active = faqVideoId === `${faq.id}:${source.ref}`;
      const player = active
        ? `<div class="faq-source-player"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(source.videoId)}?start=${Math.floor(source.startSeconds ?? 0)}&rel=0&playsinline=1" title="${escapeHtml(source.title)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`
        : "";
      return `<div class="source-card" id="faq-source-card-${escapeHtml(faq.id)}-${escapeHtml(source.ref)}">
        <button type="button" data-action="faq-video" data-faq-id="${escapeHtml(faq.id)}" data-source-ref="${escapeHtml(source.ref)}"><strong>[${escapeHtml(source.ref)}] ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span><span class="source-play">${active ? "Close video" : `Play here${source.startSeconds !== undefined ? ` · ${formatTime(source.startSeconds)}` : ""}`}</span></button>
        ${player}
      </div>`;
    }
    const bookSource = resolveAskBookSource(source.href);
    const slug = bookSource?.slug ?? "";
    const book = feed?.books.books.find((item) => item.slug === slug);
    return book
      ? `<a class="source-card" id="faq-source-card-${escapeHtml(faq.id)}-${escapeHtml(source.ref)}" href="${routeHref("book", book.slug)}"><strong>[${escapeHtml(source.ref)}] Read ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span></a>`
      : `<div class="source-card" id="faq-source-card-${escapeHtml(faq.id)}-${escapeHtml(source.ref)}"><strong>[${escapeHtml(source.ref)}] ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span></div>`;
  }).join("")}</div>`;
}

function formatFaqLine(line: string, faq: PublicFaq): string {
  return escapeHtml(line)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[(S\d+)\]/g, (_match, ref: string) => {
      const source = faq.sources.find((item) => item.ref === ref);
      if (!source) return `[${escapeHtml(ref)}]`;
      return `<button class="citation-link" type="button" data-action="faq-citation" data-faq-id="${escapeHtml(faq.id)}" data-source-ref="${escapeHtml(ref)}">[${escapeHtml(ref)}]</button>`;
    });
}

function renderFaqAnswer(faq: PublicFaq): string {
  const paragraphs = faq.answer.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const answer = paragraphs.map((paragraph) => {
    const lines = paragraph.split("\n");
    const heading = lines[0].match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      return `<section><h3>${formatFaqLine(heading[1], faq)}</h3>${lines.slice(1).map((line) => `<p>${formatFaqLine(line.replace(/^[-*]\s+/, ""), faq)}</p>`).join("")}</section>`;
    }
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      return `<ul>${lines.map((line) => `<li>${formatFaqLine(line.replace(/^[-*]\s+/, ""), faq)}</li>`).join("")}</ul>`;
    }
    if (lines.every((line) => /^\d+[.)]\s+/.test(line))) {
      return `<ol>${lines.map((line) => `<li>${formatFaqLine(line.replace(/^\d+[.)]\s+/, ""), faq)}</li>`).join("")}</ol>`;
    }
    return `<p>${lines.map((line) => formatFaqLine(line, faq)).join("<br>")}</p>`;
  }).join("");
  return `${faq.synopsis ? `<p class="faq-synopsis"><strong>In brief:</strong> ${formatFaqLine(faq.synopsis, faq)}</p>` : ""}${answer}`;
}

function renderAnswersPage(): string {
  if (!feed) return "";
  const categories = [...new Set(feed.faqs.faqs.map((faq) => faq.category))].sort((a, b) => a.localeCompare(b));
  const needle = answerQuery.trim().toLocaleLowerCase();
  const faqs = feed.faqs.faqs.filter((faq) => (
    (!selectedCategory || faq.category === selectedCategory)
    && (!needle || `${faq.question} ${faq.answer} ${faq.category}`.toLocaleLowerCase().includes(needle))
  ));
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(faqs.length / pageSize));
  answerPage = Math.min(answerPage, pageCount - 1);
  const pageFaqs = faqs.slice(answerPage * pageSize, (answerPage + 1) * pageSize);
  const groups = new Map<string, PublicFaq[]>();
  for (const faq of pageFaqs) groups.set(faq.category, [...(groups.get(faq.category) ?? []), faq]);
  const categoryCounts = new Map<string, number>();
  for (const faq of faqs) categoryCounts.set(faq.category, (categoryCounts.get(faq.category) ?? 0) + 1);
  return `${renderPageHeader("Grounded in published teaching", "Pastoral answers", "Clear answers with links back to books and teaching in this library.")}<div class="filter-row">
      <div class="search-bar"><span aria-hidden="true">⌕</span><input type="search" data-search="answers" value="${escapeHtml(answerQuery)}" placeholder="Search questions or topics" aria-label="Search pastoral answers"></div>
      <label class="select-label"><span class="visually-hidden">Filter by category</span><select data-filter="category"><option value="">All topics</option>${categories.map((category) => `<option value="${escapeHtml(category)}"${selectedCategory === category ? " selected" : ""}>${escapeHtml(category)}</option>`).join("")}</select></label>
    </div><p class="result-count">Showing ${faqs.length ? answerPage * pageSize + 1 : 0}–${Math.min((answerPage + 1) * pageSize, faqs.length)} of ${faqs.length} answers</p>
    ${faqs.length ? `<div class="faq-groups">${[...groups].map(([category, items]) => `<details class="faq-group"${selectedCategory ? " open" : ""}>
      <summary><strong>${escapeHtml(category)}</strong><span>${categoryCounts.get(category) ?? items.length} ${(categoryCounts.get(category) ?? items.length) === 1 ? "answer" : "answers"}</span></summary>
      <div class="faq-list">${items.map((faq) => `<details class="faq-item" id="pastoral-answer-${escapeHtml(faq.id)}"><summary><span class="faq-category">${escapeHtml(faq.category)}</span><strong>${escapeHtml(faq.question)}</strong><span class="faq-toggle" aria-hidden="true">+</span></summary>
        <div class="faq-answer">${renderFaqAnswer(faq)}${renderFaqSource(faq)}</div></details>`).join("")}</div></details>`).join("")}</div>
      <nav class="pagination" aria-label="Pastoral answer pages">
        <button type="button" class="secondary-button" data-action="faq-page" data-index="${Math.max(0, answerPage - 1)}" ${answerPage === 0 ? "disabled" : ""}>Previous</button>
        <span>Page ${answerPage + 1} of ${pageCount}</span>
        <button type="button" class="secondary-button" data-action="faq-page" data-index="${Math.min(pageCount - 1, answerPage + 1)}" ${answerPage + 1 >= pageCount ? "disabled" : ""}>Next</button>
      </nav>` : emptyMessage(feed.faqs.faqs.length ? "No published answers match your search." : "No pastoral answers have been published yet.")}`;
}

function renderShortsPage(): string {
  if (!feed) return "";
  return `${renderPageHeader("Short, thoughtful teaching", "Video shorts", "Brief moments of insight from the PJDL collection.")}${feed.shorts.shorts.length
    ? `<div class="short-grid">${feed.shorts.shorts.map(shortCard).join("")}</div>`
    : emptyMessage("No shorts have been published yet.")}`;
}

function renderTrailersPage(): string {
  if (!feed) return "";
  const trailers = feed.trailers.trailers;
  return `${renderPageHeader("Watch · share · discover", "Trailers", "Watch published promotional trailers from the PJDL collection.")}${trailers.length
    ? `<div class="trailer-grid">${trailers.map((trailer) => `<a class="trailer-card" href="${routeHref("trailer", trailer.slug)}">
      <span class="eyebrow">${escapeHtml(trailer.aspectRatio.replace(":", " : "))} · ${trailer.sourceType === "youtube" ? "YouTube sequence" : "Rendered video"}</span>
      <strong>${escapeHtml(trailer.title)}</strong><span>Published ${escapeHtml(new Date(trailer.updatedAt).toLocaleDateString())}</span>
      <span class="primary-button">Watch trailer <b aria-hidden="true">→</b></span>
    </a>`).join("")}</div>`
    : emptyMessage("No trailers have been published yet.")}`;
}

function renderTrailerRoute(slug: string): string {
  const trailer = trailerDetails.get(slug);
  if (!trailer) {
    loadDetail("trailer", slug);
    return detailPlaceholder(failedDetails.get(`trailer:${slug}`));
  }
  const momentIndex = Math.min(trailerMomentIndex, Math.max(0, trailer.moments.length - 1));
  const moment = trailer.moments[momentIndex];
  if (!moment) return `${emptyMessage("This trailer has no playable moments.")}`;
  const ratio = trailer.aspectRatio.replace(":", " / ");
  const frame = moment.frame ?? { fit: "cover" as const, cropX: 50, cropY: 50, zoom: 1 };
  const playerStyle = `object-fit:${frame.fit};transform:scale(${frame.zoom});transform-origin:${frame.cropX}% ${frame.cropY}%`;
  const player = trailer.sourceType === "youtube" && trailer.videoId
    ? `<iframe class="trailer-player" style="${playerStyle}" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer.videoId)}?start=${Math.floor(moment.startSeconds)}&end=${Math.floor(moment.endSeconds)}&rel=0&playsinline=1" title="${escapeHtml(trailer.title)} · ${escapeHtml(moment.title)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
    : trailer.videoUrl
      ? `<video class="trailer-player" controls playsinline preload="metadata" src="${escapeHtml(trailer.videoUrl)}" aria-label="${escapeHtml(trailer.title)}"></video>`
      : `<p class="error-state" role="alert">This trailer does not have a playable video source.</p>`;
  return `<a class="back-link" href="${routeHref("trailers")}">← All trailers</a>
    <article class="trailer-detail">
      <header><p class="eyebrow">PJDL · Trailer</p><h1>${escapeHtml(trailer.title)}</h1></header>
      <div class="trailer-stage trailer-in-${moment.transitionIn}" style="aspect-ratio:${escapeHtml(ratio)};--trailer-transition-duration:${moment.transitionDurationSeconds}s">${player}
        ${trailer.headline ? `<span class="trailer-headline">${escapeHtml(trailer.headline)}</span>` : ""}
        ${trailer.brandLine ? `<span class="trailer-brandline">${escapeHtml(trailer.brandLine)}</span>` : ""}
        ${trailer.callToAction ? `<span class="trailer-cta">${escapeHtml(trailer.callToAction)}</span>` : ""}
      </div>
      <section class="trailer-moment-info"><p class="eyebrow">Clip ${momentIndex + 1} of ${trailer.moments.length}</p><h2>${escapeHtml(moment.title)}</h2>${moment.hook ? `<p>${escapeHtml(moment.hook)}</p>` : ""}</section>
      ${trailer.moments.length > 1 ? `<nav class="trailer-moments" aria-label="Trailer clips">${trailer.moments.map((item, index) => `<button type="button" class="secondary-button${index === momentIndex ? " is-active" : ""}" data-action="trailer-moment" data-index="${index}" aria-current="${index === momentIndex ? "true" : "false"}"><span>${index + 1}</span><strong>${escapeHtml(item.title)}</strong></button>`).join("")}</nav>` : ""}
      ${trailer.musicTracks.length ? `<details class="trailer-soundtrack"><summary>Soundtrack and attribution (${trailer.musicTracks.length})</summary><ul>${trailer.musicTracks.map((track) => `<li><strong>${escapeHtml(track.fileName)}</strong><audio controls preload="none" src="${escapeHtml(track.audioUrl)}" aria-label="Soundtrack ${escapeHtml(track.fileName)}"></audio><p>Music by ${externalAttributionLink(track.creatorUrl, track.creatorName)} · ${externalAttributionLink(track.licenseUrl, track.licenseName)} · ${externalAttributionLink(track.providerPageUrl, "Track details")}</p></li>`).join("")}</ul></details>` : ""}
    </article>`;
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
      <div class="detail-actions"><a class="primary-button" href="${routeHref("read", slug, 0)}">Start reading</a><button type="button" class="secondary-button" data-action="download-epub" data-slug="${escapeHtml(slug)}">Download EPUB</button><button type="button" class="secondary-button" data-action="toggle-book" data-slug="${escapeHtml(slug)}">${saved ? "Remove from my list" : "Add to my list"}</button></div>
      ${book.frontMatter.aboutAuthor ? `<div class="author-note">${imageTag(book.authorImageUrl, book.authorName, "author-image")}<p>${escapeHtml(book.frontMatter.aboutAuthor)}</p></div>` : ""}
    </div>
  </section><div class="book-introduction">
    ${book.frontMatter.preface ? `<h2>Preface</h2>${renderTextBlocks(book.frontMatter.preface)}` : ""}
    ${book.frontMatter.introduction ? `<h2>Introduction</h2>${renderTextBlocks(book.frontMatter.introduction)}` : ""}
    ${(book.frontMatter.additionalSections ?? []).map((section) => `<h2>${escapeHtml(section.title)}</h2>${renderTextBlocks(section.content)}`).join("")}
    ${book.frontMatter.conclusion ? `<h2>Conclusion</h2>${renderTextBlocks(book.frontMatter.conclusion)}` : ""}
    <h2>Contents</h2><ol class="chapter-list">${book.chapters.map((chapter, index) => `<li><a href="${routeHref("read", slug, index)}"><span>${String(chapter.number).padStart(2, "0")}</span><strong>${escapeHtml(chapter.title)}</strong><span aria-hidden="true">→</span></a></li>`).join("")}</ol>
    ${book.backMatter ? `<section class="book-backmatter">
      ${book.backMatter.glossary.length ? `<h2>Glossary</h2><dl>${book.backMatter.glossary.map((entry) => `<dt>${escapeHtml(entry.term)}</dt><dd>${escapeHtml(entry.definition)}${entry.firstAppearance ? ` <small>First appears: ${escapeHtml(entry.firstAppearance)}</small>` : ""}</dd>`).join("")}</dl>` : ""}
      ${book.backMatter.readingGroupGuide.length ? `<h2>Reading group guide</h2>${book.backMatter.readingGroupGuide.map((guide) => `<h3>Chapter ${guide.chapterNumber}: ${escapeHtml(guide.chapterTitle)}</h3><ol>${guide.questions.map((question) => `<li>${escapeHtml(question)}</li>`).join("")}</ol>`).join("")}` : ""}
      ${book.backMatter.recommendedResources.length ? `<h2>Recommended resources</h2><ul>${book.backMatter.recommendedResources.map((resource) => `<li>${escapeHtml(resource)}</li>`).join("")}</ul>` : ""}
      ${book.backMatter.scriptureIndex.length ? `<h2>Scripture index</h2><ul>${book.backMatter.scriptureIndex.map((entry) => `<li>${escapeHtml(entry.reference)}${entry.translation ? ` (${escapeHtml(entry.translation)})` : ""} · Chapters ${entry.chapters.join(", ")}</li>`).join("")}</ul>` : ""}
      ${(book.backMatter.additionalSections ?? []).map((section) => `<h2>${escapeHtml(section.title)}</h2>${renderTextBlocks(section.content)}`).join("")}
    </section>` : ""}
  </div>`;
}

function renderReader(book: BookDetail, chapterIndex: number): string {
  if (!book.chapters.length) return `<a class="back-link" href="${routeHref("book", book.slug)}">← Book details</a>${emptyMessage("This book does not have any published chapters yet.")}`;
  const index = Math.min(chapterIndex, book.chapters.length - 1);
  const chapter = book.chapters[index];
  const bookmarks = readReaderBookmarks(book.slug);
  const savedBookmark = bookmarks.some((bookmark) => bookmark.chapterIndex === index);
  const annotations = readReaderAnnotations(book.slug).filter((annotation) => annotation.chapterIndex === index);
  const audioUrl = book.narrationUrls?.[`ch-${chapter.number}`];
  const savedPosition = readReaderPosition(book.slug);
  try {
    saveShelf({ ...readShelf(), lastRead: { slug: book.slug, chapter: index } });
  } catch {
    actionStatusElement.textContent = "Reading progress could not be saved on this device.";
  }
  if (savedPosition?.chapterIndex === index) {
    window.requestAnimationFrame(() => {
      if (route.page !== "read" || route.slug !== book.slug || route.chapter !== index) return;
      const main = document.querySelector<HTMLElement>("#library-main");
      if (!main) return;
      main.scrollTop = savedPosition.scrollPercentage * Math.max(0, main.scrollHeight - main.clientHeight);
    });
  }
  const fontSizes = [15, 16, 18, 20, 22];
  const lineHeights = [1.65, 1.85, 2.05];
  return `<article class="reader-shell reader-${readerPreferences.theme} reader-font-${readerPreferences.fontFamily}" style="--reader-font-size:${fontSizes[readerPreferences.fontSize - 1]}px;--reader-line-height:${lineHeights[readerPreferences.lineHeight - 1]}">
    <header class="reader-toolbar">
      <a class="secondary-button" href="${routeHref("book", book.slug)}">← Book details</a>
      <strong>${escapeHtml(book.title)}</strong>
      <details class="reader-contents"><summary class="secondary-button">Contents</summary><nav aria-label="Book contents">${book.chapters.map((item, chapterNumber) => `<a href="${routeHref("read", book.slug, chapterNumber)}"${chapterNumber === index ? ' aria-current="page"' : ""}>${chapterNumber + 1}. ${escapeHtml(item.title)}</a>`).join("")}</nav></details>
    </header>
    <div class="reader-tools">
      <label>Theme <select data-reader-setting="theme" aria-label="Reader theme"><option value="paper"${readerPreferences.theme === "paper" ? " selected" : ""}>Paper</option><option value="parchment"${readerPreferences.theme === "parchment" ? " selected" : ""}>Parchment</option><option value="night"${readerPreferences.theme === "night" ? " selected" : ""}>Night</option></select></label>
      <label>Text size <select data-reader-setting="fontSize" aria-label="Reader text size">${fontSizes.map((size, sizeIndex) => `<option value="${sizeIndex + 1}"${readerPreferences.fontSize === sizeIndex + 1 ? " selected" : ""}>${size}px</option>`).join("")}</select></label>
      <label>Spacing <select data-reader-setting="lineHeight" aria-label="Reader line spacing">${["Compact", "Comfortable", "Relaxed"].map((label, lineIndex) => `<option value="${lineIndex + 1}"${readerPreferences.lineHeight === lineIndex + 1 ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <label>Font <select data-reader-setting="fontFamily" aria-label="Reader typeface"><option value="serif"${readerPreferences.fontFamily === "serif" ? " selected" : ""}>Serif</option><option value="sans"${readerPreferences.fontFamily === "sans" ? " selected" : ""}>Sans</option></select></label>
      <button type="button" class="secondary-button" data-action="toggle-bionic">${readerPreferences.bionicMode ? "Bionic reading: on" : "Bionic reading"}</button>
      <button type="button" class="secondary-button" data-action="toggle-bookmark" data-slug="${escapeHtml(book.slug)}" data-index="${index}" aria-pressed="${savedBookmark}">${savedBookmark ? "Bookmarked" : "Bookmark chapter"}</button>
      <button type="button" class="secondary-button" data-action="save-highlight" data-slug="${escapeHtml(book.slug)}" data-index="${index}" data-title="${escapeHtml(chapter.title)}">Highlight / note</button>
      <label>Highlight color <select data-reader-annotation-color aria-label="Highlight color"><option value="amber">Amber</option><option value="rose">Rose</option><option value="sky">Sky</option><option value="emerald">Emerald</option></select></label>
      ${audioUrl ? `<audio class="reader-audio" controls preload="metadata" src="${escapeHtml(audioUrl)}" aria-label="Listen to ${escapeHtml(chapter.title)}"></audio>` : `<button type="button" class="secondary-button" data-action="read-aloud">${readerSpeechActive ? "Stop reading aloud" : "Read aloud"}</button>`}
    </div>
    <div class="reader-progress" role="progressbar" aria-label="Book reading progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(((index + 1) / book.chapters.length) * 100)}"><span style="width:${Math.round(((index + 1) / book.chapters.length) * 100)}%"></span></div>
    <section class="reader" data-reader-content data-slug="${escapeHtml(book.slug)}" data-index="${index}">
      <p class="eyebrow">Chapter ${chapter.number} of ${book.chapters.length}</p><h1>${escapeHtml(chapter.title)}</h1>
      <div class="reader-body">${chapter.intro ? renderReaderText(chapter.intro, annotations) : ""}${chapter.epigraph ? `<blockquote class="reader-epigraph">${renderReaderText(chapter.epigraph, annotations)}</blockquote>` : ""}${chapter.sections.map((section) => `${section.heading ? `<h2>${escapeHtml(section.heading)}</h2>` : ""}${renderReaderText(section.body, annotations)}`).join("")}</div>
      ${chapter.keyTakeaways.length ? `<section class="reader-reflection"><h2>Key takeaways</h2><ul>${chapter.keyTakeaways.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
      ${chapter.reflectionQuestions.length ? `<section class="reader-reflection"><h2>Reflect</h2><ul>${chapter.reflectionQuestions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` : ""}
      ${chapter.forwardQuestion ? `<section class="reader-reflection"><h2>Carry it forward</h2><p>${escapeHtml(chapter.forwardQuestion)}</p></section>` : ""}
      ${bookmarks.length ? `<details class="reader-annotations"><summary>Bookmarks (${bookmarks.length})</summary><ul>${bookmarks.map((bookmark) => `<li><a href="${routeHref("read", book.slug, bookmark.chapterIndex)}">Chapter ${bookmark.chapterIndex + 1}: ${escapeHtml(book.chapters[bookmark.chapterIndex]?.title ?? bookmark.paragraphText)}</a><button type="button" class="text-button" data-action="delete-bookmark" data-slug="${escapeHtml(book.slug)}" data-bookmark-id="${escapeHtml(bookmark.id)}">Remove</button></li>`).join("")}</ul></details>` : ""}
      ${annotations.length ? `<details class="reader-annotations"><summary>Your highlights and notes (${annotations.length})</summary><ul>${annotations.map((annotation) => `<li><blockquote>${escapeHtml(annotation.selectedText)}</blockquote>${annotation.note ? `<p>${escapeHtml(annotation.note)}</p>` : ""}<button type="button" class="text-button" data-action="delete-annotation" data-slug="${escapeHtml(book.slug)}" data-annotation-id="${escapeHtml(annotation.id)}">Remove</button></li>`).join("")}</ul></details>` : ""}
      <nav class="reader-pager" aria-label="Chapter navigation">${index > 0 ? `<a class="secondary-button" href="${routeHref("read", book.slug, index - 1)}">Previous chapter</a>` : `<span></span>`}${index < book.chapters.length - 1 ? `<a class="primary-button" href="${routeHref("read", book.slug, index + 1)}">Next chapter <span aria-hidden="true">→</span></a>` : `<a class="primary-button" href="${routeHref("book", book.slug)}">Finish book</a>`}</nav>
    </section>
  </article>`;
}

function renderReaderText(value: string, annotations: z.infer<typeof ReaderAnnotationSchema>[]): string {
  const renderPlain = (text: string): string => {
    const rendered = text.split(/(\s+)/).map((token) => {
      if (!readerPreferences.bionicMode || !token.trim()) return escapeHtml(token);
      const fixation = Math.max(1, Math.ceil(token.length * 0.45));
      return `<strong>${escapeHtml(token.slice(0, fixation))}</strong>${escapeHtml(token.slice(fixation))}`;
    }).join("");
    return rendered.replace(/\n/g, "<br>");
  };
  const renderBlock = (block: string): string => {
    const selections = annotations.filter((annotation) => annotation.selectedText.trim());
    let cursor = 0;
    let output = "";
    while (cursor < block.length) {
      const next = selections
        .map((annotation) => ({ annotation, index: block.indexOf(annotation.selectedText, cursor) }))
        .filter((match) => match.index >= cursor)
        .sort((left, right) => left.index - right.index || right.annotation.selectedText.length - left.annotation.selectedText.length)[0];
      if (!next) {
        output += renderPlain(block.slice(cursor));
        break;
      }
      output += renderPlain(block.slice(cursor, next.index));
      output += `<mark class="reader-highlight highlight-${next.annotation.color}">${escapeHtml(next.annotation.selectedText)}</mark>`;
      cursor = next.index + next.annotation.selectedText.length;
    }
    return `<p>${output}</p>`;
  };
  return value.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean).map(renderBlock).join("");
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
  const aspectRatio = short.frameSlots[0]?.aspectRatio ?? short.aspectRatio;
  const player = short.source.type === "youtube"
    ? `<div class="short-player short-youtube-host" data-short-youtube data-short-slug="${escapeHtml(short.slug)}" data-start="${short.startSeconds}" data-end="${short.endSeconds}" data-video-id="${escapeHtml(short.source.videoId)}" aria-label="${escapeHtml(short.title)}"></div>`
    : `<video class="short-player" controls playsinline preload="metadata" src="${escapeHtml(short.source.sourceUrl)}" data-start="${short.startSeconds}" data-end="${short.endSeconds}" data-short-slug="${escapeHtml(short.slug)}" aria-label="${escapeHtml(short.title)}"></video>`;
  const overlays = short.overlays.map((overlay) => {
    const style = `left:${overlay.left}%;top:${overlay.top}%;width:${overlay.width}%;height:${overlay.height}%;opacity:${overlay.opacity};z-index:${overlay.zIndex};color:${overlay.textColor};background:${overlay.backgroundColor};font-size:${overlay.fontSize}px;border:${overlay.borderWidth}px ${overlay.frameStyle ? "solid" : "none"} ${overlay.borderColor};border-radius:${overlay.borderRadius}px`;
    const content = overlay.type === "image" && overlay.imageUrl
      ? `<img src="${escapeHtml(overlay.imageUrl)}" alt="" style="width:100%;height:100%;object-fit:${overlay.imageFit ?? "contain"}">`
      : escapeHtml(overlay.text ?? "");
    return `<div class="short-overlay short-overlay-${overlay.textStyle}${overlay.frameStyle ? ` short-frame-${overlay.frameStyle}` : ""}" data-short-overlay-id="${escapeHtml(overlay.id)}" data-start="${overlay.startSeconds}" data-end="${overlay.endSeconds}" style="${style}" hidden>${content}</div>`;
  }).join("");
  const backgroundImage = safeExternalUrl(short.thumbnailUrl);
  const blurredBackground = backgroundImage
    ? `<div class="short-blur-background" style="background-image:url('${escapeHtml(backgroundImage)}')"></div>`
    : "";
  const broll = short.brollClips.map((clip) => `<video class="short-broll" data-short-broll-id="${escapeHtml(clip.id)}" data-start="${clip.startSeconds}" data-end="${clip.endSeconds}" data-source-duration="${clip.sourceDurationSeconds}" src="${escapeHtml(clip.videoUrl)}" muted playsinline preload="metadata" aria-label="Supplemental video"></video>`).join("");
  const music = short.musicTracks.map((track) => `<audio data-short-music-id="${escapeHtml(track.id)}" data-start="${track.startSeconds}" data-end="${track.endSeconds}" data-source-duration="${track.sourceDurationSeconds}" data-volume="${track.volume}" data-fade-in="${track.fadeInSeconds}" data-fade-out="${track.fadeOutSeconds}" data-duck="${track.duckUnderSpeech}" data-duck-volume="${track.duckVolume}" src="${escapeHtml(track.audioUrl)}" preload="none"></audio>`).join("");
  const mediaCredits = [
    ...short.musicTracks.map((track) => [
      escapeHtml(track.fileName),
      track.creatorName ? externalAttributionLink(track.creatorUrl ?? track.providerPageUrl, track.creatorName) : "",
      track.licenseName ? externalAttributionLink(track.licenseUrl, track.licenseName) : "",
    ].filter(Boolean).join(" · ")),
    ...short.brollClips.filter((clip) => clip.provider === "pexels").map((clip) => [
      escapeHtml(clip.fileName),
      externalAttributionLink(clip.creatorUrl ?? clip.providerPageUrl, clip.creatorName ?? "Creator"),
      externalAttributionLink(clip.licenseUrl, clip.licenseName ?? "License"),
    ].join(" · ")),
  ];
  return `<a class="back-link" href="${routeHref("shorts")}">← All shorts</a><article class="short-detail">
    <header><p class="eyebrow">PJDL · Short</p><h1>${escapeHtml(short.title)}</h1>${short.description ? `<p>${escapeHtml(short.description)}</p>` : ""}</header>
    <div class="short-player-frame" data-short-stage data-short-slug="${escapeHtml(short.slug)}" data-background-mode="${escapeHtml(short.frameSlots[0]?.backgroundMode ?? "color")}" style="aspect-ratio:${escapeHtml(aspectRatio.replace(":", " / "))};background:${escapeHtml(short.frameSlots[0]?.backgroundColor ?? "#000000")}">
      ${blurredBackground}${player}${broll}<div class="short-caption-overlay" data-short-caption aria-live="polite" hidden></div>${overlays}${music}
    </div>
    ${short.captions.length && short.captionsEnabled ? `<details class="transcript"><summary>Read the transcript</summary><ol>${short.captions.map((caption) => `<li><time>${formatTime(caption.startSeconds)}</time>${escapeHtml(caption.text)}</li>`).join("")}</ol></details>` : ""}
    ${mediaCredits.length ? `<details class="short-attribution"><summary>Media credits and soundtrack</summary><ul>${mediaCredits.map((credit) => `<li>${credit}</li>`).join("")}</ul></details>` : ""}
  </article>`;
}

function detailPlaceholder(error?: string): string {
  return error
    ? `<a class="back-link" href="${routeHref("welcome")}">← Library home</a><div class="error-state" role="alert">${escapeHtml(error)}</div>`
    : `<div class="detail-loading" role="status"><span class="loading-spinner"></span><p>Loading from the PJDL library…</p></div>`;
}

function loadDetail(kind: "book" | "short" | "trailer", slug: string): void {
  const key = `${kind}:${slug}`;
  if (pendingDetails.has(key) || failedDetails.has(key)) return;
  pendingDetails.add(key);
  const load = kind === "book"
    ? loadBook(slug)
    : kind === "short"
      ? loadShort(slug)
      : loadTrailer(slug);
  void load.then((result) => {
    if (kind === "book" && "book" in result) bookDetails.set(slug, result.book);
    if (kind === "short" && "short" in result) shortDetails.set(slug, result.short);
    if (kind === "trailer" && "trailer" in result) trailerDetails.set(slug, result.trailer);
  }).catch((error: unknown) => {
    failedDetails.set(key, error instanceof Error ? error.message : "Could not load this library item.");
  }).finally(() => {
    pendingDetails.delete(key);
    if (route.page === kind && "slug" in route && route.slug === slug) render();
    if (kind === "book" && route.page === "read" && route.slug === slug) render();
  });
}

function resolveAskBookSource(href: string | undefined): { slug: string; chapterIndex?: number } | null {
  if (!href) return null;
  try {
    if (href.startsWith("#/")) {
      const [path] = href.slice(1).split("?", 2);
      const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
      const slug = parts[0] === "read" ? parts[1] : "";
      const chapterIndex = Number(parts[2]);
      if (slug && feed?.books.books.some((book) => book.slug === slug)) {
        return {
          slug,
          ...(Number.isInteger(chapterIndex) && chapterIndex >= 0 ? { chapterIndex } : {}),
        };
      }
      return null;
    }
    const url = new URL(href, window.location.origin);
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length < 3 || segments[0] !== "library" || segments[2] !== "read") return null;
    const slug = segments[1];
    if (!feed?.books.books.some((book) => book.slug === slug)) return null;
    const chapter = Number(url.searchParams.get("chapter"));
    return {
      slug,
      ...(Number.isInteger(chapter) && chapter >= 0 ? { chapterIndex: chapter } : {}),
    };
  } catch {
    return null;
  }
}

function sanitizeAskSources(sources: NonNullable<typeof askAnswer>["sources"]): NonNullable<typeof askAnswer>["sources"] {
  return sources.map((source) => {
    const bookSource = source.kind === "book" ? resolveAskBookSource(source.href) : null;
    if (bookSource) return { ...source, href: routeHref("read", bookSource.slug, bookSource.chapterIndex ?? 0) };
    const safeSource = { ...source };
    delete safeSource.href;
    return safeSource;
  });
}

function renderAskSource(source: NonNullable<typeof askAnswer>["sources"][number]): string {
  const bookSource = source.kind === "book" ? resolveAskBookSource(source.href) : null;
  const href = bookSource
    ? routeHref("read", bookSource.slug, bookSource.chapterIndex ?? 0)
    : "";
  const player = source.kind === "video" && source.videoId && activeAskVideoId === source.videoId
    ? `<div class="faq-source-player"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(source.videoId)}?start=${Math.floor(source.startSeconds ?? 0)}&rel=0&playsinline=1" title="${escapeHtml(source.title)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`
    : "";
  const content = `<strong>[${escapeHtml(source.ref)}] ${escapeHtml(source.title)}</strong><span>${escapeHtml(source.excerpt)}</span>`;
  const card = bookSource
    ? `<a class="source-card" href="${href}">${content}<span>Open this chapter in PJDL →</span></a>`
    : source.kind === "video" && source.videoId
      ? `<button type="button" class="source-card" data-action="ask-source-video" data-video-id="${escapeHtml(source.videoId)}">${content}<span>${activeAskVideoId === source.videoId ? "Close video" : `Play source${source.startSeconds ? ` · ${formatTime(source.startSeconds)}` : ""}`}</span></button>`
      : `<div class="source-card">${content}</div>`;
  return `<li id="ask-source-${escapeHtml(source.ref)}">${card}${player}</li>`;
}

function renderAskAnswerText(answer: string, sources: NonNullable<typeof askAnswer>["sources"]): string {
  const renderInline = (line: string): string => escapeHtml(line)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[(S\d+)\]/g, (_match, ref: string) => {
        if (!sources.some((source) => source.ref === ref)) return `[${escapeHtml(ref)}]`;
        return `<button type="button" class="citation-link" data-action="ask-source-ref" data-source-ref="${escapeHtml(ref)}" aria-label="Go to source ${escapeHtml(ref)}">[${escapeHtml(ref)}]</button>`;
      });
  return answer.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((block) => {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return "";
    const heading = lines[0].match(/^(#{1,3})\s+(.+)$/);
    if (heading) return `<section class="ask-answer-section"><h3>${renderInline(heading[2])}</h3>${lines.slice(1).map((line) => `<p>${renderInline(line)}</p>`).join("")}</section>`;
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      return `<ul>${lines.map((line) => `<li>${renderInline(line.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
    }
    if (lines.every((line) => /^\d+[.)]\s+/.test(line))) {
      return `<ol>${lines.map((line) => `<li>${renderInline(line.replace(/^\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`;
    }
    if (lines.every((line) => /^>\s?/.test(line))) {
      return `<blockquote>${lines.map((line) => `<p>${renderInline(line.replace(/^>\s?/, ""))}</p>`).join("")}</blockquote>`;
    }
    return `<p>${lines.map(renderInline).join("<br>")}</p>`;
  }).join("");
}

function renderAskMessage(message: z.infer<typeof AskHistoryMessageSchema>): string {
  if (message.role === "user") {
    return `<article class="ask-message ask-user-message"><p class="eyebrow">You</p><p>${escapeHtml(message.content)}</p></article>`;
  }
  const sources = message.sources ?? [];
  const messageIndex = askConversations.find((conversation) => conversation.id === activeAskConversationId)?.messages.indexOf(message) ?? -1;
  const download = (message.transcript || message.outline) && message.artifactTitle
    ? `<button type="button" class="secondary-button" data-action="download-ask-text" data-chat-id="${escapeHtml(activeAskConversationId)}" data-index="${messageIndex}">Download ${message.transcript ? "transcript" : "outline"} (.txt)</button>`
    : "";
  return `<article class="ask-message ask-assistant-message"><p class="eyebrow">PJDL response</p><div>${renderAskAnswerText(message.content, sources)}</div>${sources.length ? `<h2>Sources</h2><ul class="ask-sources">${sources.map(renderAskSource).join("")}</ul>` : ""}${download}</article>`;
}

function renderAskPage(): string {
  if (!feed?.branding.askLibraryEnabled) return `${renderPageHeader("Explore the library", "Ask PJDL", "Ask a question grounded in published books and teaching.")}${emptyMessage("Ask the library is not available right now.")}`;
  const selectedBookDetail = bookDetails.get(askBookSlug);
  const videoTask = askPurpose === "video-transcript" || askPurpose === "video-teaching-outline";
  const savedChats = askConversations.length
    ? `<details class="ask-history"><summary>Saved conversations (${askConversations.length})</summary><ul>${askConversations.map((conversation) => `<li><button type="button" class="ask-history-open${conversation.id === activeAskConversationId ? " is-active" : ""}" data-action="load-ask-chat" data-chat-id="${escapeHtml(conversation.id)}">${escapeHtml(conversation.title)}</button><button type="button" class="text-button" data-action="delete-ask-chat" data-chat-id="${escapeHtml(conversation.id)}" aria-label="Delete ${escapeHtml(conversation.title)}">Delete</button></li>`).join("")}</ul></details>`
    : "";
  const activeConversation = askConversations.find((conversation) => conversation.id === activeAskConversationId);
  const answer = activeConversation?.messages.length
    ? `<section class="ask-thread" aria-label="Conversation">${activeConversation.messages.map(renderAskMessage).join("")}${askBusy ? `<p class="ask-loading" role="status">Searching published PJDL sources…</p>` : ""}</section>`
    : askAnswer
      ? `<section class="ask-answer"><p class="eyebrow">PJDL response</p><div>${renderAskAnswerText(askAnswer.answer, askAnswer.sources)}</div>${askAnswer.sources.length ? `<h2>Sources</h2><ul class="ask-sources">${askAnswer.sources.map(renderAskSource).join("")}</ul>` : ""}</section>`
      : "";
  return `${renderPageHeader("Grounded in published teaching", "Ask the library", "Ask a question and get a response grounded in PJDL books and sermons.")}<form id="ask-form" class="ask-form">
    <div class="ask-chat-actions"><button type="button" class="secondary-button" data-action="new-ask-chat">New conversation</button><button type="button" class="secondary-button" data-action="print-ask-chat">Print / save as PDF</button>${savedChats}</div>
    <div class="ask-options">
      <label for="ask-scope">Search in<select id="ask-scope" name="scope" data-ask-param="scope"><option value="all"${askScope === "all" ? " selected" : ""}>Books and videos</option><option value="books"${askScope === "books" ? " selected" : ""}>Books</option><option value="videos"${askScope === "videos" ? " selected" : ""}>Videos</option></select></label>
      <label for="ask-purpose">Request<select id="ask-purpose" name="purpose" data-ask-param="purpose"><option value="chat"${askPurpose === "chat" ? " selected" : ""}>Ask a question</option><option value="teaching-outline"${askPurpose === "teaching-outline" ? " selected" : ""}>Create a chapter teaching outline</option><option value="video-transcript"${askPurpose === "video-transcript" ? " selected" : ""}>Extract a sermon transcript</option><option value="video-teaching-outline"${askPurpose === "video-teaching-outline" ? " selected" : ""}>Create a sermon teaching outline</option></select></label>
      ${videoTask ? `<label for="ask-video">Published video<select id="ask-video" name="videoId" data-ask-param="videoId"><option value="">Choose a video</option>${feed.videos.videos.map((video) => `<option value="${escapeHtml(video.videoId)}"${askVideoId === video.videoId ? " selected" : ""}>${escapeHtml(video.title)}</option>`).join("")}</select></label>` : ""}
      ${askScope === "books" ? `<label for="ask-book">Book<select id="ask-book" name="bookSlug" data-ask-param="bookSlug"><option value="">Choose a published book</option>${feed.books.books.map((book) => `<option value="${escapeHtml(book.slug)}"${askBookSlug === book.slug ? " selected" : ""}>${escapeHtml(book.title)}</option>`).join("")}</select></label>
      <label for="ask-chapter">Chapter<select id="ask-chapter" name="chapterNumber" data-ask-param="chapterNumber" ${!selectedBookDetail || askBookLoading ? "disabled" : ""}><option value="">Search all book chapters</option>${(selectedBookDetail?.chapters ?? []).map((chapter) => `<option value="${chapter.number}"${askChapterNumber === chapter.number ? " selected" : ""}>Chapter ${chapter.number}: ${escapeHtml(chapter.title)}</option>`).join("")}</select></label>${askBookLoading ? `<p class="ask-loading" role="status">Loading chapter list…</p>` : ""}` : ""}
    </div>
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
    case "trailers": return renderTrailersPage();
    case "ask": return renderAskPage();
    case "book": return renderBookRoute(route.slug);
    case "read": return renderBookRoute(route.slug, route.chapter);
    case "short": return renderShortRoute(route.slug);
    case "trailer": return renderTrailerRoute(route.slug);
  }
}

function renderNavigation(): void {
  if (!feed) return;
  const { branding } = feed;
  const links = NAV_ITEMS.filter((item) => item.page !== "ask" || branding.askLibraryEnabled);
  const logoContent = branding.logoImageUrl
    ? imageTag(branding.logoImageUrl, "", "navigation-logo")
    : `<span class="navigation-monogram">${escapeHtml(branding.shortName.slice(0, 1))}</span>`;
  const navLinks = links.map((item) => `<a href="${routeHref(item.page)}" class="nav-link${route.page === item.page || (route.page === "trailer" && item.page === "trailers") ? " is-active" : ""}"><span class="nav-icon" aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`).join("");
  desktopNavigation.innerHTML = `<a class="sidebar-brand" href="${routeHref("welcome")}">${logoContent}<span><small>${escapeHtml(branding.shortName)}</small><strong>${escapeHtml(branding.title)}</strong></span></a><nav>${navLinks}</nav><p class="sidebar-note">Explore the books. Ask questions grounded in the author's words.</p>`;
  mobileNavigation.innerHTML = links.map((item) => `<a href="${routeHref(item.page)}" class="mobile-nav-link${route.page === item.page || (route.page === "trailer" && item.page === "trailers") ? " is-active" : ""}"><span class="mobile-nav-icon" aria-hidden="true">${item.page === "welcome" && branding.logoImageUrl ? logoContent : item.icon}</span><span>${item.label}</span></a>`).join("");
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
  disposeShortYouTubePlayers();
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
  content.querySelectorAll<HTMLElement>("[data-short-youtube]").forEach((container) => {
    const short = container.dataset.shortSlug ? shortDetails.get(container.dataset.shortSlug) : undefined;
    if (short?.source.type === "youtube") setupShortYouTubePlayer(container, short);
  });
  content.querySelectorAll<HTMLVideoElement>("video[data-start][data-end]:not(.short-broll)").forEach((video) => {
    const start = Number(video.dataset.start);
    const end = Number(video.dataset.end);
    const short = video.dataset.shortSlug ? shortDetails.get(video.dataset.shortSlug) : undefined;
    video.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(start) && start > 0) video.currentTime = start;
    }, { once: true });
    video.addEventListener("timeupdate", () => {
      if (Number.isFinite(end) && video.currentTime >= end) {
        video.pause();
        video.currentTime = end;
      }
    });
    if (short) updateShortPlayback(video, short);
  });
}

function updateShortPlayback(video: HTMLVideoElement, short: ShortDetail): void {
  const stage = video.closest<HTMLElement>("[data-short-stage]");
  const caption = stage?.querySelector<HTMLElement>("[data-short-caption]");
  if (!stage || !caption) return;
  const overlays = [...stage.querySelectorAll<HTMLElement>("[data-short-overlay-id]")];
  const brollVideos = [...stage.querySelectorAll<HTMLVideoElement>("[data-short-broll-id]")];
  const musicTracks = [...stage.querySelectorAll<HTMLAudioElement>("[data-short-music-id]")];
  const stopSecondaryMedia = () => {
    brollVideos.forEach((broll) => broll.pause());
    musicTracks.forEach((audio) => audio.pause());
  };
  const update = () => {
    const currentTime = video.currentTime;
    const cut = [...short.transcriptCuts, ...short.pauseCuts].find((item) =>
      currentTime >= item.startSeconds && currentTime < item.endSeconds,
    );
    if (cut) {
      video.currentTime = Math.min(short.endSeconds, cut.endSeconds + 0.02);
      return;
    }

    const frameSlot = short.frameSlots.find((slot) =>
      currentTime >= slot.startSeconds && currentTime <= slot.endSeconds,
    ) ?? short.frameSlots[0];
    if (frameSlot) {
      const ratio = frameSlot.aspectRatio.split(":").map(Number);
      stage.style.aspectRatio = `${ratio[0]} / ${ratio[1]}`;
      stage.style.backgroundColor = frameSlot.backgroundColor;
      stage.dataset.backgroundMode = frameSlot.backgroundMode;
      const frames = [...frameSlot.keyframes].sort((first, second) => first.timeSeconds - second.timeSeconds);
      let frame = { x: 50, y: 50, zoom: 1, fit: frameSlot.fit };
      if (frames.length === 1) {
        frame = { ...frames[0], fit: frames[0].fit ?? frameSlot.fit };
      } else if (frames.length > 1 && currentTime <= frames[0].timeSeconds) {
        frame = { ...frames[0], fit: frames[0].fit ?? frameSlot.fit };
      } else if (frames.length > 1) {
        for (let index = 1; index < frames.length; index += 1) {
          const previous = frames[index - 1];
          const next = frames[index];
          if (currentTime < next.timeSeconds) {
            const progress = (currentTime - previous.timeSeconds) / Math.max(0.001, next.timeSeconds - previous.timeSeconds);
            frame = {
              x: previous.x + (next.x - previous.x) * progress,
              y: previous.y + (next.y - previous.y) * progress,
              zoom: previous.zoom + (next.zoom - previous.zoom) * progress,
              fit: previous.fit ?? frameSlot.fit,
            };
            break;
          }
          if (index === frames.length - 1) frame = { ...next, fit: next.fit ?? frameSlot.fit };
        }
      }
      video.style.objectFit = frame.fit;
      video.style.objectPosition = `${frame.x}% ${frame.y}%`;
      video.style.transform = `scale(${frame.zoom})`;
      video.style.transformOrigin = `${frame.x}% ${frame.y}%`;
    }

    const activeCaption = short.captionsEnabled
      ? short.captions.find((item) => currentTime >= item.startSeconds && currentTime < item.endSeconds)
      : undefined;
    caption.hidden = !activeCaption;
    if (activeCaption && caption.textContent !== activeCaption.text) caption.textContent = activeCaption.text;
    caption.dataset.position = short.captionPosition;
    caption.dataset.style = short.captionStyle;
    const captionSizes = { small: 3.5, medium: 5, large: 7 };
    caption.style.color = short.captionTextColor;
    caption.style.backgroundColor = short.captionBackgroundColor === "transparent"
      ? "transparent"
      : `${short.captionBackgroundColor}${Math.round(short.captionBackgroundOpacity * 255).toString(16).padStart(2, "0")}`;
    caption.style.fontFamily = {
      sans: "system-ui, sans-serif",
      condensed: "'Arial Narrow', sans-serif",
      rounded: "system-ui, sans-serif",
      serif: "Georgia, serif",
    }[short.captionFontFamily];
    caption.style.fontSize = `clamp(14px, ${short.captionFontSize ?? captionSizes[short.captionSize]}vw, 48px)`;

    for (const overlay of overlays) {
      const item = short.overlays.find((candidate) => candidate.id === overlay.dataset.shortOverlayId);
      overlay.hidden = !item || currentTime < item.startSeconds || currentTime >= item.endSeconds;
    }

    for (const broll of brollVideos) {
      const clip = short.brollClips.find((candidate) => candidate.id === broll.dataset.shortBrollId);
      const active = Boolean(clip && currentTime >= clip.startSeconds && currentTime < clip.endSeconds && !video.paused);
      broll.hidden = !active;
      if (!clip || !active) {
        broll.pause();
        broll.dataset.blocked = "";
        continue;
      }
      broll.style.objectFit = clip.fit;
      const targetTime = Math.max(0, Math.min(clip.sourceDurationSeconds, currentTime - clip.startSeconds));
      if (Math.abs(broll.currentTime - targetTime) > 0.7 && broll.readyState >= 2) broll.currentTime = targetTime;
      if (broll.paused && !broll.dataset.blocked) {
        void broll.play().catch(() => {
          broll.dataset.blocked = "true";
          actionStatusElement.textContent = "Supplemental video could not be played in this browser.";
        });
      }
    }

    for (const audio of musicTracks) {
      const start = Number(audio.dataset.start);
      const end = Number(audio.dataset.end);
      const active = currentTime >= start && currentTime < end && !video.paused;
      if (!active) {
        audio.pause();
        audio.dataset.blocked = "";
        continue;
      }
      const targetTime = Math.min(Number(audio.dataset.sourceDuration), currentTime - start);
      if (Math.abs(audio.currentTime - targetTime) > 0.75 && audio.readyState >= 2) audio.currentTime = targetTime;
      const fadeIn = Number(audio.dataset.fadeIn) > 0 ? Math.min(1, (currentTime - start) / Number(audio.dataset.fadeIn)) : 1;
      const fadeOut = Number(audio.dataset.fadeOut) > 0 ? Math.min(1, (end - currentTime) / Number(audio.dataset.fadeOut)) : 1;
      const isSpeaking = Boolean(activeCaption);
      const duckVolume = audio.dataset.duck === "true" && isSpeaking ? Number(audio.dataset.duckVolume) : 1;
      audio.volume = Math.max(0, Math.min(1, Number(audio.dataset.volume) * fadeIn * fadeOut * duckVolume));
      if (audio.paused && !audio.dataset.blocked) {
        void audio.play().catch(() => {
          audio.dataset.blocked = "true";
          actionStatusElement.textContent = "Soundtrack playback was blocked. Start the video again to enable audio.";
        });
      }
    }
  };
  video.addEventListener("timeupdate", update);
  video.addEventListener("play", () => {
    musicTracks.forEach((audio) => { audio.dataset.blocked = ""; });
    brollVideos.forEach((broll) => { broll.dataset.blocked = ""; });
    update();
  });
  video.addEventListener("pause", stopSecondaryMedia);
  video.addEventListener("ended", stopSecondaryMedia);
  video.addEventListener("loadedmetadata", update, { once: true });
}

function updateShortYouTubePlayback(
  stage: HTMLElement,
  short: ShortDetail,
  player: YouTubePlayerInstance,
): void {
  const currentTime = player.getCurrentTime();
  const isPlaying = player.getPlayerState() === 1;
  const cut = [...short.transcriptCuts, ...short.pauseCuts].find((item) =>
    currentTime >= item.startSeconds && currentTime < item.endSeconds,
  );
  if (cut) {
    player.seekTo(Math.min(short.endSeconds, cut.endSeconds + 0.02), true);
    return;
  }
  const iframe = stage.querySelector<HTMLIFrameElement>(".short-youtube-host iframe");
  const frameSlot = short.frameSlots.find((slot) =>
    currentTime >= slot.startSeconds && currentTime <= slot.endSeconds,
  ) ?? short.frameSlots[0];
  if (frameSlot) {
    const ratio = frameSlot.aspectRatio.split(":").map(Number);
    stage.style.aspectRatio = `${ratio[0]} / ${ratio[1]}`;
    stage.style.backgroundColor = frameSlot.backgroundColor;
    stage.dataset.backgroundMode = frameSlot.backgroundMode;
    const frames = [...frameSlot.keyframes].sort((first, second) => first.timeSeconds - second.timeSeconds);
    let frame = { x: 50, y: 50, zoom: 1 };
    if (frames.length === 1) {
      frame = frames[0];
    } else if (frames.length > 1 && currentTime <= frames[0].timeSeconds) {
      frame = frames[0];
    } else {
      for (let index = 1; index < frames.length; index += 1) {
        const previous = frames[index - 1];
        const next = frames[index];
        if (currentTime < next.timeSeconds) {
          const progress = (currentTime - previous.timeSeconds) / Math.max(0.001, next.timeSeconds - previous.timeSeconds);
          frame = {
            x: previous.x + (next.x - previous.x) * progress,
            y: previous.y + (next.y - previous.y) * progress,
            zoom: previous.zoom + (next.zoom - previous.zoom) * progress,
          };
          break;
        }
        if (index === frames.length - 1) frame = next;
      }
    }
    if (iframe && frame) {
      iframe.style.transform = `scale(${frame.zoom})`;
      iframe.style.transformOrigin = `${frame.x}% ${frame.y}%`;
    }
  }
  const activeCaption = short.captionsEnabled
    ? short.captions.find((item) => currentTime >= item.startSeconds && currentTime < item.endSeconds)
    : undefined;
  const caption = stage.querySelector<HTMLElement>("[data-short-caption]");
  if (caption) {
    caption.hidden = !activeCaption;
    if (activeCaption && caption.textContent !== activeCaption.text) caption.textContent = activeCaption.text;
    caption.dataset.position = short.captionPosition;
    caption.dataset.style = short.captionStyle;
    caption.style.color = short.captionTextColor;
    caption.style.fontSize = `clamp(14px, ${short.captionFontSize ?? 5}vw, 48px)`;
  }
  for (const overlay of stage.querySelectorAll<HTMLElement>("[data-short-overlay-id]")) {
    const item = short.overlays.find((candidate) => candidate.id === overlay.dataset.shortOverlayId);
    overlay.hidden = !item || currentTime < item.startSeconds || currentTime >= item.endSeconds;
  }
  const captionIsVisible = Boolean(activeCaption);
  for (const broll of stage.querySelectorAll<HTMLVideoElement>("[data-short-broll-id]")) {
    const clip = short.brollClips.find((candidate) => candidate.id === broll.dataset.shortBrollId);
    const active = Boolean(clip && isPlaying && currentTime >= clip.startSeconds && currentTime < clip.endSeconds);
    broll.hidden = !active;
    if (!clip || !active) {
      broll.pause();
      broll.dataset.blocked = "";
      continue;
    }
    broll.style.objectFit = clip.fit;
    const targetTime = Math.max(0, Math.min(clip.sourceDurationSeconds, currentTime - clip.startSeconds));
    if (Math.abs(broll.currentTime - targetTime) > 0.7 && broll.readyState >= 2) broll.currentTime = targetTime;
    if (broll.paused && !broll.dataset.blocked) {
      void broll.play().catch(() => {
        broll.dataset.blocked = "true";
        actionStatusElement.textContent = "Supplemental video could not be played in this browser.";
      });
    }
  }
  for (const audio of stage.querySelectorAll<HTMLAudioElement>("[data-short-music-id]")) {
    const start = Number(audio.dataset.start);
    const end = Number(audio.dataset.end);
    const active = isPlaying && currentTime >= start && currentTime < end;
    if (!active) {
      audio.pause();
      audio.dataset.blocked = "";
      continue;
    }
    const targetTime = Math.min(Number(audio.dataset.sourceDuration), currentTime - start);
    if (Math.abs(audio.currentTime - targetTime) > 0.75 && audio.readyState >= 2) audio.currentTime = targetTime;
    const fadeIn = Number(audio.dataset.fadeIn) > 0 ? Math.min(1, (currentTime - start) / Number(audio.dataset.fadeIn)) : 1;
    const fadeOut = Number(audio.dataset.fadeOut) > 0 ? Math.min(1, (end - currentTime) / Number(audio.dataset.fadeOut)) : 1;
    const duck = audio.dataset.duck === "true" && captionIsVisible ? Number(audio.dataset.duckVolume) : 1;
    audio.volume = Math.max(0, Math.min(1, Number(audio.dataset.volume) * fadeIn * fadeOut * duck));
    if (audio.paused && !audio.dataset.blocked) {
      void audio.play().catch(() => {
        audio.dataset.blocked = "true";
        actionStatusElement.textContent = "Soundtrack playback was blocked. Start the video again to enable audio.";
      });
    }
  }
}

function setupShortYouTubePlayer(container: HTMLElement, short: ShortDetail): void {
  if (shortYouTubePlayers.has(short.slug)) return;
  void loadYouTubeApi().then((api) => {
    if (!container.isConnected || shortYouTubePlayers.has(short.slug)) return;
    let timer = 0;
    let player: YouTubePlayerInstance;
    player = new api.Player(container, {
      width: "100%",
      height: "100%",
      videoId: short.source.type === "youtube" ? short.source.videoId : "",
      playerVars: {
        autoplay: 0,
        cc_load_policy: short.captionsEnabled ? 1 : 0,
        controls: 1,
        enablejsapi: 1,
        fs: 1,
        origin: window.location.origin,
        playsinline: 1,
        rel: 0,
        start: Math.floor(short.startSeconds),
        end: Math.floor(short.endSeconds),
      },
      events: {
        onReady: (event: { target: YouTubePlayerInstance }) => {
          if (!container.isConnected) {
            event.target.destroy();
            shortYouTubePlayers.delete(short.slug);
            return;
          }
          const iframe = event.target.getIframe();
          iframe.title = short.title;
          iframe.referrerPolicy = "strict-origin-when-cross-origin";
          iframe.allow = "accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture";
          iframe.allowFullscreen = true;
          shortYouTubePlayers.set(short.slug, { player, timer });
          event.target.seekTo(short.startSeconds, true);
        },
        onStateChange: (event: { data: number; target: YouTubePlayerInstance }) => {
          if (event.data === 1) {
            if (timer) window.clearInterval(timer);
            timer = window.setInterval(() => {
              const stage = container.closest<HTMLElement>("[data-short-stage]");
              if (stage) updateShortYouTubePlayback(stage, short, event.target);
            }, 200);
            shortYouTubePlayers.set(short.slug, { player, timer });
            return;
          }
          if (timer) window.clearInterval(timer);
          timer = 0;
          const stage = container.closest<HTMLElement>("[data-short-stage]");
          if (stage) stage.querySelectorAll<HTMLMediaElement>(".short-broll, audio[data-short-music-id]").forEach((media) => media.pause());
          shortYouTubePlayers.set(short.slug, { player, timer });
        },
        onError: (event: { data: number }) => {
          actionStatusElement.textContent = `YouTube could not play this short (player error ${event.data}).`;
        },
      },
    });
    shortYouTubePlayers.set(short.slug, { player, timer });
  }).catch((error: unknown) => {
    actionStatusElement.textContent = error instanceof Error ? error.message : "Could not load the short video player.";
  });
}

function disposeShortYouTubePlayers(): void {
  for (const { player, timer } of shortYouTubePlayers.values()) {
    if (timer) window.clearInterval(timer);
    player.destroy();
  }
  shortYouTubePlayers.clear();
}

function onPageClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const control = target.closest<HTMLElement>("[data-action]");
  if (!control) return;
  const action = control.dataset.action;
  if (action === "play-video" || action === "faq-video") {
    if (action === "faq-video") {
      const sourceKey = `${control.dataset.faqId ?? ""}:${control.dataset.sourceRef ?? ""}`;
      faqVideoId = faqVideoId === sourceKey ? "" : sourceKey;
      render();
      content.querySelector(`#faq-source-card-${CSS.escape(control.dataset.faqId ?? "")}-${CSS.escape(control.dataset.sourceRef ?? "")}`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    playingVideoId = control.dataset.videoId ?? "";
    window.location.hash = routeHref("videos").slice(1);
    return;
  }
  if (action === "faq-citation") {
    const sourceKey = `${control.dataset.faqId ?? ""}:${control.dataset.sourceRef ?? ""}`;
    const faq = feed?.faqs.faqs.find((item) => item.id === control.dataset.faqId);
    const source = faq?.sources.find((item) => item.ref === control.dataset.sourceRef);
    if (source?.kind === "video" && source.videoId) faqVideoId = sourceKey;
    render();
    content.querySelector(`#faq-source-card-${CSS.escape(control.dataset.faqId ?? "")}-${CSS.escape(control.dataset.sourceRef ?? "")}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (action === "faq-page") {
    const index = Number(control.dataset.index);
    if (Number.isInteger(index) && index >= 0) {
      answerPage = index;
      render();
      document.querySelector("#library-main")?.scrollTo({ top: 0, behavior: "smooth" });
    }
    return;
  }
  if (action === "trailer-moment") {
    const index = Number(control.dataset.index);
    const trailer = route.page === "trailer" ? trailerDetails.get(route.slug) : undefined;
    if (trailer && Number.isInteger(index) && index >= 0 && index < trailer.moments.length) {
      trailerMomentIndex = index;
      render();
    }
    return;
  }
  if (action === "download-epub") {
    const slug = control.dataset.slug;
    if (!slug) {
      actionStatusElement.textContent = "This book does not have a valid download ID.";
      return;
    }
    actionStatusElement.textContent = "Preparing your EPUB download…";
    void downloadBookEpub(slug).then((blob) => {
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `${slug}.epub`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
      actionStatusElement.textContent = "Your EPUB download is ready.";
    }).catch((error: unknown) => {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not prepare this book download.";
    });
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
  if (action === "toggle-bionic") {
    const updated = ReaderPreferencesSchema.safeParse({ ...readerPreferences, bionicMode: !readerPreferences.bionicMode });
    if (!updated.success) {
      actionStatusElement.textContent = "The reader settings update is invalid.";
      return;
    }
    try {
      localStorage.setItem(READER_SETTINGS_KEY, JSON.stringify(updated.data));
      readerPreferences = updated.data;
      render();
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not save your reader settings.";
    }
    return;
  }
  if (action === "toggle-bookmark") {
    const slug = control.dataset.slug;
    const index = Number(control.dataset.index);
    const book = slug ? bookDetails.get(slug) : undefined;
    const chapter = book?.chapters[index];
    if (!slug || !chapter || !Number.isInteger(index)) {
      actionStatusElement.textContent = "This chapter cannot be bookmarked.";
      return;
    }
    try {
      const bookmarks = readReaderBookmarks(slug);
      const existing = bookmarks.find((bookmark) => bookmark.chapterIndex === index);
      const updated = existing
        ? bookmarks.filter((bookmark) => bookmark.id !== existing.id)
        : [{
          id: `bm-${Date.now()}`,
          chapterIndex: index,
          paragraphText: chapter.title.slice(0, 120),
          addedAt: new Date().toISOString(),
        }, ...bookmarks].slice(0, 50);
      saveReaderBookmarks(slug, updated);
      render();
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not update your bookmarks.";
    }
    return;
  }
  if (action === "delete-bookmark") {
    const slug = control.dataset.slug;
    const bookmarkId = control.dataset.bookmarkId;
    if (!slug || !bookmarkId) return;
    try {
      saveReaderBookmarks(slug, readReaderBookmarks(slug).filter((bookmark) => bookmark.id !== bookmarkId));
      render();
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not remove this bookmark.";
    }
    return;
  }
  if (action === "save-highlight") {
    const slug = control.dataset.slug;
    const index = Number(control.dataset.index);
    const title = control.dataset.title;
    const reader = control.closest<HTMLElement>(".reader-shell")?.querySelector<HTMLElement>("[data-reader-content]");
    const selection = window.getSelection();
    const selectedText = selection?.toString().trim() ?? "";
    const anchorParagraph = selection?.anchorNode instanceof Element
      ? selection.anchorNode.closest("p")
      : selection?.anchorNode?.parentElement?.closest("p");
    const focusParagraph = selection?.focusNode instanceof Element
      ? selection.focusNode.closest("p")
      : selection?.focusNode?.parentElement?.closest("p");
    if (!slug || !Number.isInteger(index) || !title || !reader || !selection?.anchorNode || !reader.contains(selection.anchorNode) || !selectedText) {
      actionStatusElement.textContent = "Select text in this chapter before saving a highlight.";
      return;
    }
    if (!anchorParagraph || anchorParagraph !== focusParagraph) {
      actionStatusElement.textContent = "Select text within a single paragraph to save a highlight.";
      return;
    }
    if (selectedText.length > 600) {
      actionStatusElement.textContent = "Select a shorter passage (600 characters or fewer).";
      return;
    }
    const note = window.prompt("Add a note to this highlight (optional):", "");
    if (note === null) return;
    if (note.length > 2000) {
      actionStatusElement.textContent = "Keep the note under 2,000 characters.";
      return;
    }
    const colorControl = content.querySelector<HTMLSelectElement>("[data-reader-annotation-color]");
    const annotation = ReaderAnnotationSchema.safeParse({
      id: crypto.randomUUID(),
      slug,
      chapterIndex: index,
      chapterTitle: title,
      selectedText,
      note: note.trim(),
      color: colorControl?.value ?? "amber",
      createdAt: Date.now(),
    });
    if (!annotation.success) {
      actionStatusElement.textContent = "The selected text could not be saved as a highlight.";
      return;
    }
    try {
      saveReaderAnnotations(slug, [...readReaderAnnotations(slug), annotation.data]);
      selection.removeAllRanges();
      render();
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not save this highlight.";
    }
    return;
  }
  if (action === "delete-annotation") {
    const slug = control.dataset.slug;
    const annotationId = control.dataset.annotationId;
    if (!slug || !annotationId) return;
    try {
      saveReaderAnnotations(slug, readReaderAnnotations(slug).filter((annotation) => annotation.id !== annotationId));
      render();
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not remove this highlight.";
    }
    return;
  }
  if (action === "read-aloud") {
    if (!("speechSynthesis" in window)) {
      actionStatusElement.textContent = "Read aloud is not supported by this browser.";
      return;
    }
    if (readerSpeechActive) {
      window.speechSynthesis.cancel();
      readerSpeechActive = false;
      render();
      return;
    }
    const reader = control.closest<HTMLElement>(".reader-shell")?.querySelector<HTMLElement>("[data-reader-content]");
    const text = reader?.innerText.trim();
    if (!text) {
      actionStatusElement.textContent = "There is no chapter text available to read aloud.";
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => {
      readerSpeechActive = false;
      if (route.page === "read") render();
    };
    utterance.onerror = () => {
      readerSpeechActive = false;
      actionStatusElement.textContent = "Read aloud stopped because the browser could not continue.";
      if (route.page === "read") render();
    };
    readerSpeechActive = true;
    window.speechSynthesis.speak(utterance);
    render();
    return;
  }
  if (action === "ask-source-ref" || action === "ask-source-video") {
    const source = askAnswer?.sources.find((item) =>
      action === "ask-source-ref"
        ? item.ref === control.dataset.sourceRef
        : item.videoId === control.dataset.videoId,
    );
    if (!source) return;
    if (action === "ask-source-video" || (source.kind === "video" && source.videoId)) {
      activeAskVideoId = activeAskVideoId === source.videoId ? "" : source.videoId ?? "";
      render();
    }
    document.getElementById(`ask-source-${source.ref}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (action === "download-ask-text") {
    const conversation = askConversations.find((item) => item.id === control.dataset.chatId);
    const index = Number(control.dataset.index);
    const message = conversation?.messages[index];
    if (!message || message.role !== "assistant" || (!message.outline && !message.transcript) || !message.artifactTitle) {
      askError = "This saved response is not available for download.";
      render();
      return;
    }
    try {
      const filename = message.artifactTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80)
        || (message.transcript ? "sermon-transcript" : "teaching-outline");
      const url = URL.createObjectURL(new Blob([message.content], { type: "text/plain;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${filename}.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      askError = error instanceof Error ? error.message : "Could not download this response.";
      render();
    }
    return;
  }
  if (action === "print-ask-chat") {
    if (!askConversations.find((conversation) => conversation.id === activeAskConversationId)?.messages.length) {
      askError = "Ask a question before printing this conversation.";
      render();
      return;
    }
    window.print();
    return;
  }
  if (action === "new-ask-chat") {
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ask-${Date.now()}`;
    const conversation = AskConversationSchema.parse({
      id,
      title: "New conversation",
      updatedAt: new Date().toISOString(),
      messages: [],
    });
    const updatedConversations = [conversation, ...askConversations].slice(0, 100);
    try {
      saveAskConversations(updatedConversations, id);
      askConversations = updatedConversations;
      activeAskConversationId = id;
      askQuestion = "";
      askAnswer = null;
      askError = "";
      activeAskVideoId = "";
      render();
    } catch (error) {
      askError = error instanceof Error ? error.message : "Could not start a new conversation.";
      render();
    }
    return;
  }
  if (action === "load-ask-chat") {
    const conversation = askConversations.find((item) => item.id === control.dataset.chatId);
    if (!conversation) {
      askError = "That saved conversation is no longer available.";
      render();
      return;
    }
    try {
      saveAskConversations(askConversations, conversation.id);
      activeAskConversationId = conversation.id;
      askQuestion = [...conversation.messages].reverse().find((message) => message.role === "user")?.content ?? "";
      const lastAnswer = [...conversation.messages].reverse().find((message) => message.role === "assistant");
      askAnswer = lastAnswer ? { answer: lastAnswer.content, sources: lastAnswer.sources ?? [] } : null;
      askError = "";
      activeAskVideoId = "";
      render();
    } catch (error) {
      askError = error instanceof Error ? error.message : "Could not restore this conversation.";
      render();
    }
    return;
  }
  if (action === "delete-ask-chat") {
    const chatId = control.dataset.chatId;
    if (!chatId || !window.confirm("Delete this saved Ask PJDL conversation?")) return;
    const updatedConversations = askConversations.filter((conversation) => conversation.id !== chatId);
    const nextActiveId = activeAskConversationId === chatId ? updatedConversations[0]?.id ?? "" : activeAskConversationId;
    const nextActive = updatedConversations.find((conversation) => conversation.id === nextActiveId);
    try {
      saveAskConversations(updatedConversations, nextActiveId);
      askConversations = updatedConversations;
      activeAskConversationId = nextActiveId;
      askQuestion = [...(nextActive?.messages ?? [])].reverse().find((message) => message.role === "user")?.content ?? "";
      const lastAnswer = [...(nextActive?.messages ?? [])].reverse().find((message) => message.role === "assistant");
      askAnswer = lastAnswer ? { answer: lastAnswer.content, sources: lastAnswer.sources ?? [] } : null;
      askError = "";
      render();
    } catch (error) {
      askError = error instanceof Error ? error.message : "Could not delete this conversation.";
      render();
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
  if (searchKey === "answers") {
    answerQuery = input.value;
    answerPage = 0;
  }
  render();
  const nextInput = content.querySelector<HTMLInputElement>(`[data-search="${searchKey}"]`);
  nextInput?.focus();
  nextInput?.setSelectionRange(cursor, cursor);
}

async function handleAskSelection(target: HTMLSelectElement): Promise<void> {
  const field = target.dataset.askParam;
  if (!field) return;
  askError = "";
  if (field === "scope") {
    const parsed = z.enum(["all", "books", "videos"]).safeParse(target.value);
    if (!parsed.success) {
      askError = "Choose a valid search scope.";
      render();
      return;
    }
    askScope = parsed.data;
  } else if (field === "purpose") {
    const parsed = z.enum(["chat", "teaching-outline", "video-transcript", "video-teaching-outline"]).safeParse(target.value);
    if (!parsed.success) {
      askError = "Choose a valid Ask PJDL request.";
      render();
      return;
    }
    askPurpose = parsed.data;
    if (askPurpose === "teaching-outline") askScope = "books";
    if (askPurpose === "video-transcript" || askPurpose === "video-teaching-outline") askScope = "videos";
  } else if (field === "videoId") {
    const parsed = z.string().regex(/^[A-Za-z0-9_-]{11}$/).or(z.literal("")).safeParse(target.value);
    if (!parsed.success || (parsed.data && !feed?.videos.videos.some((video) => video.videoId === parsed.data))) {
      askError = "Choose a published video from the list.";
      render();
      return;
    }
    askVideoId = parsed.data;
  } else if (field === "bookSlug") {
    const parsed = z.string().min(1).safeParse(target.value);
    if (!parsed.success || !feed?.books.books.some((book) => book.slug === parsed.data)) {
      askBookSlug = "";
      askChapterNumber = undefined;
      render();
      return;
    }
    askBookSlug = parsed.data;
    askChapterNumber = undefined;
    if (!bookDetails.has(askBookSlug)) {
      askBookLoading = true;
      render();
      try {
        const result = await loadBook(askBookSlug);
        bookDetails.set(askBookSlug, result.book);
      } catch (error) {
        askError = error instanceof Error ? error.message : "Could not load this book's chapters.";
      } finally {
        askBookLoading = false;
        if (route.page === "ask") render();
      }
      return;
    }
  } else if (field === "chapterNumber") {
    if (!target.value) {
      askChapterNumber = undefined;
    } else {
      const chapterNumber = Number(target.value);
      const chapterExists = bookDetails.get(askBookSlug)?.chapters.some((chapter) => chapter.number === chapterNumber);
      if (!Number.isInteger(chapterNumber) || !chapterExists) {
        askError = "Choose a chapter from the selected book.";
        render();
        return;
      }
      askChapterNumber = chapterNumber;
    }
  }
  if (route.page === "ask") render();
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
  const purpose = String(data.get("purpose") ?? "");
  const scope = String(data.get("scope") ?? "");
  const videoId = String(data.get("videoId") ?? "");
  if ((purpose === "video-transcript" || purpose === "video-teaching-outline") && !videoId) {
    askError = "Choose a published video first.";
    render();
    return;
  }
  if (purpose === "teaching-outline" && (!askBookSlug || !askChapterNumber)) {
    askError = "Choose a book and chapter before creating a teaching outline.";
    render();
    return;
  }
  const options = {
    purpose,
    scope,
    ...(videoId ? { videoId } : {}),
    ...(scope === "books" && askBookSlug && askChapterNumber
      ? { chapter: { slug: askBookSlug, chapterNumber: askChapterNumber } }
      : {}),
  };
  const validatedRequest = AskRequestSchema.safeParse({ query, ...options });
  if (!validatedRequest.success) {
    askError = "The Ask PJDL request options are invalid. Review your selections and try again.";
    render();
    return;
  }
  const activeConversation = askConversations.find((conversation) => conversation.id === activeAskConversationId);
  const conversationId = activeConversation?.id
    ?? (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ask-${Date.now()}`);
  const userMessage = { role: "user" as const, content: query };
  const updatedConversation = {
    id: conversationId,
    title: activeConversation?.messages.length
      ? activeConversation.title
      : query.slice(0, 72) + (query.length > 72 ? "…" : ""),
    updatedAt: new Date().toISOString(),
    messages: [...(activeConversation?.messages ?? []), userMessage].slice(-1000),
  };
  askConversations = [updatedConversation, ...askConversations.filter((conversation) => conversation.id !== conversationId)].slice(0, 100);
  activeAskConversationId = conversationId;
  try {
    saveAskConversations(askConversations, activeAskConversationId);
  } catch (error) {
    askError = error instanceof Error ? error.message : "Could not save this conversation.";
    render();
    return;
  }
  askQuestion = query;
  askBusy = true;
  askError = "";
  askAnswer = null;
  activeAskVideoId = "";
  render();
  try {
    const { query: validatedQuery, ...validatedOptions } = validatedRequest.data;
    const response = await askLibrary(validatedQuery, validatedOptions);
    askAnswer = { ...response, sources: sanitizeAskSources(response.sources) };
    const currentConversation = askConversations.find((conversation) => conversation.id === conversationId);
    if (!currentConversation) throw new Error("The active Ask PJDL conversation could not be found.");
    const isOutline = purpose === "teaching-outline"
      || purpose === "video-teaching-outline"
      || (purpose === "chat" && scope === "books" && Boolean(askChapterNumber) && /\boutline\b|\bteaching plan\b|\blesson plan\b/i.test(query));
    const videoTitle = feed?.videos.videos.find((video) => video.videoId === videoId)?.title ?? "Published video";
    const selectedChapter = askBookSlug && askChapterNumber
      ? bookDetails.get(askBookSlug)?.chapters.find((chapter) => chapter.number === askChapterNumber)
      : undefined;
    const artifactTitle = purpose === "video-transcript"
      ? `${videoTitle} - Sermon Transcript`
      : purpose === "video-teaching-outline"
        ? `${videoTitle} - Teaching Outline`
        : isOutline && selectedChapter
          ? `${bookDetails.get(askBookSlug)?.title ?? "Book"} - Chapter ${askChapterNumber} - Teaching Outline`
          : undefined;
    const savedAnswer = {
      role: "assistant" as const,
      content: askAnswer.answer,
      sources: askAnswer.sources,
      ...(isOutline ? { outline: true } : {}),
      ...(purpose === "video-transcript" ? { transcript: true } : {}),
      ...(artifactTitle ? { artifactTitle } : {}),
    };
    askConversations = [{
      ...currentConversation,
      updatedAt: new Date().toISOString(),
      messages: [...currentConversation.messages, savedAnswer].slice(-1000),
    }, ...askConversations.filter((conversation) => conversation.id !== conversationId)].slice(0, 100);
    try {
      saveAskConversations(askConversations, activeAskConversationId);
    } catch (error) {
      askError = error instanceof Error ? error.message : "The answer was generated but could not be saved.";
    }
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
  if (target.dataset.askParam) {
    void handleAskSelection(target);
    return;
  }
  if (target.dataset.readerSetting) {
    const setting = target.dataset.readerSetting;
    const value = setting === "theme" || setting === "fontFamily"
      ? target.value
      : Number(target.value);
    const updated = ReaderPreferencesSchema.safeParse({ ...readerPreferences, [setting]: value });
    if (!updated.success) {
      actionStatusElement.textContent = "The reader settings update is invalid.";
      return;
    }
    try {
      localStorage.setItem(READER_SETTINGS_KEY, JSON.stringify(updated.data));
      readerPreferences = updated.data;
    } catch (error) {
      actionStatusElement.textContent = error instanceof Error ? error.message : "Could not save your reader settings.";
    }
    render();
    return;
  }
  if (target.dataset.filter === "playlist") selectedPlaylist = target.value;
  if (target.dataset.filter === "category") {
    selectedCategory = target.value;
    answerPage = 0;
  }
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
  if (readerScrollTimer !== undefined) window.clearTimeout(readerScrollTimer);
  saveVisibleReaderPosition();
  if (readerSpeechActive && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    readerSpeechActive = false;
  }
  route = parseRoute();
  render();
  document.querySelector("#library-main")?.scrollTo({ top: 0 });
});
document.querySelector<HTMLElement>("#library-main")?.addEventListener("scroll", () => {
  if (!content.querySelector("[data-reader-content]")) return;
  if (readerScrollTimer !== undefined) window.clearTimeout(readerScrollTimer);
  readerScrollTimer = window.setTimeout(saveVisibleReaderPosition, 250);
}, { passive: true });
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
