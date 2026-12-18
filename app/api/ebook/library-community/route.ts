import { NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env";
import { readLibraryWelcomeContent } from "@/lib/library-welcome-content";
import {
  deleteLibraryCommunityRecord,
  markLibraryContactMessage,
  readLibraryCommunityAdminOverview,
  saveLibraryCommunitySettings,
} from "@/lib/library-community-store";
import {
  LibraryCommunityAdminActionSchema,
  LibraryCommunitySettingsSchema,
} from "@/lib/schemas/library-community";

export const runtime = "nodejs";

function authConfigured(): boolean {
  return Boolean(env.AUTH_PASSWORD && env.AUTH_COOKIE_SECRET);
}

function authRequiredResponse() {
  return NextResponse.json({ error: "Configure Director authentication before managing library community content." }, { status: 503 });
}

export async function GET() {
  if (!authConfigured()) return authRequiredResponse();
  try {
    const [overview, content] = await Promise.all([
      readLibraryCommunityAdminOverview(),
      readLibraryWelcomeContent(),
    ]);
    const resourceTitles = Object.fromEntries([
      ...content.sermons.map((video) => [`video/${video.videoId}`, video.title]),
      ...content.shorts.map((short) => [`short/${short.slug}`, short.title]),
      ...content.books.map((book) => [`book/${book.slug}`, book.title]),
    ]);
    return NextResponse.json({ ...overview, resourceTitles }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load the community inbox." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  if (!authConfigured()) return authRequiredResponse();
  let body: unknown;
  try {
    body = await request.json() as unknown;
  } catch {
    return NextResponse.json({ error: "Invalid community settings." }, { status: 400 });
  }
  const input = LibraryCommunitySettingsSchema.safeParse(body);
  if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid community settings." }, { status: 400 });
  try {
    return NextResponse.json(await saveLibraryCommunitySettings(input.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save community settings." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!authConfigured()) return authRequiredResponse();
  let body: unknown;
  try {
    body = await request.json() as unknown;
  } catch {
    return NextResponse.json({ error: "Invalid community action." }, { status: 400 });
  }
  const input = LibraryCommunityAdminActionSchema.safeParse(body);
  if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid community action." }, { status: 400 });
  try {
    if (input.data.action === "delete-comment") {
      await deleteLibraryCommunityRecord("comment", input.data.id, input.data.resource);
      return NextResponse.json({ ok: true });
    }
    if (input.data.action === "delete-message") {
      await deleteLibraryCommunityRecord("message", input.data.id);
      return NextResponse.json({ ok: true });
    }
    const message = await markLibraryContactMessage(input.data.id, input.data.isRead);
    return NextResponse.json({ message });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update community content." }, { status: 500 });
  }
}
