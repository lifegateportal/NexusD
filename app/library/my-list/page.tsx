import LibraryNav from "../LibraryNav";
import MyListPanel from "../MyListPanel";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "My Reading List | Pastor Josh Digital Library",
  description: "View and manage the books you have saved.",
};

export default async function LibraryMyListPage() {
  const branding = await readLibraryBranding();
  const light = branding.colorMode === "light";

  return (
    <div
      data-pjdl-mode={branding.colorMode}
      style={{ colorScheme: branding.colorMode }}
      className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}
    >
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-5xl px-5 pb-24 pt-8 lg:px-10 lg:pb-12">
        <MyListPanel colorMode={branding.colorMode} standalone />
      </main>
    </div>
  );
}
