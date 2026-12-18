import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createLibraryComment,
  createLibraryLike,
  createLibraryContactMessage,
  deleteOwnLibraryComment,
  editOwnLibraryComment,
  readLibraryFeedback,
} from "@/lib/library-community-store";
import {
  CommunityResourceSchema,
  PublicCommentDeleteSchema,
  PublicCommentEditSchema,
  PublicCommentInputSchema,
  PublicContactInputSchema,
  PublicLikeInputSchema,
} from "@/lib/schemas/library-community";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 20_000;

function tooLarge(request: NextRequest): boolean {
  const length = Number(request.headers.get("content-length"));
  return Number.isFinite(length) && length > MAX_BODY_BYTES;
}

async function readBody(request: NextRequest): Promise<unknown> {
  if (tooLarge(request)) throw new Error("The request is too large.");
  return request.json() as Promise<unknown>;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const resource = CommunityResourceSchema.safeParse({ type: query.get("type"), id: query.get("id") });
  const visitorId = query.get("visitorId");
  if (!resource.success || (visitorId !== null && !z.string().uuid().safeParse(visitorId).success)) {
    return NextResponse.json({ error: "Invalid feedback request." }, { status: 400 });
  }
  try {
    return NextResponse.json(await readLibraryFeedback(resource.data, visitorId ?? undefined), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load feedback." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await readBody(request);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request." }, { status: 400 });
  }

  const action = z.object({ action: z.enum(["like", "comment", "contact"]) }).passthrough().safeParse(body);
  if (!action.success) return NextResponse.json({ error: "Choose a valid community action." }, { status: 400 });
  const { action: actionType, ...payload } = action.data;

  try {
    if (actionType === "like") {
      const input = PublicLikeInputSchema.safeParse(payload);
      if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid like." }, { status: 400 });
      return NextResponse.json(await createLibraryLike(input.data));
    }
    if (actionType === "comment") {
      const input = PublicCommentInputSchema.safeParse(payload);
      if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid comment." }, { status: 400 });
      if (input.data.website) return NextResponse.json({ ok: true });
      return NextResponse.json(await createLibraryComment(input.data), { status: 201 });
    }
    const input = PublicContactInputSchema.safeParse(payload);
    if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid contact message." }, { status: 400 });
    if (input.data.website) return NextResponse.json({ ok: true });
    const { website: _website, ...message } = input.data;
    await createLibraryContactMessage(message);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save your request." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  let body: unknown;
  try {
    body = await readBody(request);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request." }, { status: 400 });
  }
  const input = PublicCommentDeleteSchema.safeParse(body);
  if (!input.success) return NextResponse.json({ error: "Invalid comment deletion request." }, { status: 400 });
  try {
    const deleted = await deleteOwnLibraryComment(input.data.id, input.data.resource, input.data.ownerToken);
    return deleted
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "Only the person who posted this comment can delete it." }, { status: 403 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not delete the comment." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  let body: unknown;
  try {
    body = await readBody(request);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request." }, { status: 400 });
  }
  const input = PublicCommentEditSchema.safeParse(body);
  if (!input.success) {
    return NextResponse.json({ error: input.error.issues[0]?.message ?? "Invalid comment edit request." }, { status: 400 });
  }
  try {
    const comment = await editOwnLibraryComment(input.data);
    return comment
      ? NextResponse.json({ comment })
      : NextResponse.json({ error: "Only the person who posted this comment can edit it." }, { status: 403 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not edit the comment." }, { status: 500 });
  }
}