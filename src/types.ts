export interface WatermarkRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
  source: 'ai' | 'manual';
  confidence?: number;
  startTime?: number;
  endTime?: number;
  maskPath?: string;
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
  season?: string;
  relativePath?: string;
  duration: number;
  width: number;
  height: number;
  thumbnailPath?: string;
  lastPosition: number;
  watched: boolean;
  intro?: IntroSegment;
  watermarkOverride?: WatermarkRegion[];
  watermarkCleaned?: boolean;
  originalFilePath?: string;
}

export type WatermarkMode = 'inpaint' | 'blur' | 'patch';

export interface Series {
  id: string;
  title: string;
  type: 'anime' | 'series';
  rootFolder?: string;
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

export interface SeriesFileHealth {
  seriesId: string;
  total: number;
  missingCount: number;
  missingEpisodeIds: string[];
}

export interface FolderScanResult {
  folderPath: string;
  suggestedName: string;
  files: Array<{
    filePath: string;
    relativePath: string;
    season?: string;
  }>;
  seasons: string[];
}

export interface RelocateResult {
  series: Series;
  relocatedCount: number;
  stillMissingCount: number;
  addedCount: number;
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
  type: 'watermark-detect' | 'intro-scan' | 'export' | 'update-download' | 'batch-clean';
  status: 'running' | 'done' | 'error';
  progress: number;
  message: string;
}

export interface EmberAPI {
  getAppVersion: () => Promise<string>;
  getServerPort: () => Promise<number>;
  getLibrary: () => Promise<LibraryData>;
  checkLibraryHealth: () => Promise<Record<string, SeriesFileHealth>>;
  getBackupInfo: () => Promise<{ primaryPath: string; mirrorPath: string }>;
  exportLibraryBackup: () => Promise<{ canceled: boolean; filePath?: string }>;
  importLibraryBackup: () => Promise<LibraryData | null>;
  pickVideoFiles: () => Promise<{ filePaths: string[]; suggestedName: string }>;
  pickFolder: () => Promise<FolderScanResult | null>;
  pickSubtitleFile: () => Promise<string | null>;
  createSeries: (payload: {
    title: string;
    type: 'anime' | 'series';
    filePaths?: string[];
    files?: Array<{ filePath: string; relativePath?: string; season?: string }>;
    rootFolder?: string;
  }) => Promise<Series>;
  addEpisodes: (
    seriesId: string,
    filePaths?: string[],
    files?: Array<{ filePath: string; relativePath?: string; season?: string }>,
    rootFolder?: string
  ) => Promise<Series | null>;
  relocateSeries: (
    seriesId: string,
    includeNewFiles?: boolean
  ) => Promise<RelocateResult | null>;
  rescanSeriesFolder: (
    seriesId: string
  ) => Promise<{ series: Series; addedCount: number } | null>;
  deleteSeries: (seriesId: string) => Promise<boolean>;
  renameSeries: (
    seriesId: string,
    title: string,
    type?: 'anime' | 'series'
  ) => Promise<Series | null>;
  removeEpisode: (seriesId: string, episodeId: string) => Promise<Series | null>;
  removeMissingEpisodes: (seriesId: string, episodeIds: string[]) => Promise<Series | null>;
  updateProgress: (
    seriesId: string,
    episodeId: string,
    position: number,
    duration?: number
  ) => Promise<Series | null>;
  probeFile: (filePath: string) => Promise<MediaInfo>;
  detectWatermarks: (filePaths: string[]) => Promise<WatermarkRegion[]>;
  detectEpisodeWatermarks: (seriesId: string, episodeId: string) => Promise<Series | null>;
  updateWatermarks: (
    seriesId: string,
    watermarks: WatermarkRegion[],
    enabled?: boolean,
    mode?: WatermarkMode
  ) => Promise<Series | null>;
  updateEpisodeWatermarks: (
    seriesId: string,
    episodeId: string,
    watermarks?: WatermarkRegion[]
  ) => Promise<Series | null>;
  exportCleanVideo: (payload: {
    filePath: string;
    suggestedName: string;
    regions: WatermarkRegion[];
  }) => Promise<{ canceled: boolean; outputPath?: string }>;
  cinemaCleanEpisode: (
    seriesId: string,
    episodeId: string,
    replaceOriginal?: boolean
  ) => Promise<{
    series?: Series;
    detectedCount?: number;
    skippedClean?: boolean;
    cancelled?: boolean;
    busy?: boolean;
  } | null>;
  cinemaCleanSeries: (
    seriesId: string,
    replaceOriginal?: boolean,
    forceReclean?: boolean
  ) => Promise<{
    series?: Series;
    cleanedCount?: number;
    skippedCount?: number;
    failedCount?: number;
    cancelled?: boolean;
    busy?: boolean;
  } | null>;
  cancelCinemaClean: () => Promise<boolean>;
  getGpuInfo: () => Promise<{ label: string; encoder: string; isGpu: boolean }>;
  scanSeriesIntros: (seriesId: string) => Promise<Series | null>;
  updateEpisodeIntro: (
    seriesId: string,
    episodeId: string,
    intro?: IntroSegment
  ) => Promise<Series | null>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  checkForUpdates: () => Promise<UpdateInfo>;
  downloadAndInstallUpdate: (downloadUrl: string, assetName?: string) => Promise<void>;
  onTaskProgress: (cb: (progress: TaskProgress) => void) => () => void;
  onFullscreenChange: (cb: (isFullscreen: boolean) => void) => () => void;
  windowMinimize: () => void;
  windowMaximize: () => void;
  windowClose: () => void;
  toggleFullscreen: () => Promise<boolean>;
}

declare global {
  interface Window {
    emberAPI: EmberAPI;
  }
}
