"use client";

import { useState } from "react";
import DirectorVideos from "./DirectorVideos";
import MusicStudio from "./MusicStudio";
import ShortsStudio from "./ShortsStudio";

type VideoTab = "sermons" | "music" | "shorts";

export default function VideoWorkspace({
  initialVideoOrder,
  initialMusicOrder,
}: {
  initialVideoOrder: string[];
  initialMusicOrder: string[];
}) {
  const [activeTab, setActiveTab] = useState<VideoTab>("sermons");

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Video workspace" className="flex gap-2 border-b border-slate-800">
        {([
          ["sermons", "Sermons"],
          ["music", "Music"],
          ["shorts", "Shorts Studio"],
        ] as const).map(([tab, label]) => (
          <button
            key={tab}
            id={`video-tab-${tab}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            aria-controls={`video-panel-${tab}`}
            onClick={() => setActiveTab(tab)}
            className={`min-h-12 rounded-t-xl px-4 text-sm font-semibold ${
              activeTab === tab
                ? "border-b-2 border-cyan-300 text-cyan-200"
                : "text-slate-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <section
        id="video-panel-sermons"
        role="tabpanel"
        aria-labelledby="video-tab-sermons"
        hidden={activeTab !== "sermons"}
      >
        {activeTab === "sermons" && <DirectorVideos initialVideoOrder={initialVideoOrder} />}
      </section>
      <section
        id="video-panel-music"
        role="tabpanel"
        aria-labelledby="video-tab-music"
        hidden={activeTab !== "music"}
      >
        {activeTab === "music" && <MusicStudio initialMusicOrder={initialMusicOrder} />}
      </section>
      <section
        id="video-panel-shorts"
        role="tabpanel"
        aria-labelledby="video-tab-shorts"
        hidden={activeTab !== "shorts"}
      >
        {activeTab === "shorts" && <ShortsStudio />}
      </section>
    </div>
  );
}
