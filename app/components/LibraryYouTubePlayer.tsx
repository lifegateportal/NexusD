"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { loadYouTubeApi } from "@/lib/youtube-iframe-api";
import type { YouTubePlayerInstance } from "@/lib/youtube-iframe-api";
import { trackLibraryInteraction } from "@/lib/library-analytics-client";

type Props = {
  videoId: string;
  title: string;
  startSeconds?: number;
  endSeconds?: number;
  initialTimeSeconds?: number;
  analyticsContentType?: "sermon" | "music";
  editing?: boolean;
  onSetStart?: (seconds: number) => void;
  onSetEnd?: (seconds: number) => void;
  onClose?: () => void;
};

function pinPlayerFrame(player: YouTubePlayerInstance) {
  player.getIframe().classList.add("library-video-player-frame");
}

export default function LibraryYouTubePlayer({
  videoId,
  title,
  startSeconds = 0,
  endSeconds,
  initialTimeSeconds,
  analyticsContentType = "sermon",
  editing = false,
  onSetStart,
  onSetEnd,
  onClose,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerFrameRef = useRef<HTMLDivElement>(null);
  const playerHostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayerInstance | null>(null);
  const boundsRef = useRef({ startSeconds, endSeconds, initialTimeSeconds, editing });
  const seekingRef = useRef(false);
  const controlsTimeoutRef = useRef<number | undefined>(undefined);
  const gestureStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastGestureTapRef = useRef<{ at: number; side: "backward" | "forward" } | null>(null);
  const fallbackScrollYRef = useRef<number | null>(null);
  const playerDebugEnabledRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(startSeconds);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [error, setError] = useState("");
  const [seekFeedback, setSeekFeedback] = useState<{ side: "backward" | "forward" } | null>(null);
  const [playerDebugEnabled, setPlayerDebugEnabled] = useState(false);
  const [playerDebugSnapshot, setPlayerDebugSnapshot] = useState("");

  boundsRef.current = { startSeconds, endSeconds, initialTimeSeconds, editing };

  useEffect(() => {
    if (!seekFeedback) return;
    const timer = window.setTimeout(() => setSeekFeedback(null), 800);
    return () => window.clearTimeout(timer);
  }, [seekFeedback]);

  useEffect(() => {
    const enabled = new URLSearchParams(window.location.search).get("player-debug") === "1";
    playerDebugEnabledRef.current = enabled;
    setPlayerDebugEnabled(enabled);
  }, []);

  const capturePlayerDiagnostics = useCallback((event: string) => {
    if (!playerDebugEnabledRef.current) return;
    const frame = playerFrameRef.current;
    const iframe = playerRef.current?.getIframe();
    const frameRect = frame?.getBoundingClientRect();
    const iframeRect = iframe?.getBoundingClientRect();
    const visualViewport = window.visualViewport;
    const iframeStyle = iframe ? window.getComputedStyle(iframe) : null;

    setPlayerDebugSnapshot(JSON.stringify({
      event,
      userAgent: navigator.userAgent,
      viewport: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        visualWidth: visualViewport?.width,
        visualHeight: visualViewport?.height,
        visualOffsetLeft: visualViewport?.offsetLeft,
        visualOffsetTop: visualViewport?.offsetTop,
        pageXOffset: window.pageXOffset,
        pageYOffset: window.pageYOffset,
        screenOrientation: screen.orientation?.type,
      },
      playerIsFullscreen: document.fullscreenElement === containerRef.current,
      fullscreenElement: document.fullscreenElement?.tagName ?? "none",
      frame: frameRect && {
        left: frameRect.left,
        top: frameRect.top,
        width: frameRect.width,
        height: frameRect.height,
      },
      iframe: iframeRect && {
        left: iframeRect.left,
        top: iframeRect.top,
        width: iframeRect.width,
        height: iframeRect.height,
      },
      iframeStyle: iframeStyle && {
        position: iframeStyle.position,
        left: iframeStyle.left,
        top: iframeStyle.top,
        width: iframeStyle.width,
        height: iframeStyle.height,
        transform: iframeStyle.transform,
      },
    }));
  }, []);

  useEffect(() => {
    if (!playerDebugEnabled) return;
    const captureViewportChange = () => {
      window.requestAnimationFrame(() => capturePlayerDiagnostics("viewport-change"));
    };

    window.addEventListener("resize", captureViewportChange);
    window.addEventListener("orientationchange", captureViewportChange);
    window.visualViewport?.addEventListener("resize", captureViewportChange);
    return () => {
      window.removeEventListener("resize", captureViewportChange);
      window.removeEventListener("orientationchange", captureViewportChange);
      window.visualViewport?.removeEventListener("resize", captureViewportChange);
    };
  }, [playerDebugEnabled, capturePlayerDiagnostics]);

  const timelineStart = editing ? 0 : startSeconds;
  const timelineEnd = editing ? duration || endSeconds || 0 : endSeconds ?? duration;
  const seekEnd = Math.max(timelineStart + 0.1, timelineEnd);

  useEffect(() => {
    setReady(false);
    setPlaying(false);
    setError("");
    setCurrentTime(boundsRef.current.initialTimeSeconds ?? boundsRef.current.startSeconds);

    let disposed = false;
    let timer: number | undefined;
    loadYouTubeApi().then((api) => {
      if (disposed || !playerHostRef.current) return;
      const initialTime = boundsRef.current.initialTimeSeconds
        ?? boundsRef.current.startSeconds;
      playerRef.current = new api.Player(playerHostRef.current, {
        width: "100%",
        height: "100%",
        videoId,
        playerVars: {
          autoplay: 0,
          cc_load_policy: 0,
          controls: 0,
          disablekb: 1,
          enablejsapi: 1,
          fs: 1,
          playsinline: 1,
          rel: 0,
          ...(initialTime > 0 ? { start: Math.floor(initialTime) } : {}),
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            if (disposed) return;
            const player = playerRef.current;
            if (!player) return;
            pinPlayerFrame(player);
            player.unloadModule("captions");
            const initialDuration = player.getDuration();
            if (Number.isFinite(initialDuration) && initialDuration > 0) setDuration(initialDuration);
            player.seekTo(initialTime, true);
            setCurrentTime(initialTime);
            setReady(true);
            window.requestAnimationFrame(() => capturePlayerDiagnostics("player-ready"));
            timer = window.setInterval(() => {
              const activePlayer = playerRef.current;
              if (!activePlayer) return;
              const time = activePlayer.getCurrentTime();
              const videoDuration = activePlayer.getDuration();
              if (Number.isFinite(videoDuration) && videoDuration > 0) setDuration(videoDuration);
              if (!Number.isFinite(time)) return;
              if (!seekingRef.current) setCurrentTime(time);
              const bounds = boundsRef.current;
              const trackingEnd = bounds.endSeconds ?? videoDuration;
              if (!bounds.editing && trackingEnd > bounds.startSeconds
                && activePlayer.getPlayerState() === api.PlayerState.PLAYING) {
                const progress = ((time - bounds.startSeconds) / (trackingEnd - bounds.startSeconds)) * 100;
                for (const progressPercent of [25, 50, 75, 90] as const) {
                  if (progress >= progressPercent) {
                    trackLibraryInteraction({
                      eventType: "video_progress",
                      contentType: analyticsContentType,
                      contentId: videoId,
                      contentTitle: title,
                      progressPercent,
                    });
                  }
                }
              }
              if (!bounds.editing && bounds.endSeconds !== undefined && time >= bounds.endSeconds) {
                if (activePlayer.getPlayerState() === api.PlayerState.PLAYING) {
                  activePlayer.pauseVideo();
                }
                setCurrentTime(bounds.endSeconds);
                setPlaying(false);
              } else {
                setPlaying(activePlayer.getPlayerState() === api.PlayerState.PLAYING);
              }
            }, 200);
          },
          onApiChange: () => playerRef.current?.unloadModule("captions"),
          onStateChange: () => {
            const activePlayer = playerRef.current;
            if (activePlayer) {
              pinPlayerFrame(activePlayer);
              activePlayer.unloadModule("captions");
              const isPlaying = activePlayer.getPlayerState() === api.PlayerState.PLAYING;
              setPlaying(isPlaying);
              if (isPlaying && !boundsRef.current.editing) {
                trackLibraryInteraction({
                  eventType: "video_start",
                  contentType: analyticsContentType,
                  contentId: videoId,
                  contentTitle: title,
                });
              }
              window.requestAnimationFrame(() => capturePlayerDiagnostics("youtube-state-change"));
            }
          },
          onError: (event: { data: number }) => {
            setError(`YouTube could not play this video in an embedded player (error ${event.data}).`);
          },
        },
      });
    }).catch((loadError: unknown) => {
      if (!disposed) setError(loadError instanceof Error ? loadError.message : "Could not load the YouTube player.");
    });

    return () => {
      disposed = true;
      if (timer !== undefined) window.clearInterval(timer);
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [analyticsContentType, title, videoId]);

  useEffect(() => {
    const updateFullscreen = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  useEffect(() => {
    if (controlsTimeoutRef.current !== undefined) {
      window.clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = undefined;
    }
    setControlsVisible(true);
    if (!isFullscreen || !playing) return;
    controlsTimeoutRef.current = window.setTimeout(() => setControlsVisible(false), 2500);
    return () => {
      if (controlsTimeoutRef.current !== undefined) {
        window.clearTimeout(controlsTimeoutRef.current);
        controlsTimeoutRef.current = undefined;
      }
    };
  }, [isFullscreen, playing]);

  function revealControls() {
    setControlsVisible(true);
    if (controlsTimeoutRef.current !== undefined) {
      window.clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = undefined;
    }
    if (isFullscreen && playing) {
      controlsTimeoutRef.current = window.setTimeout(() => setControlsVisible(false), 2500);
    }
  }

  function seek(seconds: number) {
    const bounded = Math.max(timelineStart, Math.min(seekEnd, seconds));
    setCurrentTime(bounded);
    playerRef.current?.seekTo(bounded, true);
  }

  function handleGesturePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (editing || !ready) return;
    gestureStartRef.current = { x: event.clientX, y: event.clientY };
  }

  function handleGesturePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const start = gestureStartRef.current;
    gestureStartRef.current = null;
    if (editing || !ready || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 24) {
      lastGestureTapRef.current = null;
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();
    const side = event.clientX < bounds.left + bounds.width / 2 ? "backward" : "forward";
    const now = Date.now();
    const previousTap = lastGestureTapRef.current;
    if (previousTap && now - previousTap.at <= 320 && previousTap.side === side) {
      lastGestureTapRef.current = null;
      const playerTime = playerRef.current?.getCurrentTime();
      const baseTime = playerTime !== undefined && Number.isFinite(playerTime) ? playerTime : currentTime;
      seek(baseTime + (side === "forward" ? 10 : -10));
      setSeekFeedback({ side });
      return;
    }
    lastGestureTapRef.current = { at: now, side };
  }

  function togglePlayback() {
    const player = playerRef.current;
    if (!player || !ready) return;
    if (playing) {
      player.pauseVideo();
      setPlaying(false);
      return;
    }
    if (currentTime >= seekEnd) {
      seek(timelineStart);
    }
    player.playVideo();
    setPlaying(true);
  }

  function enterViewportFullscreenFallback() {
    fallbackScrollYRef.current = window.scrollY;
    const maxScrollTop = Math.max(
      0,
      (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight,
    );
    if (maxScrollTop > window.scrollY) {
      window.scrollTo(0, window.scrollY + 1);
    }
    window.requestAnimationFrame(() => {
      setIsFullscreen(true);
      window.requestAnimationFrame(() => capturePlayerDiagnostics("css-fullscreen-fallback"));
    });
  }

  async function toggleFullscreen() {
    const container = containerRef.current;
    if (isFullscreen) {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
        const previousScrollY = fallbackScrollYRef.current;
        fallbackScrollYRef.current = null;
        if (previousScrollY !== null) {
          window.requestAnimationFrame(() => window.scrollTo(0, previousScrollY));
        }
        return;
      }
      try {
        await document.exitFullscreen();
      } catch (fullscreenError) {
        setError(fullscreenError instanceof Error ? fullscreenError.message : "Could not exit fullscreen.");
      }
      return;
    }
    setError("");
    if (container?.requestFullscreen) {
      try {
        await container.requestFullscreen();
        window.requestAnimationFrame(() => capturePlayerDiagnostics("native-fullscreen"));
        return;
      } catch {
        setError("");
      }
    }
    enterViewportFullscreenFallback();
  }

  const controlsHidden = isFullscreen && !controlsVisible;

  return (
    <div
      ref={containerRef}
      className={isFullscreen
        ? "fixed inset-0 z-[100] flex h-dvh w-full items-center justify-center overflow-hidden bg-black"
        : "w-full"}
      style={isFullscreen ? { width: "100dvw", height: "100dvh" } : undefined}
      onPointerDown={revealControls}
      onPointerMove={revealControls}
    >
      <div
        ref={playerFrameRef}
        className={isFullscreen
          ? "relative overflow-hidden rounded-none bg-black"
          : "relative mx-auto aspect-video w-full overflow-hidden rounded-xl bg-black"}
        style={isFullscreen
          ? {
            width: "min(100dvw, 177.7778dvh)",
            height: "min(100dvh, 56.25dvw)",
            aspectRatio: "16 / 9",
          }
          : undefined}
      >
        <div ref={playerHostRef} className="absolute inset-0 h-full w-full" />
        {!editing && (
          <div
            aria-hidden="true"
            className="absolute inset-0 z-10 touch-pan-y bg-transparent"
            onPointerDown={handleGesturePointerDown}
            onPointerUp={handleGesturePointerUp}
            onPointerCancel={() => {
              gestureStartRef.current = null;
              lastGestureTapRef.current = null;
            }}
          />
        )}
        {!ready && !error && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 text-sm text-white">
            Loading video…
          </div>
        )}
        {error && (
          <p role="alert" className="absolute inset-x-2 top-2 z-20 rounded-lg bg-rose-950/90 p-3 text-xs text-rose-100">
            {error}
          </p>
        )}
        {seekFeedback && (
          <div
            role="status"
            aria-live="polite"
            className={`pointer-events-none absolute inset-y-0 z-20 flex w-1/3 items-center ${seekFeedback.side === "backward" ? "left-0 justify-start pl-4" : "right-0 justify-end pr-4"}`}
          >
            <span className="rounded-full bg-black/80 px-4 py-2 text-sm font-bold text-white">
              {seekFeedback.side === "backward" ? "-10s" : "+10s"}
            </span>
          </div>
        )}
        {playerDebugEnabled && (
          <pre className={`max-h-48 max-w-[min(95vw,34rem)] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/90 p-2 text-[10px] leading-4 text-emerald-200 ${isFullscreen ? "fixed left-2 top-2 z-[200]" : "mt-2"}`}>
            {playerDebugSnapshot || "Waiting for player measurements…"}
          </pre>
        )}
        <div className="absolute right-2 top-2 z-30 flex gap-2">
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            disabled={!ready}
            aria-label={isFullscreen ? "Exit fullscreen" : "Expand video"}
            className={`flex min-h-12 min-w-12 items-center justify-center rounded-lg bg-black/80 px-3 text-xs font-semibold text-white transition-opacity duration-300 disabled:opacity-40 ${controlsHidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
          >
            {isFullscreen ? "Exit" : "Expand"}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className={`flex min-h-12 min-w-12 items-center justify-center rounded-lg bg-black/80 px-3 text-xs font-semibold text-white transition-opacity duration-300 ${controlsHidden ? "pointer-events-none opacity-0" : "opacity-100"}`}
            >
              Close
            </button>
          )}
        </div>
        {controlsHidden && (
          <button
            type="button"
            onClick={revealControls}
            onPointerDown={handleGesturePointerDown}
            onPointerUp={handleGesturePointerUp}
            onPointerCancel={() => {
              gestureStartRef.current = null;
              lastGestureTapRef.current = null;
            }}
            aria-label="Show video controls"
            className="absolute inset-0 z-40 bg-transparent"
          />
        )}
      </div>
      <div className={controlsHidden
        ? "hidden"
        : isFullscreen
        ? "absolute bottom-0 left-1/2 z-[102] flex w-full max-w-none -translate-x-1/2 items-center gap-2 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 pb-[max(env(safe-area-inset-bottom),_1rem)] pt-6 lg:px-6 lg:pb-4"
        : "mx-auto mt-2 flex w-full max-w-5xl items-center gap-2"}
        style={isFullscreen ? { width: "min(100dvw, 177.7778dvh)" } : undefined}
      >
        <button
          type="button"
          onClick={togglePlayback}
          disabled={!ready}
          aria-label={playing ? `Pause ${title}` : `Play ${title}`}
          className="flex min-h-12 min-w-12 items-center justify-center rounded-lg border border-slate-700 px-3 text-sm font-bold text-white disabled:opacity-40"
        >
          {playing ? "Pause" : "Play"}
        </button>
        <input
          type="range"
          min={timelineStart}
          max={seekEnd}
          step="0.1"
          value={Math.max(timelineStart, Math.min(seekEnd, currentTime))}
          onChange={(event) => seek(Number(event.target.value))}
          onPointerDown={() => { seekingRef.current = true; }}
          onPointerUp={() => { seekingRef.current = false; }}
          onPointerCancel={() => { seekingRef.current = false; }}
          onKeyDown={() => { seekingRef.current = true; }}
          onKeyUp={() => { seekingRef.current = false; }}
          onBlur={() => { seekingRef.current = false; }}
          disabled={!ready}
          className="min-h-12 min-w-0 flex-1 accent-cyan-400 disabled:opacity-40"
          aria-label={`Seek ${title}`}
        />
        <span className="min-w-[5.5rem] text-right text-xs tabular-nums text-slate-300">
          {formatTime(Math.max(0, currentTime - timelineStart))} / {formatTime(Math.max(0, timelineEnd - timelineStart))}
        </span>
      </div>
      {editing && (onSetStart || onSetEnd) && (
        <div
          className={`mx-auto mt-2 flex w-full max-w-5xl flex-wrap gap-2 ${
            isFullscreen ? "absolute left-1/2 z-[101] w-full max-w-none -translate-x-1/2 px-3 lg:px-6" : ""
          }`}
          style={isFullscreen
            ? {
              width: "min(100dvw, 177.7778dvh)",
              bottom: "calc(4.5rem + env(safe-area-inset-bottom))",
            }
            : undefined}
        >
          {onSetStart && (
            <button
              type="button"
              onClick={() => onSetStart(currentTime)}
              disabled={!ready}
              className="min-h-12 rounded-lg border border-amber-800 px-4 text-sm font-semibold text-amber-200 disabled:opacity-40"
            >
              Set sermon start here ({formatTime(currentTime)})
            </button>
          )}
          {onSetEnd && (
            <button
              type="button"
              onClick={() => onSetEnd(currentTime)}
              disabled={!ready}
              className="min-h-12 rounded-lg border border-amber-800 px-4 text-sm font-semibold text-amber-200 disabled:opacity-40"
            >
              Set sermon end here ({formatTime(currentTime)})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}
