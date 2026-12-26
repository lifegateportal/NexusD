// Library uses the root layout (minimal html/body shell) — no extra wrapper needed.
// This file exists to set library-specific metadata.
import type { Metadata } from "next";
import Link from "next/link";
import { readLibraryBranding } from "@/lib/library-branding-store";
import type { CSSProperties } from "react";
import LibraryTrafficTracker from "./LibraryTrafficTracker";

const ACCENT_RGB = {
  amber: "251 191 36",
  cyan: "34 211 238",
  emerald: "52 211 153",
  rose: "251 113 133",
  violet: "167 139 250",
} as const;

const ACCENT_TEXT = {
  dark: {
    amber: "#fbbf24",
    cyan: "#67e8f9",
    emerald: "#6ee7b7",
    rose: "#fda4af",
    violet: "#c4b5fd",
  },
  light: {
    amber: "#92400e",
    cyan: "#0e7490",
    emerald: "#047857",
    rose: "#be123c",
    violet: "#6d28d9",
  },
} as const;

export async function generateMetadata(): Promise<Metadata> {
  const branding = await readLibraryBranding();
  return {
    title: `${branding.title} (${branding.shortName})`,
    description: branding.description,
  };
}

export default async function LibraryLayout({ children }: { children: React.ReactNode }) {
  const branding = await readLibraryBranding();
  const style = {
    "--pjdl-accent-rgb": ACCENT_RGB[branding.accentColor],
    "--pjdl-accent-text": ACCENT_TEXT[branding.colorMode][branding.accentColor],
  } as CSSProperties;

  return (
    <div
      data-pjdl-library
      data-pjdl-mode={branding.colorMode}
      data-pjdl-accent={branding.accentColor}
      style={style}
      className="min-h-dvh"
    >
      <LibraryTrafficTracker />
      {children}
      <footer className={`border-t pb-[max(env(safe-area-inset-bottom),_5rem)] pt-5 lg:ml-64 lg:pb-6 ${branding.colorMode === "light" ? "border-slate-200 bg-slate-50 text-slate-600" : "border-slate-800/70 bg-slate-950 text-slate-400"}`}>
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-5 sm:flex-row sm:items-center sm:justify-between lg:px-10">
          <p className="text-xs">© {new Date().getFullYear()} {branding.title}. All rights reserved.</p>
          <nav aria-label="Legal information" className="flex flex-wrap items-center gap-x-5">
            <Link href="/library/privacy" className="flex min-h-12 items-center text-sm underline underline-offset-4" style={{ color: "var(--pjdl-accent-text)" }}>
              Privacy
            </Link>
            <Link href="/library/terms" className="flex min-h-12 items-center text-sm underline underline-offset-4" style={{ color: "var(--pjdl-accent-text)" }}>
              Terms of Use
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
