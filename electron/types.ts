export interface WatermarkRegion {
  id: string;
  /** Normalized 0..1 coordinates relative to video dimensions */
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
  source: 'ai' | 'manual';
  confidence?: number;
}

export interface IntroSegment {
  start: number;
  end: number;
  confidence: number;
  source: 'auto' | 'manual';
}

export interface AudioTrack {
  index: number;
  streamIndex: number;
  language: string;
  title: string;
  codec: string;
}

export interface SubtitleTrack {
  index: number;
  streamIndex: number;
  language: string;
  title: string;
  codec: string;
  isText: boolean;
}

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioTracks: AudioTrack[];
  subtitleTracks: SubtitleTrack[];
  needsRemux: boolean;
  needsVideoTranscode: boolean;
}

export interface Episode {
  id: string;
  title: string;
  filePath: string;
  episodeNumber: number;
  duration: number;
  width: number;
  height: number;
  thumbnailPath?: string;
  lastPosition: number;
  watched: boolean;
  intro?: IntroSegment;
  watermarkOverride?: WatermarkRegion[];
}

export type WatermarkMode = 'inpaint' | 'blur' | 'patch';

export interface Series {
  id: string;
  title: string;
  type: 'anime' | 'series';
  coverPath?: string;
  createdAt: number;
  updatedAt: number;
  lastWatchedEpisodeId?: string;
  episodes: Episode[];
  watermarks: WatermarkRegion[];
  watermarkRemovalEnabled: boolean;
  watermarkMode: WatermarkMode;
  introScannedAt?: number;
}

export interface AppSettings {
  seekSeconds: number;
  introSkipMode: 'auto' | 'button' | 'off';
  autoPlayNext: boolean;
  defaultVolume: number;
  watermarkDefaultMode: WatermarkMode;
  introScanMaxMinutes: number;
}

export interface LibraryData {
  series: Series[];
  settings: AppSettings;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl?: string;
  assetName?: string;
  releaseNotes?: string;
}

export interface TaskProgress {
  taskId: string;
  type: 'watermark-detect' | 'intro-scan' | 'export' | 'update-download';
  status: 'running' | 'done' | 'error';
  progress: number; // 0..100
  message: string;
}
