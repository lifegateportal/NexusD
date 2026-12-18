import DirectorLibraryWorkspace from "./DirectorLibraryWorkspace";
import { readLibraryBranding } from "@/lib/library-branding-store";

export const metadata = {
  title: "Library Studio | Nexus Director",
  description: "Process published sermons into source-backed pastoral answers for the Library.",
};

export default async function DirectorLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const { section } = await searchParams;
  const initialSection = section === "videos" || section === "appearance" || section === "community" ? section : "faqs";
  const initialBranding = await readLibraryBranding();
  return <DirectorLibraryWorkspace initialSection={initialSection} initialBranding={initialBranding} />;
}
