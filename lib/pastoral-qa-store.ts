import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { env } from "@/lib/env";
import { makeR2Client } from "@/lib/r2-storage";
import {
  PastoralProcessingSettingsSchema,
  SermonPastoralRecordSchema,
  type SermonPastoralRecord,
  type PastoralProcessingSettings,
} from "@/lib/schemas/pastoral-qa";

const PROCESSING_SETTINGS_KEY = "director/pastoral-qa/processing-settings.json";
const PASTORAL_RECORD_PREFIX = "director/pastoral-qa/";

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

export async function readPastoralQuestionRecord(videoId: string): Promise<SermonPastoralRecord | null> {
  assertStorageConfigured();
  try {
    const result = await makeR2Client().send(new GetObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: `${PASTORAL_RECORD_PREFIX}${videoId}.json`,
    }));
    const raw = await result.Body?.transformToString();
    if (!raw) throw new Error(`Pastoral answer record ${videoId} is empty.`);
    return SermonPastoralRecordSchema.parse(JSON.parse(raw) as unknown);
  } catch (error) {
    if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) return null;
    throw error;
  }
}

export async function listPastoralQuestionRecords(): Promise<SermonPastoralRecord[]> {
  assertStorageConfigured();
  const client = makeR2Client();
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: env.R2_BUCKET_NAME,
      Prefix: PASTORAL_RECORD_PREFIX,
      ContinuationToken: continuationToken,
    }));
    for (const object of result.Contents ?? []) {
      if (object.Key && /^director\/pastoral-qa\/[A-Za-z0-9_-]{11}\.json$/.test(object.Key)) {
        keys.push(object.Key);
      }
    }
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);

  const records: SermonPastoralRecord[] = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, keys.length) }, async () => {
    while (index < keys.length) {
      const current = index++;
      const result = await client.send(new GetObjectCommand({
        Bucket: env.R2_BUCKET_NAME,
        Key: keys[current],
      }));
      const raw = await result.Body?.transformToString();
      if (!raw) throw new Error(`Pastoral answer record ${keys[current]} is empty.`);
      records[current] = SermonPastoralRecordSchema.parse(JSON.parse(raw) as unknown);
    }
  }));
  return records;
}
