export interface WatermarkMatteSignaturePoint {
  u: number;
  v: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface WatermarkMatteInfo {
  mattePath: string;
  pgmMaskPath?: string;
  width: number;
  height: number;
  coverageRatio: number;
  translucentRatio: number;
  opaqueRatio: number;
  calibratedAt: number;
  sampleCount: number;
  elapsedMs: number;
  sigPoints?: WatermarkMatteSignaturePoint[];
}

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
  matte?: WatermarkMatteInfo;
}

export interface IntroSegment {
  start: number;
  end: number;
  confidence: number;
  source: 'auto' | 'manual';
  label?: string;
}

export interface SceneBookmark {
  id: string;
  time: number;
  label: string;
  createdAt: number;
  thumbDataUrl?: string;
}

export interface AudioTrack {
  index: number;
  streamIndex: number;
  language: string;
  title: string;
  codec: string;
  channels?: number;
}

export interface SubtitleTrack {
  index: number;
  streamIndex: number;
  language: string;
  title: string;
  codec: string;
  isText: boolean;
}

export interface SidecarSubtitle {
  filePath: string;
  label: string;
  ext: string;
}

export interface MediaChapter {
  index: number;
  start: number;
  end: number;
  title: string;
}

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  fileSize?: number;
  bitrate?: number;
  fps?: number;
  audioTracks: AudioTrack[];
  subtitleTracks: SubtitleTrack[];
  chapters: MediaChapter[];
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
  videoCodec?: string;
  fileSize?: number;
  thumbnailPath?: string;
  lastPosition: number;
  watched: boolean;
  watchedAt?: number;
  intro?: IntroSegment;
  outro?: IntroSegment;
  bookmarks?: SceneBookmark[];
  watermarkOverride?: WatermarkRegion[];
  watermarkCleaned?: boolean;
  originalFilePath?: string;
  addedAt?: number;
  officialTitle?: string;
  synopsis?: string;
  airDate?: string;
  communityScore?: number;
  canonStatus?: 'canon' | 'mixed' | 'filler' | 'recap';
  arcName?: string;
  scrobbledAnilist?: boolean;
  scrobbledMal?: boolean;
}

export type WatermarkMode = 'ghost' | 'inpaint' | 'blur' | 'patch';
export type Anime4KMode = 'off' | 'fast' | 'hq' | 'dehalo';
export type ThemePreset = 'ember' | 'gold' | 'crimson' | 'cyan' | 'oled';
export type AudioPreset = 'flat' | 'cinema' | 'vocal' | 'bass' | 'night';
export type VideoPreset = 'original' | 'anime-vivid' | 'cinema' | 'oled' | 'night' | 'hdr';

export interface FranchiseRelation {
  id: string;
  title: string;
  relationType: string;
  year?: number;
  format?: string;
  coverUrl?: string;
  anilistId?: number;
  matchedSeriesId?: string;
}

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  episodeId?: string;
  episodeNumber?: number;
  episodeTitle?: string;
}

export interface OnlineSubtitleResult {
  id: string;
  provider: string;
  fileName: string;
  language: string;
  format: string;
  downloadUrl: string;
  hearingImpaired?: boolean;
  score?: number;
  isZip?: boolean;
}

export interface TrackerConfig {
  anilistToken?: string;
  anilistUsername?: string;
  anilistUserId?: number;
  malAccessToken?: string;
  malUsername?: string;
  autoScrobble?: boolean;
  openSubtitlesApiKey?: string;
}

export interface RemoteServerStatus {
  enabled: boolean;
  port: number;
  pin: string;
  urls: string[];
  qrSvg?: string;
  connectedClients: number;
}

export interface SubtitleStyle {
  fontSize: number;
  color: string;
  bgOpacity: number;
  fontFamily: 'sans' | 'bold' | 'serif' | 'mono';
  bottomOffset: number;
}

export interface VideoFilters {
  brightness: number;
  contrast: number;
  saturate: number;
  hue: number;
  warmth: number;
  sharpen: number;
}

export interface Series {
  id: string;
  title: string;
  type: 'anime' | 'series';
  rootFolder?: string;
  coverPath?: string;
  customCoverPath?: string;
  bannerPath?: string;
  synopsis?: string;
  year?: number;
  studio?: string;
  favorite?: boolean;
  rating?: number;
  tags?: string[];
  notes?: string;
  preferredAudioLang?: string;
  preferredAudioTitle?: string;
  preferredSubLang?: string;
  preferredSubTitle?: string;
  totalWatchSeconds?: number;
  lastWatchedAt?: number;
  createdAt: number;
  updatedAt: number;
  lastWatchedEpisodeId?: string;
  episodes: Episode[];
  watermarks: WatermarkRegion[];
  watermarkRemovalEnabled: boolean;
  watermarkMode: WatermarkMode;
  introScannedAt?: number;
  outroScannedAt?: number;
  anilistId?: number;
  malId?: number;
  tvmazeId?: number;
  skipFillers?: boolean;
  spoilerShield?: boolean;
  franchiseRelations?: FranchiseRelation[];
  guideFetchedAt?: number;
}

export interface MetadataSearchResult {
  id: string;
  source: 'anilist' | 'tvmaze';
  title: string;
  subtitle?: string;
  year?: number;
  studio?: string;
  episodesCount?: number;
  score?: number;
  genres: string[];
  synopsis?: string;
  coverUrl?: string;
  bannerUrl?: string;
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

export interface WatchHistoryDay {
  date: string;
  seconds: number;
  episodesCompleted: number;
}

export interface AppSettings {
  seekSeconds: number;
  introSkipMode: 'auto' | 'button' | 'off';
  outroSkipMode: 'auto' | 'button' | 'off';
  autoPlayNext: boolean;
  upNextCountdownSeconds: number;
  defaultVolume: number;
  watermarkDefaultMode: WatermarkMode;
  introScanMaxMinutes: number;
  theme: ThemePreset;
  ambilightEnabled: boolean;
  showHoverThumbnails: boolean;
  subtitleStyle: SubtitleStyle;
  audioPreset: AudioPreset;
  audioEq: number[];
  dialogueBoost?: boolean;
  videoPreset: VideoPreset;
  videoFilters: VideoFilters;
  anime4kMode?: Anime4KMode;
  anime4kSplitCompare?: boolean;
  nativeAssEnabled?: boolean;
  tracker?: TrackerConfig;
  remoteEnabled?: boolean;
  gamepadModeEnabled?: boolean;
}

export interface LibraryData {
  series: Series[];
  settings: AppSettings;
  watchHistory?: WatchHistoryDay[];
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl?: string;
  assetName?: string;
  releaseNotes?: string;
  updateMode?: 'hot-delta' | 'full-installer';
  patchUrl?: string;
  manifestUrl?: string;
  patchSizeBytes?: number;
  changedFilesCount?: number;
  changedBytes?: number;
}

export interface IntroBlueprintInfo {
  id: number;
  label: string;
  season?: string;
  duration: number;
  matchCount: number;
  avgConfidence: number;
  locked: boolean;
  sourceEpisodeNumber: number;
}

export interface IntroEpisodeScanStatus {
  episodeId: string;
  episodeNumber: number;
  title: string;
  season?: string;
  status: 'queued' | 'fingerprinting' | 'matching' | 'matched' | 'no-intro' | 'manual' | 'error';
  intro?: IntroSegment;
  method?: 'blueprint' | 'discovery' | 'chapter' | 'manual';
  blueprintLabel?: string;
  note?: string;
}

export interface IntroScanDetails {
  seriesId: string;
  seriesTitle: string;
  scanKind?: 'intro' | 'outro';
  scopeSeason?: string;
  activeSeason?: string;
  seasonIndex: number;
  totalSeasons: number;
  phase: 'fingerprinting' | 'discovering' | 'blueprint-matching' | 'chapters' | 'done' | 'cancelled';
  startedAt: number;
  scannedCount: number;
  totalCount: number;
  detectedCount: number;
  noIntroCount: number;
  errorCount: number;
  blueprints: IntroBlueprintInfo[];
  episodes: IntroEpisodeScanStatus[];
}

export interface UpdateDownloadDetails {
  currentVersion: string;
  latestVersion: string;
  assetName: string;
  updateMode?: 'hot-delta' | 'full-installer';
  bytesDone: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  changedFilesCount?: number;
  unchangedFilesCount?: number;
  changedBytes?: number;
  stage: 'connecting' | 'downloading' | 'verifying' | 'applying' | 'launching' | 'cancelled' | 'error';
  releaseNotes?: string;
  startedAt: number;
}

export interface TaskProgress {
  taskId: string;
  type: 'watermark-detect' | 'intro-scan' | 'outro-scan' | 'export' | 'update-download' | 'batch-clean';
  status: 'running' | 'done' | 'error';
  progress: number;
  message: string;
  introDetails?: IntroScanDetails;
  updateDetails?: UpdateDownloadDetails;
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
  pickImageFile: () => Promise<string | null>;
  scanDroppedPath: (targetPath: string) => Promise<{
    kind: 'folder' | 'video' | 'subtitle' | 'image' | 'unknown';
    folderScan?: FolderScanResult;
    filePath: string;
    suggestedName?: string;
  }>;
  getPathForFile: (file: File) => string;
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
  ) => Promise<{ series: Series; addedCount: number; introsDetected?: number } | null>;
  autoSyncAllFolders: () => Promise<{
    synced: Array<{
      seriesId: string;
      seriesTitle: string;
      addedCount: number;
      introsDetected: number;
    }>;
    totalAdded: number;
    totalIntrosDetected: number;
  }>;
  searchSeriesMetadata: (
    query: string,
    type: 'anime' | 'series'
  ) => Promise<MetadataSearchResult[]>;
  applySeriesMetadata: (payload: {
    seriesId: string;
    item: Partial<MetadataSearchResult>;
    overwriteTitle?: boolean;
  }) => Promise<Series | null>;
  deleteSeries: (seriesId: string) => Promise<boolean>;
  renameSeries: (
    seriesId: string,
    title: string,
    type?: 'anime' | 'series'
  ) => Promise<Series | null>;
  updateSeriesMetadata: (
    seriesId: string,
    patch: {
      title?: string;
      type?: 'anime' | 'series';
      favorite?: boolean;
      rating?: number;
      tags?: string[];
      notes?: string;
      customCoverPath?: string | null;
      bannerPath?: string | null;
      synopsis?: string;
      year?: number | null;
      studio?: string;
      preferredAudioLang?: string | null;
      preferredAudioTitle?: string | null;
      preferredSubLang?: string | null;
      preferredSubTitle?: string | null;
      anilistId?: number | null;
      malId?: number | null;
      tvmazeId?: number | null;
      skipFillers?: boolean;
      spoilerShield?: boolean;
    }
  ) => Promise<Series | null>;
  saveSeriesCoverFromDataUrl: (
    seriesId: string,
    dataUrl: string
  ) => Promise<Series | null>;
  setEpisodeWatched: (
    seriesId: string,
    episodeId: string,
    watched: boolean
  ) => Promise<Series | null>;
  setSeriesWatched: (
    seriesId: string,
    watched: boolean,
    season?: string
  ) => Promise<Series | null>;
  addBookmark: (
    seriesId: string,
    episodeId: string,
    bookmark: { time: number; label: string; thumbDataUrl?: string }
  ) => Promise<Series | null>;
  removeBookmark: (
    seriesId: string,
    episodeId: string,
    bookmarkId: string
  ) => Promise<Series | null>;
  recordWatchTime: (
    seriesId: string,
    deltaSeconds: number,
    episodeCompleted?: boolean
  ) => Promise<WatchHistoryDay[]>;
  removeEpisode: (seriesId: string, episodeId: string) => Promise<Series | null>;
  removeMissingEpisodes: (seriesId: string, episodeIds: string[]) => Promise<Series | null>;
  updateProgress: (
    seriesId: string,
    episodeId: string,
    position: number,
    duration?: number
  ) => Promise<Series | null>;
  probeFile: (filePath: string) => Promise<MediaInfo>;
  findSidecarSubtitles: (videoPath: string) => Promise<SidecarSubtitle[]>;
  saveScreenshot: (payload: {
    dataUrl: string;
    seriesTitle: string;
    episodeNumber: number;
    timeSeconds: number;
  }) => Promise<{ filePath: string }>;
  revealPath: (targetPath: string) => Promise<boolean>;
  updateWatermarks: (
    seriesId: string,
    watermarks: WatermarkRegion[],
    enabled?: boolean,
    mode?: WatermarkMode,
    clearEpisodeId?: string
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
    replaceOriginal?: boolean,
    regions?: WatermarkRegion[]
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
  ghostEraseSeries: (
    seriesId: string,
    regions?: WatermarkRegion[]
  ) => Promise<{
    series?: Series;
    count?: number;
    autoDetected?: boolean;
    elapsedMs?: number;
    cancelled?: boolean;
    busy?: boolean;
  } | null>;
  searchOnlineSubtitles: (payload: {
    filePath?: string;
    seriesTitle: string;
    episodeNumber?: number;
    season?: string;
    language?: string;
  }) => Promise<OnlineSubtitleResult[]>;
  downloadOnlineSubtitle: (payload: {
    result: OnlineSubtitleResult;
    videoFilePath: string;
  }) => Promise<{ filePath: string }>;
  searchDialogueInEpisode: (payload: {
    videoFilePath: string;
    query: string;
    trackIndex?: number;
    externalSubPath?: string | null;
  }) => Promise<SubtitleCue[]>;
  searchDialogueInSeries: (seriesId: string, query: string) => Promise<SubtitleCue[]>;
  verifyAniListToken: (
    token: string
  ) => Promise<{ viewer: { id: number; name: string }; settings: AppSettings }>;
  verifyMalToken: (
    token: string
  ) => Promise<{ user: { name: string }; settings: AppSettings }>;
  disconnectTracker: (provider: 'anilist' | 'mal') => Promise<AppSettings>;
  scrobbleEpisode: (payload: {
    seriesId: string;
    episodeId: string;
    overrideEpisodeNumber?: number;
  }) => Promise<{
    syncedAnilist: boolean;
    syncedMal: boolean;
    previousAnilistProgress?: number;
    message: string;
    series?: Series;
  }>;
  openExternalUrl: (url: string) => Promise<void>;
  fetchSeriesEpisodeGuide: (seriesId: string) => Promise<{
    series: Series;
    enrichedCount: number;
    fillerCount: number;
    relationsCount: number;
  } | null>;
  setEpisodeCanonStatus: (
    seriesId: string,
    episodeId: string,
    canonStatus: Episode['canonStatus']
  ) => Promise<Series | null>;
  getPhoneRemoteStatus: () => Promise<RemoteServerStatus>;
  setPhoneRemoteEnabled: (enabled: boolean) => Promise<RemoteServerStatus>;
  getGpuInfo: () => Promise<{ label: string; encoder: string; isGpu: boolean }>;
  scanSeriesIntros: (seriesId: string, season?: string) => Promise<Series | null>;
  scanSeriesOutros: (seriesId: string, season?: string) => Promise<Series | null>;
  cancelIntroScan: () => Promise<boolean>;
  updateEpisodeIntro: (
    seriesId: string,
    episodeId: string,
    intro?: IntroSegment
  ) => Promise<Series | null>;
  updateEpisodeOutro: (
    seriesId: string,
    episodeId: string,
    outro?: IntroSegment
  ) => Promise<Series | null>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  checkForUpdates: () => Promise<UpdateInfo>;
  downloadAndInstallUpdate: (
    downloadUrl: string,
    assetName?: string,
    latestVersion?: string,
    releaseNotes?: string,
    updateMode?: 'hot-delta' | 'full-installer',
    patchUrl?: string,
    manifestUrl?: string
  ) => Promise<void>;
  cancelUpdateDownload: () => Promise<boolean>;
  onTaskProgress: (cb: (progress: TaskProgress) => void) => () => void;
  onFullscreenChange: (cb: (isFullscreen: boolean) => void) => () => void;
  windowMinimize: () => void;
  windowMaximize: () => void;
  windowClose: () => void;
  toggleFullscreen: () => Promise<boolean>;
  setAlwaysOnTop: (flag: boolean) => Promise<boolean>;
  isAlwaysOnTop: () => Promise<boolean>;
  argonNotifyReady: () => void;
  argonReportState: (state: {
    view: {
      kind: string;
      section?: string;
      seriesId?: string;
      seriesTitle?: string;
      episodeId?: string;
      episodeNumber?: number;
      episodeTitle?: string;
      filePath?: string;
    };
    playback?: {
      playing: boolean;
      currentTime: number;
      duration: number;
      volume: number;
      muted: boolean;
      playbackRate: number;
      isFullscreen: boolean;
      hasIntro: boolean;
      hasOutro?: boolean;
      aspectMode?: string;
      videoZoom?: number;
      flipH?: boolean;
      rotateDeg?: number;
      loopA?: number | null;
      loopB?: number | null;
      sleepTimerEndsAt?: number | null;
      sleepOnEpEnd?: boolean;
      selectedAudioTrack?: number;
      selectedSubTrack?: number | 'external' | -1;
      externalSubPath?: string | null;
      subDelayMs?: number;
      audioPreset?: string;
      videoPreset?: string;
      activePanel?: string | null;
      showStatsHud?: boolean;
    };
  }) => void;
  onArgonUiCommand: (
    cb: (req: {
      requestId: string;
      action: string;
      payload: Record<string, unknown>;
    }) => void
  ) => () => void;
  argonRespondUiCommand: (
    requestId: string,
    result: {
      ok: boolean;
      message?: string;
      data?: Record<string, unknown>;
      error?: string;
      statusCode?: number;
    }
  ) => void;
  onArgonLibraryChanged: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    emberAPI: EmberAPI;
  }
}
