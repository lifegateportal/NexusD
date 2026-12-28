import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EbookManifestSchema } from "@/lib/schemas/ebook";
import LibraryEngagementBeacon from "../../LibraryEngagementBeacon";
import { ReaderClient } from "./ReaderClient";

export const revalidate = 60;

async function fetchManifest(slug: string) {
  const pub = process.env.R2_PUBLIC_URL;
  if (!pub) return null;
  try {
    const res = await fetch(
      `${pub.replace(/\/$/, "")}/published/${slug}/manifest.json`,
      { next: { revalidate: 60 } },
    );
    if (!res.ok) return null;
    const parsed = EbookManifestSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const manifest = await fetchManifest(slug);
  return {
    title: manifest ? `Read: ${manifest.bookTitle}` : "Library reader",
    description: manifest
      ? `Read ${manifest.bookTitle} in the Pastor Josh Digital Library.`
      : "Read a book in the Pastor Josh Digital Library.",
  };
}

export default async function ReadPage({
  params,
  searchParams,
}: {
  params:       Promise<{ slug: string }>;
  searchParams: Promise<{ chapter?: string; find?: string }>;
}) {
  const { slug } = await params;
  const search = await searchParams;
  const initial = search.chapter && /^\d+$/.test(search.chapter)
    ? Number(search.chapter)
    : undefined;
  const find = search.find?.trim().slice(0, 300) || undefined;

  const manifest = await fetchManifest(slug);
  if (!manifest) notFound();

  return (
    <>
      <LibraryEngagementBeacon event={{
        eventType: "reader_start",
        contentType: "book",
        contentId: slug,
        contentTitle: manifest.bookTitle,
      }} />
      <ReaderClient manifest={manifest} slug={slug} initialChapter={initial} initialFind={find} />
    </>
  );
}
