import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { makeR2Client } from "@/lib/r2-storage";
import {
  CommunityResourceSchema,
  LibraryCommunityCommentSchema,
  LibraryCommunitySettingsSchema,
  LibraryContactMessageSchema,
  type CommunityResource,
  type LibraryCommunitySettings,
  type LibraryContactMessage,
  type PublicLibraryCommunityComment,
} from "@/lib/schemas/library-community";

const SETTINGS_KEY = "director/library-community/settings.json";
const PUBLIC_SETTINGS_KEY = "published/pjdl/community.json";
const COMMENT_PREFIX = "director/library-community/comments/";
const MESSAGE_PREFIX = "director/library-community/messages/";
const LIKE_PREFIX = "director/library-community/likes/";
const QR_PREFIX = "published/pjdl/support-qr/";
const MAX_QR_BYTES = 5 * 1024 * 1024;
const DEFAULT_SETTINGS = LibraryCommunitySettingsSchema.parse({});

export class CommunityImageValidationError extends Error {}

function assertStorageConfigured(): void {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET_NAME) {
    throw new Error("Configure Cloudflare R2 credentials and bucket to manage library community content.");
  }
}

async function readObject(key: string): Promise<unknown | null> {
  assertStorageConfigured();
  try {
    const result = await makeR2Client().send(new GetObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
    const raw = await result.Body?.transformToString();
    if (!raw) throw new Error(`R2 object ${key} is empty.`);
    return JSON.parse(raw) as unknown;
  } catch (error) {
    if (error instanceof Error && ["NoSuchKey", "NotFound", "NoSuchObject"].includes(error.name)) return null;
    throw error;
  }
}

async function writeObject(key: string, value: unknown, isPublic = false): Promise<void> {
  assertStorageConfigured();
  await makeR2Client().send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
    Body: JSON.stringify(value),
    ContentType: "application/json",
    CacheControl: isPublic ? "public, max-age=60" : "private, no-store",
  }));
}

async function removeObject(key: string): Promise<void> {
  assertStorageConfigured();
  await makeR2Client().send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
}

async function listKeys(prefix: string): Promise<string[]> {
  assertStorageConfigured();
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const result = await makeR2Client().send(new ListObjectsV2Command({
      Bucket: env.R2_BUCKET_NAME,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));
    keys.push(...(result.Contents ?? []).flatMap((item) => item.Key ? [item.Key] : []));
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);
  return keys;
}

function resourcePath(value: CommunityResource): string {
  const resource = CommunityResourceSchema.parse(value);
  return `${resource.type}/${encodeURIComponent(resource.id)}`;
}

function commentPrefix(resource: CommunityResource): string {
  return `${COMMENT_PREFIX}${resourcePath(resource)}/`;
}

function recordId(): string {
  return `${Date.now().toString().padStart(13, "0")}-${crypto.randomUUID()}`;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function readLibraryCommunitySettings(): Promise<LibraryCommunitySettings> {
  const raw = await readObject(SETTINGS_KEY);
  return raw ? LibraryCommunitySettingsSchema.parse(raw) : DEFAULT_SETTINGS;
}

export async function readPublicLibraryCommunitySettings(): Promise<LibraryCommunitySettings> {
  if (!env.R2_PUBLIC_URL) return DEFAULT_SETTINGS;
  const response = await fetch(`${env.R2_PUBLIC_URL.replace(/\/$/, "")}/${PUBLIC_SETTINGS_KEY}`, { cache: "no-store" });
  if (response.status === 404) return DEFAULT_SETTINGS;
  if (!response.ok) throw new Error(`Could not load PJDL contact and support settings (HTTP ${response.status}).`);
  return LibraryCommunitySettingsSchema.parse(await response.json() as unknown);
}

export async function saveLibraryCommunitySettings(input: unknown): Promise<LibraryCommunitySettings> {
  const settings = LibraryCommunitySettingsSchema.parse(input);
  if (settings.supportQrUrl) {
    let matchesUploadedQr = false;
    try {
      const base = new URL(env.R2_PUBLIC_URL ?? "");
      const qr = new URL(settings.supportQrUrl);
      matchesUploadedQr = qr.origin === base.origin
        && qr.protocol === base.protocol
        && qr.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/${QR_PREFIX}`)
        && !qr.search
        && !qr.hash;
    } catch {
      matchesUploadedQr = false;
    }
    if (!matchesUploadedQr) {
      throw new Error("The support QR code must be uploaded through the Director editor.");
    }
  }
  await Promise.all([
    writeObject(SETTINGS_KEY, settings),
    writeObject(PUBLIC_SETTINGS_KEY, settings, true),
  ]);
  return settings;
}

export async function uploadLibrarySupportQr(file: File): Promise<LibraryCommunitySettings> {
  assertStorageConfigured();
  if (!env.R2_PUBLIC_URL) throw new Error("Configure the R2 public URL before uploading a support QR code.");
  if (file.size < 1 || file.size > MAX_QR_BYTES) {
    throw new CommunityImageValidationError("Choose a QR image up to 5 MB.");
  }
  const signatures = {
    "image/jpeg": { extension: "jpg", bytes: [0xff, 0xd8, 0xff] },
    "image/png": { extension: "png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
    "image/webp": { extension: "webp", bytes: [] },
  } as const;
  const type = file.type as keyof typeof signatures;
  if (!(type in signatures)) throw new CommunityImageValidationError("Choose a JPEG, PNG, or WebP QR image.");
  const image = signatures[type];
  const bytes = new Uint8Array(await file.arrayBuffer());
  const valid = image.bytes.length
    ? image.bytes.every((byte, index) => bytes[index] === byte)
    : bytes.length >= 12
      && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF"
      && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (!valid) throw new CommunityImageValidationError("The selected file does not match its image format.");

  const key = `${QR_PREFIX}${crypto.randomUUID()}.${image.extension}`;
  await makeR2Client().send(new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
    Body: bytes,
    ContentType: type,
    CacheControl: "public, max-age=31536000, immutable",
  }));
  const current = await readLibraryCommunitySettings();
  return saveLibraryCommunitySettings({
    ...current,
    supportQrUrl: `${env.R2_PUBLIC_URL.replace(/\/$/, "")}/${key}`,
  });
}

export async function createLibraryLike(input: { resource: CommunityResource; visitorId: string }): Promise<{ liked: boolean; likeCount: number }> {
  const resource = resourcePath(input.resource);
  const prefix = `${LIKE_PREFIX}${resource}/`;
  const key = `${prefix}${input.visitorId}.json`;
  let liked = false;
  try {
    await makeR2Client().send(new HeadObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
    await removeObject(key);
  } catch (error) {
    if (error instanceof Error && ["NotFound", "NoSuchKey", "NoSuchObject"].includes(error.name)) {
      await writeObject(key, { createdAt: new Date().toISOString() });
      liked = true;
    } else {
      throw error;
    }
  }
  return { liked, likeCount: (await listKeys(prefix)).length };
}

export async function readLibraryFeedback(resource: CommunityResource, visitorId?: string) {
  const parsedResource = CommunityResourceSchema.parse(resource);
  const resourceKey = resourcePath(parsedResource);
  const likePrefix = `${LIKE_PREFIX}${resourceKey}/`;
  const commentKeys = (await listKeys(commentPrefix(parsedResource)))
    .sort((left, right) => right.localeCompare(left));
  const comments = await Promise.all(commentKeys.slice(0, 500).map(async (key) => {
    const value = await readObject(key);
    return value ? LibraryCommunityCommentSchema.parse(value) : null;
  }));
  const relevantComments = comments
    .filter((comment): comment is NonNullable<typeof comment> => comment !== null && resourcePath(comment.resource) === resourceKey)
    .slice(0, 50)
    .map(({ authorTokenHash: _authorTokenHash, ...comment }) => comment);
  const visitorLike = visitorId
    ? await readObject(`${likePrefix}${visitorId}.json`)
    : null;
  return {
    likeCount: (await listKeys(likePrefix)).length,
    liked: Boolean(visitorLike),
    comments: relevantComments,
  };
}

export async function createLibraryComment(input: {
  resource: CommunityResource;
  name: string;
  message: string;
}): Promise<{ comment: PublicLibraryCommunityComment; ownerToken: string }> {
  const ownerToken = randomBytes(32).toString("hex");
  const comment = LibraryCommunityCommentSchema.parse({
    id: recordId(),
    resource: CommunityResourceSchema.parse(input.resource),
    name: input.name,
    message: input.message,
    createdAt: new Date().toISOString(),
    authorTokenHash: hashToken(ownerToken),
  });
  await writeObject(`${commentPrefix(comment.resource)}${comment.id}.json`, comment);
  const { authorTokenHash: _authorTokenHash, ...publicComment } = comment;
  return { comment: publicComment, ownerToken };
}

export async function deleteOwnLibraryComment(id: string, resource: CommunityResource, ownerToken: string): Promise<boolean> {
  const key = `${commentPrefix(resource)}${id}.json`;
  const raw = await readObject(key);
  if (!raw) return false;
  const comment = LibraryCommunityCommentSchema.parse(raw);
  const expected = Buffer.from(comment.authorTokenHash, "hex");
  const provided = Buffer.from(hashToken(ownerToken), "hex");
  if (!timingSafeEqual(expected, provided)) return false;
  await removeObject(key);
  return true;
}

export async function editOwnLibraryComment(input: {
  id: string;
  resource: CommunityResource;
  ownerToken: string;
  name: string;
  message: string;
}): Promise<PublicLibraryCommunityComment | null> {
  const key = `${commentPrefix(input.resource)}${input.id}.json`;
  const raw = await readObject(key);
  if (!raw) return null;
  const comment = LibraryCommunityCommentSchema.parse(raw);
  const expected = Buffer.from(comment.authorTokenHash, "hex");
  const provided = Buffer.from(hashToken(input.ownerToken), "hex");
  if (!timingSafeEqual(expected, provided)) return null;
  const updated = LibraryCommunityCommentSchema.parse({
    ...comment,
    name: input.name,
    message: input.message,
  });
  await writeObject(key, updated);
  const { authorTokenHash: _authorTokenHash, ...publicComment } = updated;
  return publicComment;
}

async function readRecentRecords<T>(prefix: string, limit: number, parse: (value: unknown) => T): Promise<T[]> {
  const keys = (await listKeys(prefix)).sort((left, right) => right.localeCompare(left)).slice(0, limit);
  const records = await Promise.all(keys.map(async (key) => {
    const value = await readObject(key);
    return value ? parse(value) : null;
  }));
  return records.filter((record) => record !== null) as T[];
}

export async function readLibraryCommunityAdminOverview() {
  const [settings, comments, messages] = await Promise.all([
    readLibraryCommunitySettings(),
    readRecentRecords(COMMENT_PREFIX, 500, LibraryCommunityCommentSchema.parse),
    readRecentRecords(MESSAGE_PREFIX, 200, LibraryContactMessageSchema.parse),
  ]);
  return {
    settings,
    comments: comments.map(({ authorTokenHash: _authorTokenHash, ...comment }) => comment),
    messages,
  };
}

export async function createLibraryContactMessage(input: Omit<LibraryContactMessage, "id" | "createdAt" | "isRead">): Promise<void> {
  const message = LibraryContactMessageSchema.parse({
    ...input,
    id: recordId(),
    createdAt: new Date().toISOString(),
    isRead: false,
  });
  await writeObject(`${MESSAGE_PREFIX}${message.id}.json`, message);
}

export async function deleteLibraryCommunityRecord(
  kind: "comment" | "message",
  id: string,
  resource?: CommunityResource,
): Promise<void> {
  const key = kind === "comment"
    ? `${commentPrefix(CommunityResourceSchema.parse(resource))}${id}.json`
    : `${MESSAGE_PREFIX}${id}.json`;
  await removeObject(key);
}

export async function markLibraryContactMessage(id: string, isRead: boolean): Promise<LibraryContactMessage> {
  const key = `${MESSAGE_PREFIX}${id}.json`;
  const raw = await readObject(key);
  if (!raw) throw new Error("That contact message no longer exists.");
  const message = LibraryContactMessageSchema.parse({ ...raw, isRead });
  await writeObject(key, message);
  return message;
}