import { AudioPreset, ThemePreset, VideoFilters, VideoPreset } from '../types';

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

export function formatDurationHuman(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0m';
  const totalMins = Math.round(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return `${Math.max(1, mins)}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`;
}

export function formatResolutionBadge(width?: number, height?: number): string | null {
  if (!width || !height) return null;
  const maxDim = Math.max(width, height);
  if (maxDim >= 3800) return '4K UHD';
  if (maxDim >= 2500) return '1440p';
  if (maxDim >= 1880) return '1080p';
  if (maxDim >= 1240) return '720p';
  return `${height}p`;
}

export function formatRelativeDate(timestamp?: number): string {
  if (!timestamp) return '';
  const diffMs = Date.now() - timestamp;
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 2) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function getThumbUrl(port: number, thumbPath?: string): string | undefined {
  if (!port || !thumbPath) return undefined;
  return `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(thumbPath)}`;
}

export function getScrubFrameUrl(
  port: number,
  filePath: string,
  seconds: number
): string | undefined {
  if (!port || !filePath) return undefined;
  const bucket = Math.max(0, Math.round(seconds / 2) * 2);
  return `http://127.0.0.1:${port}/frame?path=${encodeURIComponent(filePath)}&t=${bucket}`;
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

export function getMatteUrl(port: number, mattePath?: string): string | undefined {
  if (!port || !mattePath) return undefined;
  return `http://127.0.0.1:${port}/matte?path=${encodeURIComponent(mattePath)}`;
}

export function getAssSubtitleUrl(
  port: number,
  opts: { videoFilePath?: string; trackIndex?: number; externalSubPath?: string | null }
): string {
  const params = new URLSearchParams();
  if (opts.externalSubPath) {
    params.set('externalPath', opts.externalSubPath);
  } else {
    if (opts.videoFilePath) params.set('path', opts.videoFilePath);
    params.set('track', String(opts.trackIndex ?? 0));
  }
  return `http://127.0.0.1:${port}/ass-sub?${params.toString()}`;
}

export function getMkvFontsUrl(port: number, videoFilePath: string): string {
  return `http://127.0.0.1:${port}/mkv-fonts?path=${encodeURIComponent(videoFilePath)}`;
}

export const THEME_PRESETS: Array<{
  id: ThemePreset;
  name: string;
  desc: string;
  swatch: string;
  bg: string;
}> = [
  {
    id: 'ember',
    name: 'Ember Obsidian',
    desc: 'Signature volcanic orange on warm obsidian',
    swatch: '#f95d16',
    bg: '#110f13',
  },
  {
    id: 'gold',
    name: 'Cinema Gold',
    desc: 'IMAX champagne gold on velvet charcoal',
    swatch: '#e29c18',
    bg: '#12100e',
  },
  {
    id: 'crimson',
    name: 'Sakura Crimson',
    desc: 'Anime crimson rose on midnight ink',
    swatch: '#e82d63',
    bg: '#120e14',
  },
  {
    id: 'cyan',
    name: 'Cyber Cyan',
    desc: 'Neon cyan accent on deep abyssal slate',
    swatch: '#06b6d4',
    bg: '#0c1116',
  },
  {
    id: 'oled',
    name: 'Pure OLED',
    desc: 'True pitch-black canvas for OLED panels',
    swatch: '#fb803c',
    bg: '#000000',
  },
];

export const AUDIO_BANDS = [
  { freq: 60, label: '60Hz' },
  { freq: 170, label: '170Hz' },
  { freq: 400, label: '400Hz' },
  { freq: 1000, label: '1kHz' },
  { freq: 3000, label: '3kHz' },
  { freq: 10000, label: '10kHz' },
];

export const AUDIO_PRESET_GAINS: Record<
  AudioPreset,
  { label: string; desc: string; gains: number[]; compress?: boolean }
> = {
  flat: { label: 'Flat', desc: 'Original untouched mix', gains: [0, 0, 0, 0, 0, 0] },
  cinema: { label: 'Anime / Cinema', desc: 'Rich sub-bass & crisp sparkles', gains: [4, 2, -1, 1, 3, 4] },
  vocal: { label: 'Vocal Clarity', desc: 'Crystal-clear dialogue & voices', gains: [-2, -1, 2, 5, 4, 1] },
  bass: { label: 'Bass Punch', desc: 'Deep action impacts & OST', gains: [7, 5, 2, 0, 1, 2] },
  night: {
    label: 'Night Mode',
    desc: 'Dynamic compression for quiet nights',
    gains: [-3, -1, 2, 4, 2, -2],
    compress: true,
  },
};

export const VIDEO_PRESET_FILTERS: Record<
  VideoPreset,
  { label: string; desc: string; filters: VideoFilters }
> = {
  original: {
    label: 'Original',
    desc: 'Bit-accurate source colors',
    filters: { brightness: 100, contrast: 100, saturate: 100, hue: 0, warmth: 0, sharpen: 0 },
  },
  'anime-vivid': {
    label: 'Anime Vivid',
    desc: 'Punchy cel colors & crisp line contrast',
    filters: { brightness: 102, contrast: 109, saturate: 122, hue: 0, warmth: 0, sharpen: 25 },
  },
  cinema: {
    label: 'Cinema Film',
    desc: 'Filmic contrast with warm shadows',
    filters: { brightness: 98, contrast: 112, saturate: 106, hue: 0, warmth: 8, sharpen: 10 },
  },
  oled: {
    label: 'OLED Deep',
    desc: 'Inky blacks & luminous highlights',
    filters: { brightness: 96, contrast: 118, saturate: 112, hue: 0, warmth: 0, sharpen: 15 },
  },
  night: {
    label: 'Night Comfort',
    desc: 'Warm eye-care amber tint',
    filters: { brightness: 92, contrast: 96, saturate: 94, hue: 0, warmth: 24, sharpen: 0 },
  },
  hdr: {
    label: 'HDR Pop',
    desc: 'Maximum dynamic brightness & pop',
    filters: { brightness: 106, contrast: 116, saturate: 128, hue: 0, warmth: 0, sharpen: 35 },
  },
};

export function buildVideoFilterCss(f: VideoFilters): string {
  const parts: string[] = [];
  if (f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  const effectiveContrast = f.contrast + Math.round((f.sharpen || 0) * 0.22);
  if (effectiveContrast !== 100) parts.push(`contrast(${effectiveContrast}%)`);
  if (f.saturate !== 100) parts.push(`saturate(${f.saturate}%)`);
  if (f.hue !== 0) parts.push(`hue-rotate(${f.hue}deg)`);
  if (f.warmth > 0) parts.push(`sepia(${f.warmth}%)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}
