import { z } from "zod";
import { ShortSlugSchema } from "@/lib/schemas/video-short";

export const CommunityResourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("library"), id: z.literal("home") }).strict(),
  z.object({ type: z.literal("video"), id: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
  z.object({ type: z.literal("short"), id: ShortSlugSchema }).strict(),
  z.object({ type: z.literal("book"), id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/) }).strict(),
]);

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:")
      && url.hostname.length > 0
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

const LibrarySocialLinkSchema = z.object({
  label: z.string().trim().max(50),
  url: z.string().trim().max(500).refine((value) => value === "" || isHttpUrl(value), "Enter a valid HTTP or HTTPS profile URL."),
}).strict().refine(
  ({ label, url }) => (label === "" && url === "") || (label.length > 0 && url.length > 0),
  "Enter both a platform name and profile URL.",
);

export const LibraryCommunitySettingsSchema = z.object({
  aboutPastorName: z.string().trim().min(1).max(100).default("Pastor Joshua Asiedu"),
  aboutPastorBio: z.string().trim().max(3000).default("Pastor Joshua Asiedu's published teaching is shared here through books, sermons, and video resources."),
  aboutEyebrow: z.string().trim().max(80).default("About the library"),
  aboutTitle: z.string().trim().min(1).max(100).default("About Pastor Josh Digital Library"),
  aboutIntro: z.string().trim().max(1000).default("A place for teaching, reading, and thoughtful questions."),
  aboutBody: z.string().trim().max(6000).default("Explore published books, videos, and pastoral resources in one place. This library is built to help readers discover teaching and revisit it at their own pace."),
  contactTitle: z.string().trim().min(1).max(100).default("Contact Us"),
  contactMessage: z.string().trim().max(1000).default("Send a message to the library team."),
  contactEmail: z.string().trim().max(254).email().or(z.literal("")).default(""),
  supportTitle: z.string().trim().min(1).max(100).default("Support the library"),
  supportMessage: z.string().trim().max(1000).default("Your support helps us keep this library available."),
  accountInformation: z.string().trim().max(3000).default(""),
  supportQrUrl: z.string().url().nullable().default(null),
  socialTitle: z.string().trim().min(1).max(100).default("Follow us"),
  socialMessage: z.string().trim().max(300).default(""),
  socialLinks: z.array(LibrarySocialLinkSchema).max(12).default([])
    .transform((links) => links.filter((link) => link.label && link.url)),
}).strict();

export const LibraryCommunityCommentSchema = z.object({
  id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/),
  resource: CommunityResourceSchema,
  name: z.string().trim().min(1).max(60),
  message: z.string().trim().min(1).max(1000),
  createdAt: z.string().datetime(),
  authorTokenHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const PublicLibraryCommunityCommentSchema = LibraryCommunityCommentSchema.omit({ authorTokenHash: true });

export const LibraryContactMessageSchema = z.object({
  id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(4000),
  createdAt: z.string().datetime(),
  isRead: z.boolean().default(false),
}).strict();

export const PublicCommentInputSchema = z.object({
  resource: CommunityResourceSchema,
  visitorId: z.string().uuid(),
  name: z.string().trim().max(60).default("Library visitor"),
  message: z.string().trim().min(1).max(1000),
  website: z.string().max(200).default(""),
}).strict().refine((value) => value.name.length > 0, "Enter your name or use Library visitor.");

export const PublicLikeInputSchema = z.object({
  resource: CommunityResourceSchema,
  visitorId: z.string().uuid(),
}).strict();

export const PublicCommentDeleteSchema = z.object({
  id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/),
  resource: CommunityResourceSchema,
  ownerToken: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export const PublicCommentEditSchema = z.object({
  id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/),
  resource: CommunityResourceSchema,
  ownerToken: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().trim().min(1).max(60),
  message: z.string().trim().min(1).max(1000),
}).strict();

export const PublicContactInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(4000),
  website: z.string().max(200).default(""),
}).strict();

export const LibraryCommunityAdminActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("delete-comment"),
    id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/),
    resource: CommunityResourceSchema,
  }).strict(),
  z.object({ action: z.literal("delete-message"), id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/) }).strict(),
  z.object({ action: z.literal("mark-message"), id: z.string().regex(/^[0-9]{13}-[0-9a-f-]{36}$/), isRead: z.boolean() }).strict(),
]);

export const LibraryCommunityAdminOverviewSchema = z.object({
  settings: LibraryCommunitySettingsSchema,
  comments: z.array(PublicLibraryCommunityCommentSchema),
  messages: z.array(LibraryContactMessageSchema),
  resourceTitles: z.record(z.string(), z.string().trim().min(1).max(200)),
}).strict();

export const LibraryFeedbackSnapshotSchema = z.object({
  likeCount: z.number().int().nonnegative(),
  liked: z.boolean(),
  comments: z.array(PublicLibraryCommunityCommentSchema),
}).strict();

export const LibraryLikeResultSchema = z.object({
  liked: z.boolean(),
  likeCount: z.number().int().nonnegative(),
}).strict();

export const LibraryCommentCreatedSchema = z.object({
  comment: PublicLibraryCommunityCommentSchema,
  ownerToken: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type CommunityResource = z.infer<typeof CommunityResourceSchema>;
export type LibraryCommunitySettings = z.infer<typeof LibraryCommunitySettingsSchema>;
export type PublicLibraryCommunityComment = z.infer<typeof PublicLibraryCommunityCommentSchema>;
export type LibraryContactMessage = z.infer<typeof LibraryContactMessageSchema>;