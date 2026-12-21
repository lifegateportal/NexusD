import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { z } from "zod";
import { env } from "@/lib/env";
import { makeR2Client } from "@/lib/r2-storage";
import {
  PastoralProcessingSettingsSchema,
  PastoralLibraryResearchIndexSchema,
  PastoralLibraryResearchIdSchema,
  PastoralLibraryResearchRecordSchema,
  PastoralLibraryResearchSummarySchema,
  SermonPastoralRecordSchema,
  type SermonPastoralRecord,
  type PastoralProcessingSettings,
  type PastoralLibraryResearchRecord,
  type PastoralLibraryResearchSummary,
} from "@/lib/schemas/pastoral-qa";

const PROCESSING_SETTINGS_KEY = "director/pastoral-qa/processing-settings.json";
const PASTORAL_RECORD_PREFIX = "director/pastoral-qa/";
const PASTORAL_RESEARCH_PREFIX = `${PASTORAL_RECORD_PREFIX}research/`;
const PASTORAL_RESEARCH_INDEX_KEY = `${PASTORAL_RESEARCH_PREFIX}index.json`;
const MAX_SAVED_RESEARCH_ITEMS = 200;

function assertStorageConfigured(): void {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error("Configure Cloudflare R2 credentials and bucket to manage pastoral processing settings.");
  }
}

async function readJsonObject(key: string): Promise<unknown | null> {
  assertStorageConfigured();
  try {
    const result = await makeR2Client().send(new GetObjectCommand({
      Bucket: env.R2_BUCKET_NAME,
      Key: key,
    }));
    const raw = await result.Body?.transformToString();
    if (!raw) throw new Error(`R2 object ${key} is empty.`);
    return JSON.parse(raw) as unknown;
  } catch (error) {
    if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name)) return null;
    throw error;
  }
}

async function writeJsonObject(key: string, value: unknown): Promise<void> {
  assertStorageConfigured();
  await makeR2Client().send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
    Body: JSON.stringify(value),
    ContentType: "application/json",
    CacheControl: "private, no-store",
  }));
}

async function deleteObject(key: string): Promise<void> {
  assertStorageConfigured();
  await makeR2Client().send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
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
    const settings = PastoralProcessingSettingsSchema.parse(JSON.parse(raw) as unknown);
    return settings.answerMaxWords === 180
      ? { ...settings, answerMaxWords: 300 }
      : settings;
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

async function readPastoralResearchIndex() {
  const raw = await readJsonObject(PASTORAL_RESEARCH_INDEX_KEY);
  return PastoralLibraryResearchIndexSchema.parse(raw ?? { items: [] });
}

function pastoralResearchKey(id: string): string {
  const validId = PastoralLibraryResearchIdSchema.parse(id);
  return `${PASTORAL_RESEARCH_PREFIX}${validId}.json`;
}

export async function listPastoralResearchSummaries(): Promise<PastoralLibraryResearchSummary[]> {
  return (await readPastoralResearchIndex()).items;
}

export async function listPublishedPastoralResearchRecords(): Promise<PastoralLibraryResearchRecord[]> {
  const summaries = (await listPastoralResearchSummaries()).filter((item) => item.published);
  const records = await Promise.all(summaries.map((item) => readPastoralResearchRecord(item.id)));
  return records.map((record, index) => {
    if (!record) throw new Error(`Published pastoral research report ${summaries[index].id} is missing.`);
    return record;
  });
}

export async function setPastoralResearchPublication(input: unknown): Promise<void> {
  const ids = z.array(PastoralLibraryResearchIdSchema).max(MAX_SAVED_RESEARCH_ITEMS)
    .refine((values) => new Set(values).size === values.length, "A research report can only be selected once.")
    .parse(input);
  const index = await readPastoralResearchIndex();
  const existingIds = new Set(index.items.map((item) => item.id));
  const missingId = ids.find((id) => !existingIds.has(id));
  if (missingId) throw new Error("A selected pastoral research report is no longer saved.");
  const publishedIds = new Set(ids);
  const publishedItems = ids.map((id) => {
    const item = index.items.find((candidate) => candidate.id === id);
    if (!item) throw new Error("A selected pastoral research report is no longer saved.");
    return { ...item, published: true };
  });
  const unpublishedItems = index.items
    .filter((item) => !publishedIds.has(item.id))
    .map((item) => ({ ...item, published: false }));
  await writeJsonObject(PASTORAL_RESEARCH_INDEX_KEY, {
    items: [...publishedItems, ...unpublishedItems],
  });
}

export async function readPastoralResearchRecord(id: string): Promise<PastoralLibraryResearchRecord | null> {
  const raw = await readJsonObject(pastoralResearchKey(id));
  return raw ? PastoralLibraryResearchRecordSchema.parse(raw) : null;
}

export async function savePastoralResearchRecord(input: unknown): Promise<PastoralLibraryResearchRecord> {
  const record = PastoralLibraryResearchRecordSchema.parse(input);
  const index = await readPastoralResearchIndex();
  if (!index.items.some((item) => item.id === record.id) && index.items.length >= MAX_SAVED_RESEARCH_ITEMS) {
    throw new Error("The saved pastoral research list is full. Delete an older report before saving another.");
  }
  const summary = PastoralLibraryResearchSummarySchema.parse({
    id: record.id,
    question: record.question,
    summary: record.summary,
    sourceCount: record.sources.length,
    matchedVideoCount: record.matchedVideoCount,
    searchedSermonCount: record.searchedSermonCount,
    createdAt: record.createdAt,
    published: index.items.find((item) => item.id === record.id)?.published ?? false,
  });
  await writeJsonObject(pastoralResearchKey(record.id), record);
  await writeJsonObject(PASTORAL_RESEARCH_INDEX_KEY, {
    items: [summary, ...index.items.filter((item) => item.id !== record.id)],
  });
  return record;
}

export async function deletePastoralResearchRecord(
  id: string,
): Promise<"deleted" | "not-found" | "published"> {
  const key = pastoralResearchKey(id);
  const existing = await readJsonObject(key);
  if (!existing) return "not-found";
  const index = await readPastoralResearchIndex();
  if (index.items.some((item) => item.id === id && item.published)) return "published";
  await deleteObject(key);
  await writeJsonObject(PASTORAL_RESEARCH_INDEX_KEY, {
    items: index.items.filter((item) => item.id !== id),
  });
  return "deleted";
}
