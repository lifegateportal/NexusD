import LibraryNav from "../LibraryNav";
import ContactForm from "../ContactForm";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readPublicLibraryCommunitySettings } from "@/lib/library-community-store";

export const metadata = {
  title: "Contact & Support | Pastor Josh Digital Library",
  description: "Contact the PJDL team or view ways to support the library.",
};

export default async function LibraryContactPage() {
  const [branding, settings] = await Promise.all([
    readLibraryBranding(),
    readPublicLibraryCommunitySettings(),
  ]);
  const light = branding.colorMode === "light";
  const heading = light ? "text-slate-950" : "text-white";
  const body = light ? "text-slate-600" : "text-slate-300";
  const divider = light ? "border-slate-200" : "border-slate-800";

  return (
    <div data-pjdl-mode={branding.colorMode} style={{ colorScheme: branding.colorMode }} className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}>
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-5xl px-5 pb-24 pt-8 lg:px-10 lg:pb-12">
        <header className={`border-b pb-7 ${divider}`}>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-600">{branding.shortName}</p>
          <h1 className={`mt-2 text-3xl font-bold tracking-tight ${heading}`}>{settings.contactTitle}</h1>
          {settings.contactMessage && <p className={`mt-3 max-w-2xl text-sm leading-relaxed ${body}`}>{settings.contactMessage}</p>}
        </header>

        <div className="grid gap-10 py-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(260px,0.7fr)] lg:gap-14">
          <section>
            <h2 className={`text-xl font-bold ${heading}`}>Send a message</h2>
            <p className={`mb-5 mt-2 text-sm leading-relaxed ${body}`}>Your message goes to the library inbox.</p>
            <ContactForm light={light} />
            {settings.contactEmail && (
              <p className={`mt-5 text-sm ${body}`}>
                Email: <a className="font-semibold text-cyan-700 underline underline-offset-2" href={`mailto:${settings.contactEmail}`}>{settings.contactEmail}</a>
              </p>
            )}
          </section>

          <section className={`border-t pt-8 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0 ${divider}`}>
            <h2 className={`text-xl font-bold ${heading}`}>{settings.supportTitle}</h2>
            {settings.supportMessage && <p className={`mt-2 text-sm leading-relaxed ${body}`}>{settings.supportMessage}</p>}
            {settings.supportQrUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={settings.supportQrUrl} alt="Support account QR code" className="mt-5 aspect-square w-48 max-w-full border border-slate-300 bg-white object-contain p-2" />
            )}
            {settings.accountInformation && (
              <pre className={`mt-5 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed ${body}`}>{settings.accountInformation}</pre>
            )}
            {!settings.supportQrUrl && !settings.accountInformation && (
              <p className={`mt-5 text-sm ${body}`}>Support information will be posted here.</p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}