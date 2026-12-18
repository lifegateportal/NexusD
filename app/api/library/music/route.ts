import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { isMusicVideo, LibraryVideoCatalogSchema } from "@/lib/schemas/library-video";

export const runtime = "nodejs";

export async function GET() {
  const emptyCatalog = { updatedAt: new Date().toISOString(), videos: [], playlistOrder: [], playlistOrders: {} };
  if (!env.R2_PUBLIC_URL) return NextResponse.json(emptyCatalog);

  try {
    const response = await fetch(
      `${env.R2_PUBLIC_URL.replace(/\/$/, "")}/published/videos/index.json`,
      { cache: "no-store" },
    );
    if (response.status === 404) return NextResponse.json(emptyCatalog);
    if (!response.ok) return NextResponse.json({ error: "Could not load the music library." }, { status: 502 });
    const parsed = LibraryVideoCatalogSchema.safeParse(await response.json());
    if (!parsed.success) return NextResponse.json({ error: "The published music catalog is invalid." }, { status: 502 });
    return NextResponse.json({
      ...parsed.data,
      videos: parsed.data.videos.filter(isMusicVideo),
      playlistOrder: [],
      playlistOrders: {},
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load the music library." },
      { status: 502 },
    );
  }
}