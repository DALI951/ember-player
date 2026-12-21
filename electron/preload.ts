import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  IntroSegment,
  LibraryData,
  MediaInfo,
  Series,
  TaskProgress,
  WatermarkMode,
  WatermarkRegion,
} from './types';

export interface EmberAPI {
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
  ) => Promise<void>;
  probeFile: (filePath: string) => Promise<MediaInfo>;
  detectWatermarks: (filePath: string) => Promise<WatermarkRegion[]>;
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
  onTaskProgress: (cb: (progress: TaskProgress) => void) => () => void;
  windowMinimize: () => void;
  windowMaximize: () => void;
  windowClose: () => void;
  toggleFullscreen: () => Promise<boolean>;
}

const api: EmberAPI = {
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
  detectWatermarks: (filePath) => ipcRenderer.invoke('watermark:detect', filePath),
  updateWatermarks: (seriesId, watermarks, enabled, mode) =>
    ipcRenderer.invoke('watermark:update', { seriesId, watermarks, enabled, mode }),
  exportCleanVideo: (payload) => ipcRenderer.invoke('watermark:export', payload),
  scanSeriesIntros: (seriesId) => ipcRenderer.invoke('intro:scan-series', seriesId),
  updateEpisodeIntro: (seriesId, episodeId, intro) =>
    ipcRenderer.invoke('intro:update-episode', { seriesId, episodeId, intro }),
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  onTaskProgress: (cb) => {
    const listener = (_: unknown, payload: TaskProgress) => cb(payload);
    ipcRenderer.on('task:progress', listener);
    return () => ipcRenderer.removeListener('task:progress', listener);
  },
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximize: () => ipcRenderer.send('window:maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
};

contextBridge.exposeInMainWorld('emberAPI', api);
