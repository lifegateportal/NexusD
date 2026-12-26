import LibraryNav from "../LibraryNav";
import LibraryAssistant from "./LibraryAssistant";
import { notFound } from "next/navigation";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Ask the Library | Pastor Josh Digital Library",
  description: "Ask questions answered only from published books and sermon transcripts.",
};

export default async function LibraryAskPage() {
  const branding = await readLibraryBranding();
  if (!branding.askLibraryEnabled) notFound();

  return (
    <div data-pjdl-ask-chat className="min-h-dvh bg-slate-950 text-slate-100 lg:pl-64">
      <LibraryNav />
      <main className="mx-auto flex h-dvh max-h-dvh max-w-5xl flex-col overflow-hidden px-4 pb-20 sm:px-6 lg:px-10 lg:pb-0">
        <header className="shrink-0 border-b border-slate-800/70 py-2 lg:py-3">
          <h1 className="text-lg font-bold tracking-tight text-white lg:text-2xl">Ask the library</h1>
        </header>
        <LibraryAssistant />
      </main>
    </div>
  );
}
