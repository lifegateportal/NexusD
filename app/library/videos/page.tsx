import LibraryNav from "../LibraryNav";
import LibraryVideoManager from "./LibraryVideoManager";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const metadata = {
  title: "Sermons | Pastor Josh Digital Library",
  description: "Watch published sermons and search their approved timestamped transcripts.",
};

export default async function LibraryVideosPage() {
  const branding = await readLibraryBranding();
  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100 lg:pl-64">
      <LibraryNav />
      <main className="mx-auto min-h-dvh max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:px-10 lg:pb-10">
        <LibraryVideoManager videoDisplayOrder={branding.videoDisplayOrder} accentColor={branding.accentColor} />
      </main>
    </div>
  );
}
