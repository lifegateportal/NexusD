import { z } from "zod";
import { ShortProjectSchema, ShortSlugSchema } from "@/lib/schemas/video-short";

const ErrorSchema = z.object({ error: z.string() }).strict();

export async function fetchPublicShortProject(slug: string, signal?: AbortSignal) {
  const parsedSlug = ShortSlugSchema.safeParse(slug);
  if (!parsedSlug.success) throw new Error("Invalid video short ID.");

  const response = await fetch(
    `/api/library/shorts/${encodeURIComponent(parsedSlug.data)}`,
    signal ? { signal } : undefined,
  );
  const body: unknown = await response.json();
  if (!response.ok) {
    const parsedError = ErrorSchema.safeParse(body);
    throw new Error(
      parsedError.success
        ? parsedError.data.error
        : `Could not load published short details (HTTP ${response.status}).`,
    );
  }

  const parsedProject = ShortProjectSchema.safeParse(body);
  if (!parsedProject.success) throw new Error("The published short has an invalid format.");
  return parsedProject.data;
}

export function getShortDuration(project: Pick<z.infer<typeof ShortProjectSchema>, "startSeconds" | "endSeconds">) {
  const duration = project.endSeconds - project.startSeconds;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("The published short has an invalid duration.");
  }
  return duration;
}
