"use client";

import { useEffect, useState, type FormEvent } from "react";
import LibraryVideoOrderEditor from "@/app/ebook/library/LibraryVideoOrderEditor";
import {
  addMusicSource,
  deleteMusicSource,
  loadMusicSources,
  publishMusicSource,
  unpublishMusicSource,
} from "@/lib/library-music-client";
import type { DirectorVideo } from "@/lib/schemas/library-video";

export default function MusicStudio({ initialMusicOrder }: { initialMusicOrder: string[] }) {
  const [videos, setVideos] = useState<DirectorVideo[]>([]);
  const [videoUrl, setVideoUrl] = useState("");
  const [videoTitle, setVideoTitle] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyVideoId, setBusyVideoId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    void loadMusicSources()
      .then((sources) => { if (active) setVideos(sources); })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load Music sources.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function addVideo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyVideoId !== null) return;
    setBusyVideoId("new-music");
    setError("");
    setNotice("");
    try {
      setVideos(await addMusicSource(videoUrl.trim(), videoTitle.trim()));
      setVideoUrl("");
      setVideoTitle("");
      setNotice("Music video added to the private queue.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not add this Music video.");
    } finally {
      setBusyVideoId(null);
    }
  }

  async function updateVideo(videoId: string, action: "publish" | "unpublish" | "delete") {
    if (busyVideoId !== null) return;
    setBusyVideoId(videoId);
    setError("");
    setNotice("");
    try {
      const updated = action === "publish"
        ? await publishMusicSource(videoId)
        : action === "unpublish"
          ? await unpublishMusicSource(videoId)
          : await deleteMusicSource(videoId);
      setVideos(updated);
      setNotice(action === "publish" ? "Music video published." : action === "unpublish" ? "Music video unpublished." : "Music source deleted.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update this Music video.");
    } finally {
      setBusyVideoId(null);
    }
  }

  const publishedCount = videos.filter((video) => video.status === "published").length;

  return (
    <div className="space-y-6">
      <header className="border-b border-slate-800 pb-4">
        <h2 className="text-2xl font-bold text-white">Music</h2>
        <p className="mt-1 text-sm text-slate-400">Publish music videos directly. Transcript and sermon timing approval do not apply.</p>
      </header>

      <form onSubmit={(event) => void addVideo(event)} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 sm:p-6">
        <h3 className="text-lg font-semibold text-white">Add music video</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium text-slate-300">
            YouTube URL
            <input
              type="url"
              required
              value={videoUrl}
              onChange={(event) => setVideoUrl(event.target.value)}
              placeholder="https://youtu.be/..."
              className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </label>
          <label className="block text-sm font-medium text-slate-300">
            Title
            <input
              type="text"
              required
              maxLength={200}
              value={videoTitle}
              onChange={(event) => setVideoTitle(event.target.value)}
              placeholder="Name this music video"
              className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={busyVideoId !== null || !videoUrl.trim() || !videoTitle.trim()}
          className="min-h-12 rounded-xl bg-cyan-400 px-5 text-sm font-bold text-slate-950 disabled:opacity-50"
        >
          {busyVideoId === "new-music" ? "Adding..." : "Add to Music queue"}
        </button>
      </form>

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-xl font-bold text-white">Music queue</h3>
            <p className="mt-1 text-sm text-slate-400">{videos.length} queued · {publishedCount} public</p>
          </div>
        </div>
        {error && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-4 text-sm text-rose-200">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/30 p-4 text-sm text-emerald-200">{notice}</p>}
        {loading ? <p className="py-8 text-center text-sm text-slate-400">Loading Music queue...</p> : videos.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">No Music videos in the queue.</p>
        ) : (
          <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/30 px-4">
            {videos.map((video) => {
              const busy = busyVideoId === video.videoId;
              return (
                <li key={video.videoId} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h4 className="break-words font-semibold text-white">{video.title}</h4>
                    <p className="mt-1 text-xs text-slate-400">{video.status === "published" ? "Public" : "Private"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {video.status === "published" ? (
                      <button type="button" disabled={busyVideoId !== null} onClick={() => void updateVideo(video.videoId, "unpublish")} className="min-h-12 rounded-lg border border-slate-700 px-4 text-sm font-semibold text-slate-200 disabled:opacity-50">
                        {busy ? "Updating..." : "Unpublish"}
                      </button>
                    ) : (
                      <>
                        <button type="button" disabled={busyVideoId !== null} onClick={() => void updateVideo(video.videoId, "publish")} className="min-h-12 rounded-lg bg-cyan-400 px-4 text-sm font-bold text-slate-950 disabled:opacity-50">
                          {busy ? "Publishing..." : "Publish"}
                        </button>
                        <button type="button" disabled={busyVideoId !== null} onClick={() => void updateVideo(video.videoId, "delete")} className="min-h-12 rounded-lg border border-rose-900 px-4 text-sm font-semibold text-rose-200 disabled:opacity-50">
                          {busy ? "Deleting..." : "Delete"}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <LibraryVideoOrderEditor initialOrder={initialMusicOrder} contentType="music" />
    </div>
  );
}