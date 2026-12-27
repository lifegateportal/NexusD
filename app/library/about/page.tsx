import Link from "next/link";
import LibraryNav from "../LibraryNav";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readPublicLibraryCommunitySettings } from "@/lib/library-community-store";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "About | Pastor Josh Digital Library",
  description: "Learn about Pastor Josh Digital Library.",
};

export default async function LibraryAboutPage() {
  const [branding, settings] = await Promise.all([
    readLibraryBranding(),
    readPublicLibraryCommunitySettings(),
  ]);
  const light = branding.colorMode === "light";
  const heading = light ? "text-slate-950" : "text-white";
  const body = light ? "text-slate-600" : "text-slate-300";
  const divider = light ? "border-slate-200" : "border-slate-800";
  const aboutEyebrow = (settings.aboutEyebrow ?? "").trim();
  const showAboutEyebrow = aboutEyebrow.length > 0 && aboutEyebrow !== branding.shortName;
  const paragraphs = settings.aboutBody.split(/\n\s*\n/).filter(Boolean);

  return (
    <div data-pjdl-mode={branding.colorMode} style={{ colorScheme: branding.colorMode }} className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}>
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-5xl px-5 pb-24 pt-8 lg:px-10 lg:pb-12">
        <header className={`border-b pb-7 ${divider}`}>
          {showAboutEyebrow && <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-600">{aboutEyebrow}</p>}
          <h1 className={`${showAboutEyebrow ? "mt-2 " : ""}text-3xl font-bold tracking-tight ${heading}`}>{settings.aboutTitle}</h1>
          {settings.aboutIntro && <p className={`mt-3 max-w-3xl text-base leading-relaxed ${body}`}>{settings.aboutIntro}</p>}
        </header>
        <section className={`max-w-3xl border-b py-8 ${divider}`}>
          <h2 className={`text-xl font-bold ${heading}`}>About {settings.aboutPastorName}</h2>
          {settings.aboutPastorBio && <p className={`mt-3 text-sm leading-7 ${body}`}>{settings.aboutPastorBio}</p>}
        </section>
        <section className="max-w-3xl py-8">
          <h2 className={`mb-4 text-xl font-bold ${heading}`}>About this library</h2>
        <article className={`max-w-3xl space-y-5 py-8 text-sm leading-7 ${body}`}>
          {paragraphs.map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 20)}`}>{paragraph}</p>)}
        </article>
        </section>
        <Link href="/library/contact" className="inline-flex min-h-12 items-center rounded-lg bg-cyan-700 px-5 text-sm font-semibold text-white">
          Contact the library
        </Link>
      </main>
    </div>
  );
}