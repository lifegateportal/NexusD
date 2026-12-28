import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import LibraryYouTubePlayer from "@/app/components/LibraryYouTubePlayer";
import CommunityFeedback from "../../CommunityFeedback";
import LibraryNav from "../../LibraryNav";
import LibraryEngagementBeacon from "../../LibraryEngagementBeacon";
import { readPublishedMusicVideos } from "@/lib/library-welcome-content";
import { isMusicVideo } from "@/lib/schemas/library-video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const DEFAULT_METADATA: Metadata = {
  title: "Listen to Music | Pastor Josh Digital Library",
  description: "Listen to music published to Pastor Josh Digital Library.",
};

type Props = { params: Promise<{ videoId: string }> };
const VideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { videoId } = await params;
  if (!VideoIdSchema.safeParse(videoId).success) return DEFAULT_METADATA;
  const videos = await readPublishedMusicVideos();
  const video = videos.find((entry) => entry.videoId === videoId);
  return {
    title: video?.title ?? DEFAULT_METADATA.title,
    description: video
      ? `Listen to ${video.title} in the Pastor Josh Digital Library.`
      : DEFAULT_METADATA.description,
  };
}

export default async function LibraryMusicVideoPage({ params }: Props) {
  const { videoId } = await params;
  if (!VideoIdSchema.safeParse(videoId).success) notFound();

  const videos = await readPublishedMusicVideos();
  const video = videos.find((entry) => entry.videoId === videoId);
  if (!video || !isMusicVideo(video)) notFound();

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100 lg:pl-64">
      <LibraryNav />
      <main className="mx-auto min-h-dvh max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:px-10 lg:pb-10">
        <LibraryEngagementBeacon event={{
          eventType: "video_open",
          contentType: "music",
          contentId: video.videoId,
          contentTitle: video.title,
        }} />
        <Link href="/library/music" className="inline-flex min-h-12 items-center text-sm font-semibold text-cyan-300">
          ← All music
        </Link>
        <article className="mt-3">
          <div className="rounded-xl border border-slate-800 bg-black">
            <LibraryYouTubePlayer
              videoId={video.videoId}
              title={video.title}
              analyticsContentType="music"
            />
          </div>
          <header className="border-b border-slate-800 py-5">
            <h1 className="text-xl font-bold leading-snug text-white sm:text-2xl">{video.title}</h1>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-400">Published music video</p>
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