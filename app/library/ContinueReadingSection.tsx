"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { PublishedBookEntry } from "@/lib/schemas/published-book";
import { getReadingPosition, type ReaderPosition } from "@/lib/reader-store";

type RecentBook = {
  book: PublishedBookEntry;
  position: ReaderPosition;
};

export default function ContinueReadingSection({
  books,
  light,
}: {
  books: PublishedBookEntry[];
  light: boolean;
}) {
  const [recentBooks, setRecentBooks] = useState<RecentBook[]>([]);

  useEffect(() => {
    const recent = books.flatMap((book) => {
      const position = getReadingPosition(book.slug);
      if (!position || !Number.isFinite(Date.parse(position.lastReadAt))) return [];
      return [{ book, position }];
    });
    recent.sort((left, right) => Date.parse(right.position.lastReadAt) - Date.parse(left.position.lastReadAt));
    setRecentBooks(recent.slice(0, 6));
  }, [books]);

  return (
    <div>
      <div className="mb-5">
        <p className={`text-xs font-bold uppercase tracking-[0.2em] ${light ? "text-slate-600" : "text-slate-400"}`}>Your reading</p>
        <h2 className={`mt-2 text-xl font-bold sm:text-2xl ${light ? "text-slate-950" : "text-white"}`}>Continue reading</h2>
      </div>
      {recentBooks.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {recentBooks.map(({ book, position }) => (
          <li key={book.slug}>
            <Link
              href={`/library/${encodeURIComponent(book.slug)}/read`}
              className={`flex min-h-24 flex-col justify-between rounded-xl border p-4 transition-colors ${light ? "border-slate-200 bg-white hover:border-slate-400" : "border-slate-800 bg-slate-900/60 hover:border-slate-600"}`}
            >
              <span>
                <span className={`block text-xs ${light ? "text-slate-600" : "text-slate-400"}`}>{book.authorName}</span>
                <span className={`mt-1 block line-clamp-2 font-semibold ${light ? "text-slate-950" : "text-slate-100"}`}>{book.title}</span>
              </span>
              <span className={`mt-3 flex items-center justify-between gap-3 text-xs ${light ? "text-slate-600" : "text-slate-400"}`}>
                <span>Resume reading</span>
                <time dateTime={position.lastReadAt}>
                  {new Date(position.lastReadAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </time>
              </span>
            </Link>
          </li>
          ))}
        </ul>
      ) : (
        <p className={`text-sm ${light ? "text-slate-600" : "text-slate-400"}`}>
          Books you start reading on this device will appear here. <Link className="underline underline-offset-4" href="/library/books">Browse books</Link>
        </p>
      )}
    </div>
  );
}
