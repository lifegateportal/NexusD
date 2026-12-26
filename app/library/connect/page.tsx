import LibraryNav from "../LibraryNav";
import ContactForm from "../ContactForm";
import { readLibraryBranding } from "@/lib/library-branding-store";
import { readPublicLibraryCommunitySettings } from "@/lib/library-community-store";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "About Pastor Joshua Asiedu & Contact | Pastor Josh Digital Library",
  description: "Learn about Pastor Joshua Asiedu and contact the library team.",
};

function SocialMediaIcon({ label }: { label: string }) {
  const platform = label.toLocaleLowerCase();

  if (platform.includes("instagram")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden className="h-5 w-5 text-pink-500">
        <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="2" />
        <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
        <circle cx="17.5" cy="6.5" r="1.25" fill="currentColor" />
      </svg>
    );
  }

  if (platform.includes("facebook")) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden className="h-5 w-5">
        <circle cx="12" cy="12" r="12" fill="#1877F2" />
        <path fill="white" d="M13.6 21v-8h2.7l.4-3.1h-3.1v-2c0-.9.3-1.5 1.6-1.5h1.7V3.6c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.1H7.5V13h2.7v8h3.4z" />
      </svg>
    );
  }

  if (platform.includes("youtube")) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden className="h-5 w-5">
        <rect x="2" y="5" width="20" height="14" rx="4" fill="#FF0033" />
        <path d="m10 9 5 3-5 3V9z" fill="white" />
      </svg>
    );
  }

  if (platform.includes("tiktok")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden className="h-5 w-5">
        <path d="M14 3v11.2a3.3 3.3 0 1 1-3-3.3" stroke="#25F4EE" strokeWidth="3" />
        <path d="M16 3c.3 2.5 1.7 4 4 4.4" stroke="#FE2C55" strokeWidth="3" />
        <path d="M14 3v11.2a3.3 3.3 0 1 1-3-3.3M16 3c.3 2.5 1.7 4 4 4.4" stroke="white" strokeWidth="1.8" />
      </svg>
    );
  }

  if (platform.includes("linkedin")) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden className="h-5 w-5">
        <rect x="1" y="1" width="22" height="22" rx="4" fill="#0A66C2" />
        <path fill="white" d="M6 9h3v9H6zm1.5-4a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4M11 9h2.9v1.2h.1a3.2 3.2 0 0 1 2.8-1.5c3 0 3.6 2 3.6 4.5V18h-3v-4.3c0-1 0-2.3-1.5-2.3s-1.8 1.1-1.8 2.2V18H11z" />
      </svg>
    );
  }

  if (platform.includes("whatsapp")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden className="h-5 w-5 text-green-500">
        <path d="M20.2 11.8a8.2 8.2 0 0 1-12.1 7.1L4 20l1.1-4a8.2 8.2 0 1 1 15.1-4.2Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M9 8.2c.3-.5.6-.5.9-.5h.4c.2 0 .4.1.5.4l.8 1.9c.1.2 0 .4-.1.6l-.6.7c-.2.2-.2.4-.1.6.4.8 1.1 1.5 1.9 1.9.2.1.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.8.9c.3.1.4.3.4.5-.1.7-.4 1.3-.9 1.6-.5.4-1.2.5-2 .3-1.1-.3-2.5-1-3.8-2.3-1.2-1.2-2-2.7-2.2-3.7-.2-.8 0-1.4.4-1.8z" fill="currentColor" />
      </svg>
    );
  }

  if (platform === "x" || platform.includes("twitter")) {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="h-5 w-5">
        <path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-5-6.6L6.1 22H3l7.3-8.4L2.8 2h6.5l4.5 6zm-1.1 18h1.7L8.3 3.9H6.5z" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden className="h-5 w-5 text-cyan-500">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
    </svg>
  );
}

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

          {settings.socialLinks.length > 0 && (
            <section className={`mt-10 border-t pt-8 ${divider}`} aria-labelledby="social-links-heading">
              <h3 id="social-links-heading" className={`text-xl font-bold ${heading}`}>{settings.socialTitle}</h3>
              {settings.socialMessage && <p className={`mt-2 text-sm leading-relaxed ${body}`}>{settings.socialMessage}</p>}
              <ul className="mt-5 flex flex-wrap gap-3">
                {settings.socialLinks.map((link, index) => (
                  <li key={`${link.label}-${index}`}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors ${light ? "border-slate-300 bg-white text-slate-800 hover:bg-slate-100" : "border-slate-700 bg-slate-900/60 text-slate-200 hover:bg-slate-800"}`}
                    >
                      <SocialMediaIcon label={link.label} />
                      {link.label}
                      <span aria-hidden>↗</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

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
