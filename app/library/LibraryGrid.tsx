"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { PublishedBookEntry } from "@/lib/schemas/published-book";
import { trackLibraryInteraction } from "@/lib/library-analytics-client";

// ── Theme maps ────────────────────────────────────────────────────────────────

const COVER_GRADIENT: Record<string, string> = {
  amber:   "from-amber-950 via-amber-900 to-amber-800",
  cyan:    "from-cyan-950 via-cyan-900 to-cyan-800",
  emerald: "from-emerald-950 via-emerald-900 to-emerald-800",
  rose:    "from-rose-950 via-rose-900 to-rose-800",
  violet:  "from-violet-950 via-violet-900 to-violet-800",
  slate:   "from-slate-900 via-slate-800 to-slate-700",
};

const COVER_TITLE: Record<string, string> = {
  amber:   "text-amber-100",
  cyan:    "text-cyan-100",
  emerald: "text-emerald-100",
  rose:    "text-rose-100",
  violet:  "text-violet-100",
  slate:   "text-slate-100",
};

// ── Book card ─────────────────────────────────────────────────────────────────

export function LibraryBookCard({
  book,
  colorMode,
}: {
  book: PublishedBookEntry;
  colorMode: "dark" | "light";
}) {
  const light = colorMode === "light";
  const accent = book.coverAccent ?? "amber";
  const grad   = COVER_GRADIENT[accent] ?? COVER_GRADIENT.amber;
  const title  = COVER_TITLE[accent]    ?? COVER_TITLE.amber;

  return (
    <Link href={`/library/${book.slug}`} className="group flex h-full flex-col">
      {/* Book cover illustration */}
      {/* Book cover — real photo if available, gradient fallback */}
      <div
        className={`relative mb-4 aspect-[2/3] w-full overflow-hidden rounded-2xl ${book.coverImageUrl ? "bg-slate-900" : `bg-gradient-to-br ${grad}`} shadow-xl ring-1 ring-white/5 transition duration-300 group-hover:scale-[1.02] group-hover:shadow-2xl group-hover:ring-white/10`}
      >
        {book.coverImageUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={book.coverImageUrl}
            alt={`${book.title} cover`}
            className="h-full w-full object-cover"
          />
        ) : (
          <>
            {/* Spine */}
            <div className="absolute inset-y-0 left-0 w-3 bg-black/25" />
            {/* Page edges */}
            <div className="absolute inset-y-2 right-2 w-2 rounded-sm bg-white/[0.06]" />
            <div className="absolute inset-y-3 right-5 w-1 rounded-sm bg-white/[0.03]" />
            {/* Bottom gradient */}
            <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/70 to-transparent" />
            {/* Cover text */}
            <div className="absolute inset-0 flex flex-col items-center justify-center px-7 text-center">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/40">
                {book.authorName}
              </p>
              <h2
                className={`text-xl font-bold leading-snug tracking-tight ${title}`}
                style={{ fontFamily: "Georgia, serif" }}
              >
                {book.title}
              </h2>
              {book.subtitle && (
                <p
                  className="mt-2 text-sm leading-snug text-white/45"
                  style={{ fontFamily: "Georgia, serif" }}
                >
                  {book.subtitle}
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {/* Below-cover metadata */}
      <div className="flex flex-1 px-0.5">
        <h3 className={`min-h-[2.75rem] line-clamp-2 font-semibold leading-snug transition-colors ${light ? "text-slate-900 group-hover:text-black" : "text-slate-100 group-hover:text-white"}`}>
          {book.title}
        </h3>
      </div>
    </Link>
  );
}

// ── Grid with search ──────────────────────────────────────────────────────────

export default function LibraryGrid({
  books,
  colorMode,
}: {
  books: PublishedBookEntry[];
  colorMode: "dark" | "light";
}) {
  const light = colorMode === "light";
  const [query, setQuery] = useState("");

  const filtered = query.trim()
    ? books.filter((b) => {
        const q = query.toLowerCase();
        return (
          b.title.toLowerCase().includes(q) ||
          b.authorName.toLowerCase().includes(q) ||
          b.synopsis.toLowerCase().includes(q)
        );
      })
    : books;

  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer = window.setTimeout(() => {
      trackLibraryInteraction({
        eventType: "search",
        hasResults: filtered.length > 0,
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [filtered.length, query]);

  return (
    <div>
      <header className={`sticky top-0 z-20 -mx-4 mb-4 border-b px-4 py-3 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10 ${light ? "border-slate-200 bg-white" : "border-slate-800/60 bg-slate-950"}`}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[auto_minmax(0,1fr)_auto] md:gap-4">
          <h1 className={`min-w-0 text-2xl font-bold tracking-tight ${light ? "text-slate-950" : "text-white"}`}>
            Books
          </h1>
          <Link
            href="/library/my-list"
            className={`col-start-2 row-start-1 inline-flex min-h-12 items-center justify-center rounded-xl border px-4 text-sm font-semibold md:col-start-3 ${light ? "border-slate-300 text-cyan-800" : "border-slate-700 text-cyan-300"}`}
          >
            My List
          </Link>
          {books.length > 0 && (
            <label className="relative col-span-2 row-start-2 block min-w-0 md:col-span-1 md:col-start-2 md:row-start-1 md:w-1/2 md:min-w-60 md:justify-self-end">
              <span className="sr-only">Search books and authors</span>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              >
                <path d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search books, authors…"
                className={`min-h-12 w-full rounded-xl border pl-11 pr-4 text-base outline-none transition focus:ring-1 ${light ? "border-slate-300 bg-white text-slate-900 placeholder-slate-500 focus:border-slate-500 focus:ring-slate-400" : "border-slate-700/60 bg-slate-900/60 text-slate-200 placeholder-slate-600 focus:border-slate-500 focus:ring-slate-600"}`}
              />
            </label>
          )}
        </div>
      </header>

      {books.length === 0 ? (
        <div className={`flex min-h-48 items-center justify-center rounded-2xl border px-5 text-center ${light ? "border-slate-200 bg-white text-slate-600" : "border-slate-800 bg-slate-900/50 text-slate-400"}`}>
          No books have been published yet.
        </div>
      ) : (
        <>
          <p className={`mb-4 text-xs font-medium ${light ? "text-slate-600" : "text-slate-400"}`}>
            {filtered.length} {filtered.length === 1 ? "book" : "books"}
            {query ? ` matching "${query}"` : " published"}
          </p>

          {filtered.length === 0 ? (
            <div className="flex min-h-[30vh] flex-col items-center justify-center text-center">
              <p className={`mb-1 ${light ? "text-slate-700" : "text-slate-400"}`}>No books match your search.</p>
              <button
                onClick={() => setQuery("")}
                className={`mt-3 inline-flex min-h-12 items-center px-4 text-sm underline-offset-2 transition hover:underline ${light ? "text-slate-700 hover:text-black" : "text-slate-400 hover:text-white"}`}
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 sm:gap-y-10 lg:grid-cols-3 lg:gap-10">
              {filtered.map((book) => (
                <LibraryBookCard key={book.slug} book={book} colorMode={colorMode} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
