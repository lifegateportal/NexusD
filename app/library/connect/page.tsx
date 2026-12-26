import LibraryNav from "../LibraryNav";
import ContactForm from "../ContactForm";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readPublicLibraryCommunitySettings } from "@/lib/library-community-store";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "About Pastor Joshua Asiedu & Contact | Pastor Josh Digital Library",
  description: "Learn about Pastor Joshua Asiedu and contact the library team.",
};

export default async function LibraryConnectPage() {
  const [branding, settings] = await Promise.all([
    readLibraryBranding(),
    readPublicLibraryCommunitySettings(),
  ]);
  const light = branding.colorMode === "light";
  const heading = light ? "text-slate-950" : "text-white";
  const body = light ? "text-slate-600" : "text-slate-400";
  const divider = light ? "border-slate-200" : "border-slate-800";

  return (
    <div
      data-pjdl-mode={branding.colorMode}
      style={{ colorScheme: branding.colorMode }}
      className={`min-h-dvh pb-20 lg:pl-64 lg:pb-0 ${light ? "bg-slate-50 text-slate-900" : "bg-slate-950 text-slate-100"}`}
    >
      <LibraryNav branding={branding} />
      <main className="mx-auto min-h-dvh max-w-5xl px-5 pb-24 pt-8 lg:px-10 lg:pb-12">
        <section aria-labelledby="about-pastor-heading" className={`border-b pb-8 ${divider}`}>
          <p className={`text-xs font-bold uppercase tracking-[0.2em] ${light ? "text-cyan-700" : "text-cyan-300"}`}>
            {branding.shortName}
          </p>
          <h1 id="about-pastor-heading" className={`mt-2 text-3xl font-bold tracking-tight ${heading}`}>
            About {settings.aboutPastorName}
          </h1>
          <p className={`mt-4 max-w-3xl text-base leading-relaxed ${body}`}>
            {settings.aboutPastorBio}
          </p>
        </section>

        <section aria-labelledby="contact-heading" className="py-8">
          <h2 id="contact-heading" className={`text-2xl font-bold tracking-tight ${heading}`}>Contact Us</h2>
          {settings.contactMessage && (
            <p className={`mt-3 max-w-2xl text-sm leading-relaxed ${body}`}>{settings.contactMessage}</p>
          )}

          <div className="mt-7">
            <h3 className={`text-xl font-bold ${heading}`}>Send a message</h3>
            <p className={`mb-5 mt-2 text-sm leading-relaxed ${body}`}>Your message goes to the library inbox.</p>
            <ContactForm light={light} />
            {settings.contactEmail && (
              <p className={`mt-5 text-sm ${body}`}>
                Email: <a className="font-semibold text-cyan-700 underline underline-offset-2" href={`mailto:${settings.contactEmail}`}>{settings.contactEmail}</a>
              </p>
            )}
          </div>

          <section className={`mt-10 border-t pt-8 ${divider}`} aria-labelledby="support-heading">
            <h3 id="support-heading" className={`text-xl font-bold ${heading}`}>{settings.supportTitle}</h3>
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
        </section>
      </main>
    </div>
  );
}
