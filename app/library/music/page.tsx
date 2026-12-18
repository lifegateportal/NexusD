import LibraryNav from "../LibraryNav";
import LibraryMusicManager from "./LibraryMusicManager";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const metadata = {
  title: "Music | Pastor Josh Digital Library",
  description: "Listen to music videos published to the Pastor Josh Digital Library.",
};

export default async function LibraryMusicPage() {
  const branding = await readLibraryBranding();
  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100 lg:pl-64">
      <LibraryNav />
      <main className="mx-auto min-h-dvh max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:px-10 lg:pb-10">
        <LibraryMusicManager musicVideoDisplayOrder={branding.musicVideoDisplayOrder} />
      </main>
    </div>
  );
}