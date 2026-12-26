import Link from "next/link";
import LibraryNav from "../LibraryNav";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const metadata = {
  title: "Terms of Use | Pastor Josh Digital Library",
  description: "Terms for using the Pastor Josh Digital Library.",
};

export default async function LibraryTermsPage() {
  const branding = await readLibraryBranding();
  const light = branding.colorMode === "light";
  const heading = light ? "text-slate-950" : "text-white";
  const body = light ? "text-slate-700" : "text-slate-300";

  return (
    <div
      data-pjdl-mode={branding.colorMode}
      style={{ colorScheme: branding.colorMode }}
      className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}
    >
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-4xl space-y-7 px-5 pb-24 pt-8 lg:px-10 lg:pb-12">
        <header>
          <p className={`text-xs font-bold uppercase tracking-[0.2em] ${light ? "text-cyan-700" : "text-cyan-300"}`}>
            {branding.shortName}
          </p>
          <h1 className={`mt-2 text-3xl font-bold tracking-tight ${heading}`}>Terms of Use</h1>
          <p className={`mt-3 text-sm leading-relaxed ${body}`}>
            By using this library, you agree to use its resources and community features responsibly.
          </p>
        </header>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Library content</h2>
          <p className={`text-sm leading-7 ${body}`}>
            Books, sermons, and other materials are provided for personal learning and reference. Content remains subject to its copyright and other rights; do not republish, distribute, or use it commercially without permission from the relevant rights holder.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Community features</h2>
          <p className={`text-sm leading-7 ${body}`}>
            Only submit comments or contact messages that you have the right to share. Do not use the library to post unlawful, abusive, or misleading material or to interfere with the service.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Ask responses and external services</h2>
          <p className={`text-sm leading-7 ${body}`}>
            Ask responses may be incomplete or incorrect; check them against the original books and videos. Video playback and other third-party services are subject to their providers’ terms and policies.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Changes and contact</h2>
          <p className={`text-sm leading-7 ${body}`}>
            Library features and these terms may change. For questions, <Link href="/library/connect" className="font-semibold underline underline-offset-4" style={{ color: "var(--pjdl-accent-text)" }}>contact the library team</Link>.
          </p>
        </section>
      </main>
    </div>
  );
}
