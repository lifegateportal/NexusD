import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ShortsPlayer from "@/app/components/ShortsPlayer";
import { readPublicShort } from "@/lib/shorts-store";
import { getShortThumbnailUrl } from "@/lib/short-video-utils";
import { ShortSlugSchema } from "@/lib/schemas/video-short";
import LibraryEngagementBeacon from "../../../LibraryEngagementBeacon";

export const runtime = "nodejs";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  if (!ShortSlugSchema.safeParse(slug).success) {
    return { title: "Video Short Player | Pastor Josh Digital Library", robots: { index: false, follow: false } };
  }
  const project = await readPublicShort(slug);
  if (!project) {
    return { title: "Video Short Player | Pastor Josh Digital Library", robots: { index: false, follow: false } };
  }
  const title = `${project.title} | Pastor Josh Digital Library`;
  const description = project.description || "A transcript-captioned video short from Pastor Josh Digital Library.";
  const thumbnailUrl = getShortThumbnailUrl(project);
  return {
    title,
    description,
    robots: { index: false, follow: false },
    ...(thumbnailUrl ? {
      openGraph: {
        title,
        description,
        type: "website" as const,
        images: [{ url: thumbnailUrl, alt: project.title }],
      },
      twitter: {
        card: "summary_large_image" as const,
        title,
        description,
        images: [thumbnailUrl],
      },
    } : {}),
  };
}

export default async function ShortEmbedPage({ params }: Props) {
  const { slug } = await params;
  if (!ShortSlugSchema.safeParse(slug).success) notFound();
  const project = await readPublicShort(slug);
  if (!project) notFound();

  return (
    <main className="flex min-h-dvh w-full items-center justify-center overflow-x-hidden bg-black px-2 py-2">
      <LibraryEngagementBeacon event={{
        eventType: "short_open",
        contentType: "short",
        contentId: project.slug,
        contentTitle: project.title,
      }} />
      <ShortsPlayer project={project} embedMode showErrors={false} />
    </main>
  );
}
