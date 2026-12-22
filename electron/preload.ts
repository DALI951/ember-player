import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  IntroSegment,
  LibraryData,
  MediaInfo,
  Series,
  TaskProgress,
  UpdateInfo,
  WatermarkMode,
  WatermarkRegion,
} from './types';

export interface EmberAPI {
  getAppVersion: () => Promise<string>;
  getServerPort: () => Promise<number>;
  getLibrary: () => Promise<LibraryData>;
  pickVideoFiles: () => Promise<{ filePaths: string[]; suggestedName: string }>;
  pickSubtitleFile: () => Promise<string | null>;
  createSeries: (payload: {
    title: string;
    type: 'anime' | 'series';
    filePaths: string[];
  }) => Promise<Series>;
  addEpisodes: (seriesId: string, filePaths: string[]) => Promise<Series | null>;
  deleteSeries: (seriesId: string) => Promise<boolean>;
  renameSeries: (
    seriesId: string,
    title: string,
    type?: 'anime' | 'series'
  ) => Promise<Series | null>;
  removeEpisode: (seriesId: string, episodeId: string) => Promise<Series | null>;
  updateProgress: (
    seriesId: string,
    episodeId: string,
    position: number,
    duration?: number
  ) => Promise<Series | null>;
  probeFile: (filePath: string) => Promise<MediaInfo>;
  detectWatermarks: (filePaths: string[]) => Promise<WatermarkRegion[]>;
  updateWatermarks: (
    seriesId: string,
    watermarks: WatermarkRegion[],
    enabled?: boolean,
    mode?: WatermarkMode
  ) => Promise<Series | null>;
  exportCleanVideo: (payload: {
    filePath: string;
    suggestedName: string;
    regions: WatermarkRegion[];
  }) => Promise<{ canceled: boolean; outputPath?: string }>;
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
  pickVideoFiles: () => ipcRenderer.invoke('dialog:pick-videos'),
  pickSubtitleFile: () => ipcRenderer.invoke('dialog:pick-subtitle'),
  createSeries: (payload) => ipcRenderer.invoke('library:create-series', payload),
  addEpisodes: (seriesId, filePaths) =>
    ipcRenderer.invoke('library:add-episodes', { seriesId, filePaths }),
  deleteSeries: (seriesId) => ipcRenderer.invoke('library:delete-series', seriesId),
  renameSeries: (seriesId, title, type) =>
    ipcRenderer.invoke('library:rename-series', { seriesId, title, type }),
  removeEpisode: (seriesId, episodeId) =>
    ipcRenderer.invoke('library:remove-episode', { seriesId, episodeId }),
  updateProgress: (seriesId, episodeId, position, duration) =>
    ipcRenderer.invoke('library:update-progress', {
      seriesId,
      episodeId,
      position,
      duration,
    }),
  probeFile: (filePath) => ipcRenderer.invoke('media:probe', filePath),
  detectWatermarks: (filePaths) => ipcRenderer.invoke('watermark:detect', filePaths),
  updateWatermarks: (seriesId, watermarks, enabled, mode) =>
    ipcRenderer.invoke('watermark:update', { seriesId, watermarks, enabled, mode }),
  exportCleanVideo: (payload) => ipcRenderer.invoke('watermark:export', payload),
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
