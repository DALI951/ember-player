import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  AppSettings,
  Episode,
  FolderScanResult,
  IntroSegment,
  LibraryData,
  MediaInfo,
  MetadataSearchResult,
  OnlineSubtitleResult,
  RelocateResult,
  RemoteServerStatus,
  Series,
  SeriesFileHealth,
  SidecarSubtitle,
  SubtitleCue,
  TaskProgress,
  UpdateInfo,
  WatchHistoryDay,
  WatermarkMode,
  WatermarkRegion,
} from './types';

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

const api: EmberAPI = {
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  getServerPort: () => ipcRenderer.invoke('media:get-port'),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  checkLibraryHealth: () => ipcRenderer.invoke('library:check-health'),
  getBackupInfo: () => ipcRenderer.invoke('library:backup-info'),
  exportLibraryBackup: () => ipcRenderer.invoke('library:export-backup'),
  importLibraryBackup: () => ipcRenderer.invoke('library:import-backup'),
  pickVideoFiles: () => ipcRenderer.invoke('dialog:pick-videos'),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  pickSubtitleFile: () => ipcRenderer.invoke('dialog:pick-subtitle'),
  pickImageFile: () => ipcRenderer.invoke('dialog:pick-image'),
  scanDroppedPath: (targetPath) => ipcRenderer.invoke('folder:scan-path', targetPath),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return (file as any)?.path || '';
    }
  },
  createSeries: (payload) => ipcRenderer.invoke('library:create-series', payload),
  addEpisodes: (seriesId, filePaths, files, rootFolder) =>
    ipcRenderer.invoke('library:add-episodes', { seriesId, filePaths, files, rootFolder }),
  relocateSeries: (seriesId, includeNewFiles) =>
    ipcRenderer.invoke('library:relocate-series', { seriesId, includeNewFiles }),
  rescanSeriesFolder: (seriesId) => ipcRenderer.invoke('library:rescan-folder', seriesId),
  autoSyncAllFolders: () => ipcRenderer.invoke('library:auto-sync-folders'),
  searchSeriesMetadata: (query, type) =>
    ipcRenderer.invoke('metadata:search', { query, type }),
  applySeriesMetadata: (payload) => ipcRenderer.invoke('metadata:apply', payload),
  deleteSeries: (seriesId) => ipcRenderer.invoke('library:delete-series', seriesId),
  renameSeries: (seriesId, title, type) =>
    ipcRenderer.invoke('library:rename-series', { seriesId, title, type }),
  updateSeriesMetadata: (seriesId, patch) =>
    ipcRenderer.invoke('library:update-meta', { seriesId, patch }),
  saveSeriesCoverFromDataUrl: (seriesId, dataUrl) =>
    ipcRenderer.invoke('media:save-cover-dataurl', { seriesId, dataUrl }),
  setEpisodeWatched: (seriesId, episodeId, watched) =>
    ipcRenderer.invoke('library:set-episode-watched', { seriesId, episodeId, watched }),
  setSeriesWatched: (seriesId, watched, season) =>
    ipcRenderer.invoke('library:set-series-watched', { seriesId, watched, season }),
  addBookmark: (seriesId, episodeId, bookmark) =>
    ipcRenderer.invoke('library:add-bookmark', { seriesId, episodeId, bookmark }),
  removeBookmark: (seriesId, episodeId, bookmarkId) =>
    ipcRenderer.invoke('library:remove-bookmark', { seriesId, episodeId, bookmarkId }),
  recordWatchTime: (seriesId, deltaSeconds, episodeCompleted = false) =>
    ipcRenderer.invoke('library:record-watch-time', {
      seriesId,
      deltaSeconds,
      episodeCompleted,
    }),
  removeEpisode: (seriesId, episodeId) =>
    ipcRenderer.invoke('library:remove-episode', { seriesId, episodeId }),
  removeMissingEpisodes: (seriesId, episodeIds) =>
    ipcRenderer.invoke('library:remove-missing', { seriesId, episodeIds }),
  updateProgress: (seriesId, episodeId, position, duration) =>
    ipcRenderer.invoke('library:update-progress', {
      seriesId,
      episodeId,
      position,
      duration,
    }),
  probeFile: (filePath) => ipcRenderer.invoke('media:probe', filePath),
  findSidecarSubtitles: (videoPath) =>
    ipcRenderer.invoke('media:find-sidecar-subs', videoPath),
  saveScreenshot: (payload) => ipcRenderer.invoke('media:save-screenshot', payload),
  revealPath: (targetPath) => ipcRenderer.invoke('shell:reveal-path', targetPath),
  updateWatermarks: (seriesId, watermarks, enabled, mode, clearEpisodeId) =>
    ipcRenderer.invoke('watermark:update', {
      seriesId,
      watermarks,
      enabled,
      mode,
      clearEpisodeId,
    }),
  updateEpisodeWatermarks: (seriesId, episodeId, watermarks) =>
    ipcRenderer.invoke('watermark:update-episode', { seriesId, episodeId, watermarks }),
  exportCleanVideo: (payload) => ipcRenderer.invoke('watermark:export', payload),
  cinemaCleanEpisode: (seriesId, episodeId, replaceOriginal = true, regions) =>
    ipcRenderer.invoke('watermark:cinema-clean-episode', {
      seriesId,
      episodeId,
      replaceOriginal,
      regions,
    }),
  cinemaCleanSeries: (seriesId, replaceOriginal = true, forceReclean = false) =>
    ipcRenderer.invoke('watermark:cinema-clean-series', {
      seriesId,
      replaceOriginal,
      forceReclean,
    }),
  cancelCinemaClean: () => ipcRenderer.invoke('watermark:cancel-clean'),
  ghostEraseSeries: (seriesId, regions) =>
    ipcRenderer.invoke('watermark:ghost-erase-series', { seriesId, regions }),
  searchOnlineSubtitles: (payload) => ipcRenderer.invoke('subs:search-online', payload),
  downloadOnlineSubtitle: (payload) => ipcRenderer.invoke('subs:download-online', payload),
  searchDialogueInEpisode: (payload) => ipcRenderer.invoke('subs:search-episode', payload),
  searchDialogueInSeries: (seriesId, query) =>
    ipcRenderer.invoke('subs:search-series', { seriesId, query }),
  verifyAniListToken: (token) => ipcRenderer.invoke('tracker:verify-anilist', token),
  verifyMalToken: (token) => ipcRenderer.invoke('tracker:verify-mal', token),
  disconnectTracker: (provider) => ipcRenderer.invoke('tracker:disconnect', provider),
  scrobbleEpisode: (payload) => ipcRenderer.invoke('tracker:scrobble-episode', payload),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:open-external', url),
  fetchSeriesEpisodeGuide: (seriesId) => ipcRenderer.invoke('guide:fetch-series', seriesId),
  setEpisodeCanonStatus: (seriesId, episodeId, canonStatus) =>
    ipcRenderer.invoke('guide:set-episode-canon', { seriesId, episodeId, canonStatus }),
  getPhoneRemoteStatus: () => ipcRenderer.invoke('remote:get-status'),
  setPhoneRemoteEnabled: (enabled) => ipcRenderer.invoke('remote:set-enabled', enabled),
  getGpuInfo: () => ipcRenderer.invoke('gpu:get-info'),
  scanSeriesIntros: (seriesId, season) =>
    ipcRenderer.invoke('intro:scan-series', { seriesId, season }),
  scanSeriesOutros: (seriesId, season) =>
    ipcRenderer.invoke('intro:scan-outros', { seriesId, season }),
  cancelIntroScan: () => ipcRenderer.invoke('intro:cancel-scan'),
  updateEpisodeIntro: (seriesId, episodeId, intro) =>
    ipcRenderer.invoke('intro:update-episode', { seriesId, episodeId, intro }),
  updateEpisodeOutro: (seriesId, episodeId, outro) =>
    ipcRenderer.invoke('intro:update-episode-outro', { seriesId, episodeId, outro }),
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadAndInstallUpdate: (
    downloadUrl,
    assetName,
    latestVersion,
    releaseNotes,
    updateMode,
    patchUrl,
    manifestUrl
  ) =>
    ipcRenderer.invoke('updater:download-install', {
      downloadUrl,
      assetName,
      latestVersion,
      releaseNotes,
      updateMode,
      patchUrl,
      manifestUrl,
    }),
  cancelUpdateDownload: () => ipcRenderer.invoke('updater:cancel-download'),
  onTaskProgress: (cb) => {
    const listener = (_: unknown, payload: TaskProgress) => cb(payload);
    ipcRenderer.on('task:progress', listener);
    return () => ipcRenderer.removeListener('task:progress', listener);
  },
  onFullscreenChange: (cb) => {
    const listener = (_: unknown, isFs: boolean) => cb(isFs);
    ipcRenderer.on('window:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('window:fullscreen-changed', listener);
  },
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximize: () => ipcRenderer.send('window:maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('window:set-always-on-top', flag),
  isAlwaysOnTop: () => ipcRenderer.invoke('window:is-always-on-top'),
  argonNotifyReady: () => ipcRenderer.send('argon:renderer-ready'),
  argonReportState: (state) => ipcRenderer.send('argon:state-update', state),
  onArgonUiCommand: (cb) => {
    const listener = (
      _: unknown,
      req: { requestId: string; action: string; payload: Record<string, unknown> }
    ) => cb(req);
    ipcRenderer.on('argon:ui-command', listener);
    return () => ipcRenderer.removeListener('argon:ui-command', listener);
  },
  argonRespondUiCommand: (requestId, result) => {
    ipcRenderer.send(`argon:ui-command-result:${requestId}`, result);
  },
  onArgonLibraryChanged: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('argon:library-changed', listener);
    return () => ipcRenderer.removeListener('argon:library-changed', listener);
  },
};

contextBridge.exposeInMainWorld('emberAPI', api);
