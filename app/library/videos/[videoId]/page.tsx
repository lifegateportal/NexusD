import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import LibraryYouTubePlayer from "@/app/components/LibraryYouTubePlayer";
import CommunityFeedback from "../../CommunityFeedback";
import LibraryNav from "../../LibraryNav";
import { readPublishedLibraryVideos } from "@/lib/library-welcome-content";
import { isSermonClip } from "@/lib/schemas/library-video";
import LibraryEngagementBeacon from "../../LibraryEngagementBeacon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const DEFAULT_METADATA: Metadata = {
  title: "Watch Sermon | Pastor Josh Digital Library",
  description: "Watch a published sermon from Pastor Josh Digital Library.",
};

type Props = {
  params: Promise<{ videoId: string }>;
  searchParams: Promise<{ start?: string | string[]; end?: string | string[] }>;
};

const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);

export async function generateMetadata({
  params,
}: Pick<Props, "params">): Promise<Metadata> {
  const { videoId } = await params;
  if (!VideoIdSchema.safeParse(videoId).success) return DEFAULT_METADATA;
  const videos = await readPublishedLibraryVideos();
  const video = videos.find((entry) => entry.videoId === videoId);
  return {
    title: video?.title ?? DEFAULT_METADATA.title,
    description: video
      ? `Watch ${video.title} in the Pastor Josh Digital Library.`
      : DEFAULT_METADATA.description,
  };
}

function parsePlaybackTime(value?: string | string[]): number | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate?.trim()) return undefined;
  const parsed = Number(candidate);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export default async function LibraryVideoPage({ params, searchParams }: Props) {
  const { videoId } = await params;
  if (!VideoIdSchema.safeParse(videoId).success) notFound();

  const [videos, query] = await Promise.all([readPublishedLibraryVideos(), searchParams]);
  const video = videos.find((entry) => entry.videoId === videoId);
  if (!video || !isSermonClip(video)) notFound();

  const clipStart = video.sermonStartSeconds ?? 0;
  const clipEnd = video.sermonEndSeconds ?? clipStart;
  const requestedStart = parsePlaybackTime(query.start);
  const requestedEnd = parsePlaybackTime(query.end);
  const boundedStart = Math.max(clipStart, Math.min(clipEnd, requestedStart ?? clipStart));
  const boundedEnd = Math.min(clipEnd, requestedEnd ?? clipEnd);
  const hasValidWindow = boundedEnd > boundedStart;
  const startSeconds = hasValidWindow ? boundedStart : clipStart;
  const endSeconds = hasValidWindow ? boundedEnd : clipEnd;

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100 lg:pl-64">
      <LibraryNav />
      <main className="mx-auto min-h-dvh max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:px-10 lg:pb-10">
        <LibraryEngagementBeacon event={{
          eventType: "video_open",
          contentType: "sermon",
          contentId: video.videoId,
          contentTitle: video.title,
        }} />
        <Link href="/library/videos" className="inline-flex min-h-12 items-center text-sm font-semibold text-cyan-300">
          ← All sermons
        </Link>
        <article className="mt-3">
          <div className="rounded-xl border border-slate-800 bg-black">
            <LibraryYouTubePlayer
              videoId={video.videoId}
              title={video.title}
              startSeconds={startSeconds}
              endSeconds={endSeconds}
              initialTimeSeconds={startSeconds}
            />
          </div>
          <header className="border-b border-slate-800 py-5">
            <h1 className="text-xl font-bold leading-snug text-white sm:text-2xl">{video.title}</h1>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-400">
                {video.playlists.length ? video.playlists.join(" · ") : "Published sermon"}
              </p>
              <a
                href={video.youtubeUrl}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-12 items-center rounded-lg px-3 text-sm font-semibold text-cyan-300"
              >
                Open on YouTube
              </a>
            </div>
          </header>
          <section className="py-5">
            <h2 className="mb-4 text-lg font-bold text-white">Comments and likes</h2>
            <CommunityFeedback resource={{ type: "video", id: video.videoId }} />
          </section>
        </article>
      </main>
    </div>
  );
}