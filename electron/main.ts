import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'path';
import crypto from 'crypto';
import { LibraryStore } from './store';
import { MediaServer } from './mediaServer';
import { buildEpisodeFromFile, probeMedia } from './probe';
import { detectWatermarks, exportCleanVideo } from './watermarkDetector';
import { scanSeriesIntros } from './introScanner';
import { TaskProgress, WatermarkMode, WatermarkRegion } from './types';

let mainWindow: BrowserWindow | null = null;
let store: LibraryStore;
let mediaServer: MediaServer;

const isDev = !app.isPackaged;

function sendProgress(progress: TaskProgress): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('task:progress', progress);
  }
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#0a0a0c',
    frame: false,
    title: 'Ember Player',
    icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
    },
  });

  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (isDev) {
    await mainWindow.loadURL('http://localhost:5173').catch(async () => {
      await mainWindow!.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    });
  } else {
    await mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  store = new LibraryStore(app.getPath('userData'));
  mediaServer = new MediaServer();
  await mediaServer.start();

  registerIpcHandlers();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  mediaServer?.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function registerIpcHandlers(): void {
  ipcMain.handle('media:get-port', () => mediaServer.getPort());
  ipcMain.handle('library:get', () => store.getAll());

  ipcMain.handle('dialog:pick-videos', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Select Video Files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Video Files',
          extensions: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'flv', 'wmv', 'ts'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { filePaths: [], suggestedName: '' };
    }
    const parentFolder = path.basename(path.dirname(res.filePaths[0]));
    return {
      filePaths: res.filePaths,
      suggestedName: parentFolder || 'New Series',
    };
  });

  ipcMain.handle('dialog:pick-subtitle', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Load External Subtitle',
      properties: ['openFile'],
      filters: [
        { name: 'Subtitles', extensions: ['srt', 'ass', 'ssa', 'vtt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(
    'library:create-series',
    async (
      _,
      payload: { title: string; type: 'anime' | 'series'; filePaths: string[] }
    ) => {
      const userData = app.getPath('userData');
      const episodes = [];
      for (let i = 0; i < payload.filePaths.length; i++) {
        const ep = await buildEpisodeFromFile(payload.filePaths[i], userData, i);
        episodes.push(ep);
      }
      return store.createSeries(payload.title, payload.type, episodes);
    }
  );

  ipcMain.handle(
    'library:add-episodes',
    async (_, payload: { seriesId: string; filePaths: string[] }) => {
      const userData = app.getPath('userData');
      const episodes = [];
      for (let i = 0; i < payload.filePaths.length; i++) {
        const ep = await buildEpisodeFromFile(payload.filePaths[i], userData, i);
        episodes.push(ep);
      }
      return store.addEpisodesToSeries(payload.seriesId, episodes) || null;
    }
  );

  ipcMain.handle('library:delete-series', (_, seriesId: string) =>
    store.deleteSeries(seriesId)
  );

  ipcMain.handle(
    'library:rename-series',
    (_, payload: { seriesId: string; title: string; type?: 'anime' | 'series' }) =>
      store.renameSeries(payload.seriesId, payload.title, payload.type) || null
  );

  ipcMain.handle(
    'library:remove-episode',
    (_, payload: { seriesId: string; episodeId: string }) =>
      store.removeEpisode(payload.seriesId, payload.episodeId) || null
  );

  ipcMain.handle(
    'library:update-progress',
    (
      _,
      payload: {
        seriesId: string;
        episodeId: string;
        position: number;
        duration?: number;
      }
    ) => {
      store.updateEpisodeProgress(
        payload.seriesId,
        payload.episodeId,
        payload.position,
        payload.duration
      );
    }
  );

  ipcMain.handle('media:probe', (_, filePath: string) => probeMedia(filePath));

  ipcMain.handle('watermark:detect', async (_, filePath: string) => {
    const taskId = crypto.randomUUID();
    try {
      const regions = await detectWatermarks(filePath, (progress, message) => {
        sendProgress({
          taskId,
          type: 'watermark-detect',
          status: progress >= 100 ? 'done' : 'running',
          progress,
          message,
        });
      });
      return regions;
    } catch (err: any) {
      sendProgress({
        taskId,
        type: 'watermark-detect',
        status: 'error',
        progress: 100,
        message: err?.message || 'Watermark detection failed',
      });
      throw err;
    }
  });

  ipcMain.handle(
    'watermark:update',
    (
      _,
      payload: {
        seriesId: string;
        watermarks: WatermarkRegion[];
        enabled?: boolean;
        mode?: WatermarkMode;
      }
    ) =>
      store.updateSeriesWatermarks(
        payload.seriesId,
        payload.watermarks,
        payload.enabled,
        payload.mode
      ) || null
  );

  ipcMain.handle(
    'watermark:export',
    async (
      _,
      payload: {
        filePath: string;
        suggestedName: string;
        regions: WatermarkRegion[];
      }
    ) => {
      const res = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export Watermark-Free Video',
        defaultPath: `${payload.suggestedName}_clean.mp4`,
        filters: [
          { name: 'MP4 Video', extensions: ['mp4'] },
          { name: 'MKV Video', extensions: ['mkv'] },
        ],
      });

      if (res.canceled || !res.filePath) {
        return { canceled: true };
      }

      const taskId = crypto.randomUUID();
      try {
        await exportCleanVideo(
          payload.filePath,
          res.filePath,
          payload.regions,
          (progress, message) => {
            sendProgress({
              taskId,
              type: 'export',
              status: progress >= 100 ? 'done' : 'running',
              progress,
              message,
            });
          }
        );
        return { canceled: false, outputPath: res.filePath };
      } catch (err: any) {
        sendProgress({
          taskId,
          type: 'export',
          status: 'error',
          progress: 100,
          message: err?.message || 'Export failed',
        });
        throw err;
      }
    }
  );

  ipcMain.handle('intro:scan-series', async (_, seriesId: string) => {
    const series = store.getSeries(seriesId);
    if (!series) return null;
    const settings = store.getAll().settings;
    const taskId = crypto.randomUUID();
    try {
      const intros = await scanSeriesIntros(
        series.episodes,
        settings.introScanMaxMinutes,
        (progress, message) => {
          sendProgress({
            taskId,
            type: 'intro-scan',
            status: progress >= 100 ? 'done' : 'running',
            progress,
            message,
          });
        }
      );
      return store.updateSeriesIntros(seriesId, intros) || null;
    } catch (err: any) {
      sendProgress({
        taskId,
        type: 'intro-scan',
        status: 'error',
        progress: 100,
        message: err?.message || 'Intro scan failed',
      });
      throw err;
    }
  });

  ipcMain.handle(
    'intro:update-episode',
    (_, payload: { seriesId: string; episodeId: string; intro?: any }) =>
      store.updateEpisodeIntro(payload.seriesId, payload.episodeId, payload.intro) || null
  );

  ipcMain.handle('settings:update', (_, partial) => store.updateSettings(partial));

  ipcMain.on('window:minimize', () => mainWindow?.minimize());
  ipcMain.on('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow?.close());
  ipcMain.handle('window:toggle-fullscreen', () => {
    if (!mainWindow) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });
}
