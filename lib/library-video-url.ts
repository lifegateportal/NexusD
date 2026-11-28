export function libraryVideoHref({
  videoId,
  startSeconds,
  endSeconds,
}: {
  videoId: string;
  startSeconds?: number;
  endSeconds?: number;
}): string {
  const query = new URLSearchParams({ video: videoId });
  if (startSeconds !== undefined && Number.isFinite(startSeconds) && startSeconds >= 0) {
    query.set("start", String(startSeconds));
  }
  if (endSeconds !== undefined && Number.isFinite(endSeconds) && endSeconds >= 0) {
    query.set("end", String(endSeconds));
  }
  return `/library/videos?${query.toString()}`;
}
