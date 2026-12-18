import { z } from "zod";

export const LibraryCoverImageTypeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
export const LibrarySectionSchema = z.enum([
  "featuredSermons",
  "featuredMusic",
  "featuredShorts",
  "featuredBooks",
  "continueReading",
  "newReleases",
  "newVideos",
  "newMusic",
  "newShorts",
  "myList",
  "allBooks",
  "topicCollections",
]);

export const LibraryTopicResourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("book"), ref: z.string().trim().min(1).max(100) }).strict(),
  z.object({ kind: z.literal("video"), ref: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict(),
  z.object({ kind: z.literal("pastoralAnswer"), ref: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/) }).strict(),
]);

export const LibraryTopicCollectionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,80}$/),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).default(""),
  resources: z.array(LibraryTopicResourceSchema).max(12).default([]),
}).strict().refine(
  (collection) => new Set(collection.resources.map((resource) => `${resource.kind}:${resource.ref}`)).size === collection.resources.length,
  "Topic collection resources must be unique.",
);

export const LibraryVideoDisplayOrderSchema = z.array(z.string().regex(/^[A-Za-z0-9_-]{11}$/))
  .max(500)
  .refine((ids) => new Set(ids).size === ids.length, "Video display order must be unique.");

export const LibraryVideoDisplayOrderUpdateSchema = z.discriminatedUnion("contentType", [
  z.object({ contentType: z.literal("sermon"), videoDisplayOrder: LibraryVideoDisplayOrderSchema }).strict(),
  z.object({ contentType: z.literal("music"), musicVideoDisplayOrder: LibraryVideoDisplayOrderSchema }).strict(),
]);

export const LibraryBrandingSchema = z.object({
  title: z.string().trim().min(1).max(80).default("Pastor Josh Digital Library"),
  shortName: z.string().trim().min(1).max(16).default("PJDL"),
  tagline: z.string().trim().min(1).max(80).default("Read · Listen · Discover"),
  description: z.string().trim().min(1).max(240).default(
    "Explore books, teaching, and ideas in one place. Find a new read, listen in, or ask questions grounded in the source material.",
  ),
  accentColor: z.enum(["amber", "cyan", "emerald", "rose", "violet"]).default("amber"),
  colorMode: z.enum(["dark", "light"]).default("dark"),
  askLibraryEnabled: z.boolean().default(true),
  trailersEnabled: z.boolean().default(true),
  welcomeSectionsVersion: z.literal(2).default(2),
  heroLayout: z.enum(["cinematic", "split", "simple"]).default("cinematic"),
  simpleCoverLayer: z.enum(["behind", "foreground"]).default("behind"),
  featuredSermonIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{11}$/))
    .max(8)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, "Featured sermon videos must be unique."),
  featuredMusicVideoIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{11}$/))
    .max(8)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, "Featured music videos must be unique."),
  videoDisplayOrder: LibraryVideoDisplayOrderSchema.default([]),
  musicVideoDisplayOrder: LibraryVideoDisplayOrderSchema.default([]),
  featuredShortSlugs: z.array(z.string().trim().min(1).max(100))
    .max(8)
    .default([])
    .refine((slugs) => new Set(slugs).size === slugs.length, "Featured shorts must be unique."),
  featuredBookSlugs: z.array(z.string().trim().min(1).max(100))
    .max(8)
    .default([])
    .refine((slugs) => new Set(slugs).size === slugs.length, "Featured books must be unique."),
  topicCollections: z.array(LibraryTopicCollectionSchema)
    .max(8)
    .default([])
    .refine((collections) => new Set(collections.map((collection) => collection.id)).size === collections.length, "Topic collection IDs must be unique."),
  sections: z.array(LibrarySectionSchema)
    .max(12)
    .default(["featuredSermons", "featuredMusic", "featuredShorts", "featuredBooks", "continueReading", "newReleases", "newVideos", "newMusic", "newShorts", "myList", "allBooks", "topicCollections"])
    .refine((sections) => new Set(sections).size === sections.length, "Library sections must be unique."),
  coverImageUrl: z.string().url().nullable().default(null),
  logoImageUrl: z.string().url().nullable().default(null),
}).strict();

export const LibraryAppearanceUpdateSchema = LibraryBrandingSchema.omit({
  coverImageUrl: true,
  logoImageUrl: true,
  welcomeSectionsVersion: true,
}).strict();

export type LibraryBranding = z.infer<typeof LibraryBrandingSchema>;
export type LibraryAppearanceUpdate = z.infer<typeof LibraryAppearanceUpdateSchema>;
