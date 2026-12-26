import LibraryGrid from "../LibraryGrid";
import LibraryNav from "../LibraryNav";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readPublishedBooks } from "@/lib/library-welcome-content";

export const revalidate = 60;

export const metadata = {
  title: "Books | Pastor Josh Digital Library",
  description: "Browse and read published books from Pastor Josh Digital Library.",
};

export default async function LibraryBooksPage() {
  const [books, branding] = await Promise.all([
    readPublishedBooks(),
    readLibraryBranding(),
  ]);
  const light = branding.colorMode === "light";

  return (
    <div
      data-pjdl-mode={branding.colorMode}
      style={{ colorScheme: branding.colorMode }}
      className={`min-h-dvh lg:pl-64 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}
    >
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-5xl px-4 pb-24 pt-4 sm:px-6 lg:px-10 lg:pb-10">
        <LibraryGrid books={books} colorMode={branding.colorMode} />
      </main>
    </div>
  );
}
