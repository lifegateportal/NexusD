import { z } from "zod";

const SubmitResponseSchema = z.object({
  runpodJobId: z.string().min(1).optional(),
  error: z.string().optional(),
}).passthrough();

const StatusResponseSchema = z.object({
  status: z.string().min(1),
  audioUrl: z.string().min(1).optional(),
  audioBase64: z.string().min(1).optional(),
  error: z.string().optional(),
}).passthrough();

export interface ReaderAudioSource {
  src: string;
  revoke: boolean;
}

function responseMessage(body: unknown, fallback: string): string {
  const parsed = z.object({ error: z.string().optional() }).passthrough().safeParse(body);
  return parsed.success && parsed.data.error ? parsed.data.error : fallback;
}

function createWavUrl(audioBase64: string): string {
  const binary = window.atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

export async function synthesizeReaderChunk(input: {
  text: string;
  voiceId: string;
  slug: string;
  chapterId: string;
  speed: number;
  signal: AbortSignal;
}): Promise<ReaderAudioSource> {
  const submitResponse = await fetch("/api/voice/narrate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: input.text,
      voiceId: input.voiceId,
      slug: input.slug,
      chapterId: input.chapterId,
      speed: input.speed,
      persistToR2: false,
    }),
    signal: input.signal,
  });
  const submitBody: unknown = await submitResponse.json().catch(() => null);
  const submit = SubmitResponseSchema.safeParse(submitBody);
  if (!submitResponse.ok || !submit.success || !submit.data.runpodJobId) {
    throw new Error(responseMessage(submitBody, "Could not start cloned-voice playback."));
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (input.signal.aborted) throw new DOMException("Playback cancelled.", "AbortError");
    await new Promise<void>((resolve) => setTimeout(resolve, 1500));
    if (input.signal.aborted) throw new DOMException("Playback cancelled.", "AbortError");

    const statusResponse = await fetch("/api/voice/narrate/finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runpodJobId: submit.data.runpodJobId,
        slug: input.slug,
        chapterId: input.chapterId,
        persistToR2: false,
      }),
      signal: input.signal,
    });
    const statusBody: unknown = await statusResponse.json().catch(() => null);
    const status = StatusResponseSchema.safeParse(statusBody);
    if (!statusResponse.ok || !status.success) {
      throw new Error(responseMessage(statusBody, "Could not check cloned-voice playback."));
    }

    if (status.data.status === "FAILED") {
      throw new Error(status.data.error ?? "Cloned-voice synthesis failed.");
    }
    if (status.data.status !== "COMPLETED") continue;
    if (status.data.audioBase64) return { src: createWavUrl(status.data.audioBase64), revoke: true };
    if (status.data.audioUrl) return { src: status.data.audioUrl, revoke: false };
    throw new Error("Voice worker finished without returning playable audio.");
  }

  throw new Error("Cloned-voice synthesis timed out. Try again when the voice worker is warm.");
}
