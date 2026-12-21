export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getThumbUrl(port: number, thumbPath?: string): string | undefined {
  if (!port || !thumbPath) return undefined;
  return `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(thumbPath)}`;
}

export function getDirectVideoUrl(port: number, filePath: string): string {
  return `http://127.0.0.1:${port}/video?path=${encodeURIComponent(filePath)}`;
}

export function getStreamVideoUrl(
  port: number,
  filePath: string,
  startSeconds: number,
  audioTrack: number,
  transcodeVideo: boolean
): string {
  const params = new URLSearchParams({
    path: filePath,
    start: startSeconds.toFixed(2),
    audioTrack: String(audioTrack),
    transcode: transcodeVideo ? '1' : '0',
  });
  return `http://127.0.0.1:${port}/stream?${params.toString()}`;
}

export function getSubtitleUrl(
  port: number,
  filePath: string,
  trackIndex: number,
  offsetSeconds = 0
): string {
  const params = new URLSearchParams({
    path: filePath,
    track: String(trackIndex),
    offset: offsetSeconds.toFixed(2),
  });
  return `http://127.0.0.1:${port}/subtitles?${params.toString()}`;
}

export function getExternalSubtitleUrl(port: number, filePath: string): string {
  return `http://127.0.0.1:${port}/external-sub?path=${encodeURIComponent(filePath)}`;
}
