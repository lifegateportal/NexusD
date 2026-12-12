import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { generateEpubBuffer } from "@/lib/ebook-generator.tsx";
import { resolveR2ObjectUrl } from "@/lib/r2-storage";
import { EbookManifestSchema } from "@/lib/schemas/ebook";
import { PublishedCatalogSchema } from "@/lib/schemas/published-book";

export const runtime = "nodejs";
export const maxDuration = 120;

const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,159}$/);

function hasPrivateStorageConfig(): boolean {
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME);
}

async function readPublishedObject(baseUrl: string, key: string): Promise<unknown | null> {
  const url = hasPrivateStorageConfig() ? await resolveR2ObjectUrl(key) : `${baseUrl}/${key}`;
  const response = await fetch(url, { cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not load published PJDL object (HTTP ${response.status}).`);
  return response.json() as Promise<unknown>;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const parsedSlug = SlugSchema.safeParse((await params).slug);
  if (!parsedSlug.success) {
    return NextResponse.json({ error: "Invalid book ID." }, { status: 400 });
  }
  if (!env.R2_PUBLIC_URL && !hasPrivateStorageConfig()) {
    return NextResponse.json({ error: "The public book library is not configured." }, { status: 503 });
  }

  try {
    const baseUrl = env.R2_PUBLIC_URL?.replace(/\/$/, "") ?? "";
    const catalogValue = await readPublishedObject(baseUrl, "published/index.json");
    if (catalogValue === null) {
      return NextResponse.json({ error: "Published book not found." }, { status: 404 });
    }
    const catalog = PublishedCatalogSchema.safeParse(catalogValue);
    if (!catalog.success) {
      return NextResponse.json({ error: "The published book catalog is invalid." }, { status: 502 });
    }
    const book = catalog.data.books.find((item) => item.slug === parsedSlug.data);
    if (!book) return NextResponse.json({ error: "Published book not found." }, { status: 404 });

    const manifestValue = await readPublishedObject(baseUrl, `published/${encodeURIComponent(book.slug)}/manifest.json`);
    if (manifestValue === null) {
      return NextResponse.json({ error: "Could not load the published book." }, {
        status: 404,
      });
    }
    const manifest = EbookManifestSchema.safeParse(manifestValue);
    if (!manifest.success) {
      return NextResponse.json({ error: "The published book has an invalid format." }, { status: 502 });
    }

    const epub = await generateEpubBuffer(manifest.data, manifest.data.selectedTemplate);
    const fileName = `${parsedSlug.data}.epub`;
    return new NextResponse(epub, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(epub.byteLength),
        "Content-Type": "application/epub+zip",
      },
    });
  } catch (error) {
    console.error("Could not export public PJDL EPUB:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not prepare this book download." },
      { status: 502 },
    );
  }
}
