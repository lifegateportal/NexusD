import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { answerPastoralLibraryQuestion } from "@/lib/pastoral-qa";
import {
  deletePastoralResearchRecord,
  listPastoralResearchSummaries,
  readPastoralProcessingSettings,
  readPastoralResearchRecord,
  savePastoralResearchRecord,
} from "@/lib/pastoral-qa-store";
import {
  PastoralLibraryResearchIdSchema,
  PastoralLibraryResearchRecordSchema,
  PastoralLibraryResearchSummarySchema,
} from "@/lib/schemas/pastoral-qa";

export const runtime = "nodejs";
export const maxDuration = 300;

const ResearchRequestSchema = z.object({
  question: z.string().trim().min(4).max(300),
}).strict();

function directorAuthIsConfigured(): boolean {
  return Boolean(process.env.AUTH_PASSWORD && process.env.AUTH_COOKIE_SECRET);
}

function errorResponse(error: unknown, fallback: string): NextResponse {
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallback },
    { status: 502 },
  );
}

export async function GET(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json({ error: "Configure Director authentication before using pastoral research." }, { status: 503 });
  }
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (id) {
      const parsedId = PastoralLibraryResearchIdSchema.safeParse(id);
      if (!parsedId.success) return NextResponse.json({ error: "Invalid pastoral research ID." }, { status: 400 });
      const item = await readPastoralResearchRecord(parsedId.data);
      if (!item) return NextResponse.json({ error: "Pastoral research report not found." }, { status: 404 });
      return NextResponse.json({ item }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const items = z.array(PastoralLibraryResearchSummarySchema).max(200).parse(
      await listPastoralResearchSummaries(),
    );
    return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error, "Could not load saved pastoral research.");
  }
}

export async function POST(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json({ error: "Configure Director authentication before using pastoral research." }, { status: 503 });
  }
  let input: z.infer<typeof ResearchRequestSchema>;
  try {
    input = ResearchRequestSchema.parse(await request.json() as unknown);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid pastoral research question." },
      { status: 400 },
    );
  }

  try {
    const answer = await answerPastoralLibraryQuestion(input.question, await readPastoralProcessingSettings());
    const item = PastoralLibraryResearchRecordSchema.parse({
      id: crypto.randomUUID(),
      question: input.question,
      ...answer,
      createdAt: new Date().toISOString(),
    });
    const saved = await savePastoralResearchRecord(item);
    return NextResponse.json({ item: saved }, {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error, "Could not analyze the published sermons.");
  }
}

export async function DELETE(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json({ error: "Configure Director authentication before using pastoral research." }, { status: 503 });
  }
  const parsedId = PastoralLibraryResearchIdSchema.safeParse(
    request.nextUrl.searchParams.get("id"),
  );
  if (!parsedId.success) return NextResponse.json({ error: "Invalid pastoral research ID." }, { status: 400 });
  try {
    const result = await deletePastoralResearchRecord(parsedId.data);
    if (result === "published") {
      return NextResponse.json({
        error: "Unselect this report and publish the combined answers before deleting it.",
      }, { status: 409 });
    }
    return result === "deleted"
      ? NextResponse.json({ deleted: true })
      : NextResponse.json({ error: "Pastoral research report not found." }, { status: 404 });
  } catch (error) {
    return errorResponse(error, "Could not delete the pastoral research report.");
  }
}
