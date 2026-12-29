export interface WatermarkMatteSignaturePoint {
  u: number;
  v: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface WatermarkMatteInfo {
  /** Absolute path to lossless RGBA PNG matte (RGB = alpha*W additive floor, A = exact per-pixel alpha 0..255) */
  mattePath: string;
  /** Optional tight pixel-accurate PGM mask for FFmpeg removelogo export */
  pgmMaskPath?: string;
  width: number;
  height: number;
  /** Normalized 0..1 fraction of pixels inside box belonging to the logo */
  coverageRatio: number;
  /** Fraction of logo pixels that are translucent (exact mathematical inverse-alpha restoration) */
  translucentRatio: number;
  /** Fraction of logo pixels that are solid opaque (thin-stroke GPU harmonic + temporal recovery) */
  opaqueRatio: number;
  calibratedAt: number;
  sampleCount: number;
  elapsedMs: number;
  /** Reference points for real-time presence auto-gating (auto-off when logo fades out in OP/ED) */
  sigPoints?: WatermarkMatteSignaturePoint[];
}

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
  /** Optional temporal bounds (seconds) for moving or temporary watermarks */
  startTime?: number;
  endTime?: number;
  /** Optional path to exact pixel-level PGM mask for cinema removelogo cleaning */
  maskPath?: string;
  /** Calibrated multi-frame exact inverse-alpha matte for invisible real-time Ghost Erase */
  matte?: WatermarkMatteInfo;
}

export interface IntroSegment {
  start: number;
  end: number;
  confidence: number;
  source: 'auto' | 'manual';
  /** Optional detected intro group label (e.g. "OP 1", "OP 2", "Chapter") */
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
  /** v2.6.0 Episode Guide & Arc / Filler / Spoiler Shield fields */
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
  relationType: string; // PREQUEL, SEQUEL, SIDE_STORY, MOVIE, OVA, PARENT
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
  fontSize: number; // 70..180 (%)
  color: string;
  bgOpacity: number; // 0..0.95
  fontFamily: 'sans' | 'bold' | 'serif' | 'mono';
  bottomOffset: number; // 2..22 (%)
}

export interface VideoFilters {
  brightness: number; // 50..160
  contrast: number; // 50..160
  saturate: number; // 0..200
  hue: number; // -180..180
  warmth: number; // 0..60 (sepia warmth)
  sharpen: number; // 0..100 (crispness boost)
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
  rating?: number; // 1..5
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
  /** v2.6.0 Tracker IDs, Filler Skip, Anti-Spoiler & Franchise Timeline */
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
  score?: number; // 0..100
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
  date: string; // YYYY-MM-DD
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
  audioEq: number[]; // 6 bands: 60, 170, 400, 1k, 3k, 10k Hz (-12..+12 dB)
  dialogueBoost?: boolean;
  videoPreset: VideoPreset;
  videoFilters: VideoFilters;
  /** v2.6.0 Visual, Subtitle, Tracker, Remote & TV Gamepad Settings */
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
  locked: boolean; // true once confirmed in >= 5 episodes (Fast Blueprint Mode)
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
  progress: number; // 0..100
  message: string;
  introDetails?: IntroScanDetails;
  updateDetails?: UpdateDownloadDetails;
}
