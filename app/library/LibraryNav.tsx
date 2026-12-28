import Link from "next/link";
import type { LibraryBranding } from "@/lib/schemas/library-branding";
import { readLibraryBranding } from "@/lib/library-branding-store";

const links = [
  { href: "/library", label: "Home", icon: "⌂" },
  { href: "/library/books", label: "Books", icon: "book" },
  { href: "/library/watch", label: "Watch", icon: "video" },
  { href: "/library/ask", label: "Ask", icon: "✳" },
  { href: "/library/connect", label: "Connect", icon: "@" },
  { href: "/library/faqs", label: "Q&A", icon: "message" },
];

function NavIcon({ icon }: { icon: string }) {
  if (icon === "book") {
    return (
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 7v14" />
        <path d="M3 18V6a2 2 0 0 1 2-2h4a3 3 0 0 1 3 3 3 3 0 0 1 3-3h4a2 2 0 0 1 2 2v12" />
        <path d="M3 18a3 3 0 0 1 3-3h3a3 3 0 0 1 3 3" />
        <path d="M21 18a3 3 0 0 0-3-3h-3a3 3 0 0 0-3 3" />
      </svg>
    );
  }
  if (icon === "video") {
    return (
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="6" width="13" height="12" rx="2" />
        <path d="m16 10 5-3v10l-5-3" />
      </svg>
    );
  }
  if (icon === "message") {
    return (
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
        <path d="M8 12h.01M12 12h.01M16 12h.01" />
      </svg>
    );
  }
  return icon;
}

const ACCENT_ICON: Record<LibraryBranding["accentColor"], string> = {
  amber: "text-amber-500",
  cyan: "text-cyan-500",
  emerald: "text-emerald-500",
  rose: "text-rose-500",
  violet: "text-violet-500",
};

export default async function LibraryNav({
  branding: providedBranding,
}: {
  branding?: Pick<LibraryBranding, "title" | "shortName" | "colorMode" | "accentColor" | "askLibraryEnabled" | "trailersEnabled" | "logoImageUrl">;
}) {
  const branding = providedBranding ?? await readLibraryBranding();
  const light = branding?.colorMode === "light";
  const title = branding?.title ?? "Pastor Josh Digital Library";
  const shortName = branding?.shortName ?? "PJDL";
  const accent = branding ? ACCENT_ICON[branding.accentColor] : "text-amber-400";
  const asideTheme = light ? "border-slate-200 bg-white" : "border-slate-800/70 bg-slate-950";
  const navText = light ? "text-slate-600 hover:bg-slate-100 hover:text-slate-950" : "text-slate-400 hover:bg-slate-900 hover:text-white";
  const mobileTheme = light ? "border-slate-200 bg-white" : "border-slate-800/80 bg-slate-950";
  const visibleLinks = links.filter((link) => (
    link.href !== "/library/ask" || branding.askLibraryEnabled
  ));

  return (
    <>
      <aside className={`fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r px-5 py-8 lg:flex ${asideTheme}`}>
        <Link href="/library" className={`mb-10 flex ${branding.logoImageUrl ? "items-center gap-3" : "flex-col"}`}>
          {branding.logoImageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={branding.logoImageUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-contain" />
          )}
          <span className="min-w-0">
            {!branding.logoImageUrl && (
              <span className={`text-[10px] font-bold uppercase tracking-[0.3em] ${accent}`}>{shortName}</span>
            )}
            <span className={`block font-bold leading-tight ${branding.logoImageUrl ? "text-base" : "mt-1 text-xl"} ${light ? "text-slate-950" : "text-white"}`}>
              {title}
            </span>
          </span>
        </Link>
        <nav aria-label="Pastor Josh Digital Library navigation" className="space-y-2">
          {visibleLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${navText}`}
            >
              <span aria-hidden className={`w-6 text-center text-lg ${accent}`}><NavIcon icon={link.icon} /></span>
              {link.label}
            </Link>
          ))}
        </nav>
        <p className={`mt-auto text-xs leading-relaxed ${light ? "text-slate-500" : "text-slate-600"}`}>
          Read, watch, and listen to Pastor Joshua Asiedu's teaching.
        </p>
      </aside>

      <nav
        aria-label="Pastor Josh Digital Library navigation"
        className={`fixed inset-x-0 bottom-[-1px] z-30 flex min-h-16 items-stretch justify-between border-t px-0 pb-[max(calc(env(safe-area-inset-bottom)_-_8px),_4px)] lg:hidden ${mobileTheme}`}
      >
        {visibleLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-[9px] font-semibold ${light ? "text-slate-600" : "text-slate-400"}`}
          >
            {link.href === "/library" && branding.logoImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={branding.logoImageUrl} alt="" className="h-6 max-w-10 object-contain" />
            ) : (
              <span aria-hidden className={`text-lg leading-5 ${accent}`}><NavIcon icon={link.icon} /></span>
            )}
            <span className="whitespace-nowrap">{link.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
