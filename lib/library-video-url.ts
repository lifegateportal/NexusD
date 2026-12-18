export function libraryVideoHref({
  videoId,
  startSeconds,
  endSeconds,
}: {
  videoId: string;
  startSeconds?: number;
  endSeconds?: number;
}): string {
  const query = new URLSearchParams();
  if (startSeconds !== undefined && Number.isFinite(startSeconds) && startSeconds >= 0) {
    query.set("start", String(startSeconds));
  }
  if (endSeconds !== undefined && Number.isFinite(endSeconds) && endSeconds >= 0) {
    query.set("end", String(endSeconds));
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return `/library/videos/${encodeURIComponent(videoId)}${suffix}`;
}
