import { NextRequest, NextResponse } from "next/server";
import {
  PastoralAgentChatRequestSchema,
  PastoralAgentChatResponseSchema,
} from "@/lib/schemas/pastoral-qa";
import {
  readPastoralProcessingSettings,
  savePastoralProcessingSettings,
} from "@/lib/pastoral-qa-store";
import { interpretPastoralProcessingRequest } from "@/lib/pastoral-qa";

export const runtime = "nodejs";
export const maxDuration = 60;

function directorAuthIsConfigured(): boolean {
  return Boolean(process.env.AUTH_PASSWORD && process.env.AUTH_COOKIE_SECRET);
}

export async function POST(request: NextRequest) {
  if (!directorAuthIsConfigured()) {
    return NextResponse.json(
      { error: "Configure Director authentication before using the pastoral processing assistant." },
      { status: 503 },
    );
  }

  let input: ReturnType<typeof PastoralAgentChatRequestSchema.parse>;
  try {
    input = PastoralAgentChatRequestSchema.parse(await request.json() as unknown);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid assistant message." },
      { status: 400 },
    );
  }

  try {
    const currentSettings = await readPastoralProcessingSettings();
    const interpretation = await interpretPastoralProcessingRequest({
      message: input.message,
      history: input.history,
      settings: currentSettings,
    });
    const settingsChanged = Boolean(
      interpretation.settings
      && JSON.stringify(interpretation.settings) !== JSON.stringify(currentSettings),
    );
    const settings = settingsChanged && interpretation.settings
      ? await savePastoralProcessingSettings(interpretation.settings)
      : currentSettings;
    const response = PastoralAgentChatResponseSchema.parse({
      reply: interpretation.reply,
      settings,
      settingsChanged,
    });
    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "The pastoral processing assistant failed." },
      { status: 502 },
    );
  }
}
