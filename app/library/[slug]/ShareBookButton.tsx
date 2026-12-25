"use client";

import { useState } from "react";

type ShareBookButtonProps = {
  slug: string;
  title: string;
};

export function ShareBookButton({ slug, title }: ShareBookButtonProps) {
  const [status, setStatus] = useState("");

  async function shareBook() {
    const url = new URL(`/library/${encodeURIComponent(slug)}`, window.location.origin).toString();
    const shareData = { title, text: `Read "${title}" in the PJDL Library`, url };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
        setStatus("Book shared.");
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }

    try {
      if (!navigator.clipboard?.writeText) throw new Error("Link sharing is unavailable in this browser.");
      await navigator.clipboard.writeText(url);
      setStatus("Book link copied. Send it to your friends.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not share the book link.");
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={() => void shareBook()}
        className="inline-flex min-h-14 min-w-12 items-center justify-center gap-2 rounded-2xl border border-slate-500/50 bg-slate-900/60 px-6 text-base font-semibold text-slate-100 transition hover:border-slate-400 active:scale-[0.97]"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5" aria-hidden="true">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="m8.7 10.7 6.6-4.4M8.7 13.3l6.6 4.4" />
        </svg>
        Share Book
      </button>
      {status && <p role="status" aria-live="polite" className="text-center text-xs text-slate-400">{status}</p>}
    </div>
  );
}
