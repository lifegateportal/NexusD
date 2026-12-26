"use client";

import { useState } from "react";
import Link from "next/link";
import type { PublishedBookEntry } from "@/lib/schemas/published-book";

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

const ACCENT_ACTION: Record<keyof typeof COVER_GRADIENT, { light: string; dark: string }> = {
  amber: { light: "text-amber-800", dark: "text-amber-300" },
  cyan: { light: "text-cyan-800", dark: "text-cyan-300" },
  emerald: { light: "text-emerald-800", dark: "text-emerald-300" },
  rose: { light: "text-rose-800", dark: "text-rose-300" },
  violet: { light: "text-violet-800", dark: "text-violet-300" },
  slate: { light: "text-slate-700", dark: "text-slate-300" },
};

// ── Book card ─────────────────────────────────────────────────────────────────

export function LibraryBookCard({
  book,
  colorMode,
  accentColor,
}: {
  book: PublishedBookEntry;
  colorMode: "dark" | "light";
  accentColor: keyof typeof COVER_GRADIENT;
}) {
  const light = colorMode === "light";
  const accent = book.coverAccent ?? "amber";
  const grad   = COVER_GRADIENT[accent] ?? COVER_GRADIENT.amber;
  const title  = COVER_TITLE[accent]    ?? COVER_TITLE.amber;
  const readAction = ACCENT_ACTION[accentColor][light ? "light" : "dark"];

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
      <div className="flex flex-1 flex-col px-0.5">
        <h3 className={`mb-1 min-h-[2.75rem] line-clamp-2 font-semibold leading-snug transition-colors ${light ? "text-slate-900 group-hover:text-black" : "text-slate-100 group-hover:text-white"}`}>
          {book.title}
        </h3>
        <p className={`min-h-[2.875rem] line-clamp-2 text-sm leading-relaxed ${light ? "text-slate-600" : "text-slate-400"}`}>
          {book.subtitle}
        </p>
        <span className={`mt-auto inline-flex min-h-12 items-center text-sm font-semibold ${readAction}`}>
          Read book <span aria-hidden className="ml-1">→</span>
        </span>
      </div>
    </Link>
  );
}

// ── Grid with search ──────────────────────────────────────────────────────────

export default function LibraryGrid({
  books,
  colorMode,
  accentColor,
}: {
  books: PublishedBookEntry[];
  colorMode: "dark" | "light";
  accentColor: keyof typeof COVER_GRADIENT;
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

  return (
    <div>
      {/* Search input */}
      <div className="relative mb-8">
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
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search books, authors…"
          className={`w-full rounded-xl border py-3 pl-11 pr-4 text-base outline-none transition focus:ring-1 ${light ? "border-slate-300 bg-white text-slate-900 placeholder-slate-500 focus:border-slate-500 focus:ring-slate-400" : "border-slate-700/60 bg-slate-900/60 text-slate-200 placeholder-slate-600 focus:border-slate-500 focus:ring-slate-600"}`}
        />
      </div>

      {/* Book count */}
      <p className={`mb-8 text-xs font-medium ${light ? "text-slate-600" : "text-slate-400"}`}>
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
            <LibraryBookCard key={book.slug} book={book} colorMode={colorMode} accentColor={accentColor} />
          ))}
        </div>
      )}
    </div>
  );
}
