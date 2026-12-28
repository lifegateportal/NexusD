import Link from "next/link";
import LibraryNav from "../LibraryNav";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const metadata = {
  title: "Privacy | Pastor Josh Digital Library",
  description: "How the Pastor Josh Digital Library handles information.",
};

export default async function LibraryPrivacyPage() {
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
          <h1 className={`text-3xl font-bold tracking-tight ${heading}`}>Privacy</h1>
          <p className={`mt-2 text-sm leading-relaxed ${body}`}>
            The library collects and processes some personal information when you use certain features. This notice explains what those features handle.
          </p>
        </header>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Information you submit</h2>
          <p className={`text-sm leading-7 ${body}`}>
            If you contact the library, the form sends your name, email address, subject, and message to the library inbox. Community comments include the name and message you submit and are shown with the related library item. Likes and comment controls use a browser-generated visitor identifier.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Information stored in your browser</h2>
          <p className={`text-sm leading-7 ${body}`}>
            The library stores features such as saved books, reading progress, annotations, and Ask conversations in browser storage so they remain available on that device. When you use Ask, your question and recent conversation context are sent to the library service and its configured AI provider (currently DeepSeek) to generate a response. You can clear browser-stored data using your browser settings. A session identifier and browser identifier are also stored for library traffic measurement.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Traffic measurement and external media</h2>
          <p className={`text-sm leading-7 ${body}`}>
            When traffic measurement is enabled, the library records page paths and titles, referring site, broad device category, and a country code supplied by Cloudflare. It also counts books opened, sermon and music plays, short video plays, reading and video progress milestones, and whether a library search returned results. Search text is not collected, and raw IP addresses are not included in analytics events. Browser and session identifiers are pseudonymous and are used to estimate visits and engagement, not identify people. Measurement is skipped when your browser sends a Do Not Track signal. Video playback or links provided by YouTube may send information to YouTube under its own privacy policy.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className={`text-lg font-bold ${heading}`}>Questions</h2>
          <p className={`text-sm leading-7 ${body}`}>
            For questions about this notice or information submitted through the library, <Link href="/library/connect" className="font-semibold underline underline-offset-4" style={{ color: "var(--pjdl-accent-text)" }}>contact us</Link>.
          </p>
        </section>
      </main>
    </div>
  );
}
