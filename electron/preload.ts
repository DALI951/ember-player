import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  FolderScanResult,
  IntroSegment,
  LibraryData,
  MediaInfo,
  RelocateResult,
  Series,
  SeriesFileHealth,
  TaskProgress,
  UpdateInfo,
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
  createSeries: (payload) => ipcRenderer.invoke('library:create-series', payload),
  addEpisodes: (seriesId, filePaths, files, rootFolder) =>
    ipcRenderer.invoke('library:add-episodes', { seriesId, filePaths, files, rootFolder }),
  relocateSeries: (seriesId, includeNewFiles) =>
    ipcRenderer.invoke('library:relocate-series', { seriesId, includeNewFiles }),
  rescanSeriesFolder: (seriesId) => ipcRenderer.invoke('library:rescan-folder', seriesId),
  deleteSeries: (seriesId) => ipcRenderer.invoke('library:delete-series', seriesId),
  renameSeries: (seriesId, title, type) =>
    ipcRenderer.invoke('library:rename-series', { seriesId, title, type }),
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
  detectWatermarks: (filePaths) => ipcRenderer.invoke('watermark:detect', filePaths),
  detectEpisodeWatermarks: (seriesId, episodeId) =>
    ipcRenderer.invoke('watermark:detect-episode', { seriesId, episodeId }),
  updateWatermarks: (seriesId, watermarks, enabled, mode) =>
    ipcRenderer.invoke('watermark:update', { seriesId, watermarks, enabled, mode }),
  updateEpisodeWatermarks: (seriesId, episodeId, watermarks) =>
    ipcRenderer.invoke('watermark:update-episode', { seriesId, episodeId, watermarks }),
  exportCleanVideo: (payload) => ipcRenderer.invoke('watermark:export', payload),
  cinemaCleanEpisode: (seriesId, episodeId, replaceOriginal = true) =>
    ipcRenderer.invoke('watermark:cinema-clean-episode', {
      seriesId,
      episodeId,
      replaceOriginal,
    }),
  cinemaCleanSeries: (seriesId, replaceOriginal = true, forceReclean = false) =>
    ipcRenderer.invoke('watermark:cinema-clean-series', {
      seriesId,
      replaceOriginal,
      forceReclean,
    }),
  cancelCinemaClean: () => ipcRenderer.invoke('watermark:cancel-clean'),
  getGpuInfo: () => ipcRenderer.invoke('gpu:get-info'),
  scanSeriesIntros: (seriesId) => ipcRenderer.invoke('intro:scan-series', seriesId),
  updateEpisodeIntro: (seriesId, episodeId, intro) =>
    ipcRenderer.invoke('intro:update-episode', { seriesId, episodeId, intro }),
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadAndInstallUpdate: (downloadUrl, assetName) =>
    ipcRenderer.invoke('updater:download-install', { downloadUrl, assetName }),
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
};

contextBridge.exposeInMainWorld('emberAPI', api);
