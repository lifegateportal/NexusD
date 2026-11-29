import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { env } from "@/lib/env";
import { makeR2Client } from "@/lib/r2-storage";
import {
  PastoralProcessingSettingsSchema,
  type PastoralProcessingSettings,
} from "@/lib/schemas/pastoral-qa";

const PROCESSING_SETTINGS_KEY = "director/pastoral-qa/processing-settings.json";

function assertStorageConfigured(): void {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error("Configure Cloudflare R2 credentials and bucket to manage pastoral processing settings.");
  }
}

export async function readPastoralProcessingSettings(): Promise<PastoralProcessingSettings> {
  assertStorageConfigured();
  try {
    const result = await makeR2Client().send(new GetObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: PROCESSING_SETTINGS_KEY,
    }));
    const raw = await result.Body?.transformToString();
    if (!raw) throw new Error("The saved pastoral processing settings are empty.");
    return PastoralProcessingSettingsSchema.parse(JSON.parse(raw) as unknown);
  } catch (error) {
    if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) {
      return PastoralProcessingSettingsSchema.parse({});
    }
    throw error;
  }
}

export async function savePastoralProcessingSettings(
  input: unknown,
): Promise<PastoralProcessingSettings> {
  assertStorageConfigured();
  const settings = PastoralProcessingSettingsSchema.parse(input);
  await makeR2Client().send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: PROCESSING_SETTINGS_KEY,
    Body: JSON.stringify(settings),
    ContentType: "application/json",
    CacheControl: "private, no-store",
  }));
  return settings;
}
