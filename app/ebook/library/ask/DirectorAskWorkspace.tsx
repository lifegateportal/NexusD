"use client";

import Link from "next/link";
import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { NexusNav } from "@/app/components/NexusNav";
import LibraryAssistant from "@/app/library/ask/LibraryAssistant";

export default function DirectorAskWorkspace() {
  const router = useRouter();
  const handleNavSelect = useCallback((id: string) => {
    router.push(id === "ebook" ? "/ebook?tab=pipeline" : "/");
  }, [router]);

  return (
    <div className="flex h-dvh max-h-dvh overflow-hidden bg-shell-950 bg-grid bg-radial-glow safe-area-frame text-slate-100">
      <NexusNav active="library" onSelect={handleNavSelect} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-4 pb-[max(env(safe-area-inset-bottom),_3.75rem)] pt-4 sm:px-6 lg:pb-6 lg:pt-6">
        <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
          <header className="shrink-0 border-b border-slate-800/70 pb-3">
            <Link href="/ebook/library" className="inline-flex min-h-12 items-center text-sm font-semibold text-cyan-300">
              ← Library Studio
            </Link>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Ask your library</h1>
            <p className="mt-1 text-sm text-slate-400">
              Search published books and sermons, choose chapters, or create sermon transcripts and outlines.
            </p>
          </header>
          <LibraryAssistant includeAdvancedTools />
        </div>
      </main>
    </div>
  );
}
