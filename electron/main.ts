import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { LibraryStore } from './store';
import { MediaServer } from './mediaServer';
import { buildEpisodeFromFile, probeMedia } from './probe';
import {
  CancelledError,
  CancelToken,
  cinemaCleanEpisodeFile,
  createCancelToken,
  exportCleanVideo,
} from './watermarkDetector';
import { autoDetectAndCalibrateWatermarks } from './watermarkMatte';
import { detectBestGpuProfile } from './gpuAccel';
import {
  scanNewEpisodesAgainstBlueprint,
  scanSeriesIntrosDetailed,
  scanSeriesOutrosDetailed,
} from './introScanner';
import { downloadImageToLocal, searchSeriesMetadata } from './metadataFetcher';
import { downloadOnlineSubtitle, searchOnlineSubtitles } from './subtitleFetcher';
import { searchDialogueAcrossSeries, searchDialogueInEpisode } from './subtitleSearch';
import { scrobbleToTrackers, verifyAniListToken, verifyMalToken } from './trackerSync';
import { fetchSeriesEpisodeGuide } from './episodeGuide';
import { PhoneRemoteServer } from './remoteServer';
import { guessSeriesTitle } from './titleGuesser';
import { checkAllLibraryHealth, matchEpisodesToFolder, scanVideoFolder } from './folderScanner';
import {
  checkForUpdates,
  createUpdateDownloadController,
  downloadAndInstallUpdate,
  getEffectiveAppVersion,
  UpdateCancelledError,
  UpdateDownloadController,
} from './updater';
import { Episode, SidecarSubtitle, TaskProgress, WatermarkMode, WatermarkRegion } from './types';
import {
  ArgonBridge,
  ArgonCliInvocation,
  ArgonExecuteResult,
  ArgonRendererState,
  parseArgonCliArgs,
} from './argonBridge';
import { executeArgonCommand } from './argonExecutor';

let mainWindow: BrowserWindow | null = null;
let store: LibraryStore;
let mediaServer: MediaServer;
let remoteServer: PhoneRemoteServer | null = null;
let argonBridge: ArgonBridge | null = null;
let activeCleanToken: CancelToken | null = null;
let activeCleanTaskId: string | null = null;
let activeIntroToken: CancelToken | null = null;
let updateDownloadInProgress = false;
let activeUpdateController: UpdateDownloadController | null = null;
let latestTaskProgress: TaskProgress | null = null;
let latestRendererState: ArgonRendererState = { view: { kind: 'nav', section: 'home' } };
let rendererReady = false;
const rendererReadyWaiters: Array<() => void> = [];
let pendingCliInvocation: ArgonCliInvocation | null = parseArgonCliArgs(process.argv);

function waitForRendererReady(timeoutMs = 10000): Promise<boolean> {
  if (rendererReady) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    rendererReadyWaiters.push(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

const isDev = !app.isPackaged;
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.avi', '.mov', '.m4v', '.flv', '.wmv', '.ts']);
const SUB_EXTS = new Set(['.srt', '.ass', '.ssa', '.vtt']);
const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function sendProgress(progress: TaskProgress): void {
  latestTaskProgress = progress;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('task:progress', progress);
  }
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  const wasOnTop = mainWindow.isAlwaysOnTop();
  if (!wasOnTop) {
    mainWindow.setAlwaysOnTop(true);
  }
  mainWindow.focus();
  if (!wasOnTop) {
    mainWindow.setAlwaysOnTop(false);
  }
}

function notifyLibraryChanged(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('argon:library-changed');
  }
}

async function sendUiCommand(
  action: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 8000
): Promise<ArgonExecuteResult> {
  const ready = await waitForRendererReady(timeoutMs);
  if (!ready || !mainWindow || mainWindow.isDestroyed()) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Ember Player main window is not ready.',
    };
  }
  const requestId = crypto.randomUUID();
  const channel = `argon:ui-command-result:${requestId}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ipcMain.removeAllListeners(channel);
      resolve({
        ok: false,
        statusCode: 504,
        error: `Timed out waiting for Ember Player UI to handle "${action}".`,
      });
    }, timeoutMs);

    ipcMain.once(channel, (_event, result: ArgonExecuteResult) => {
      clearTimeout(timer);
      resolve(result || { ok: true, message: 'Done.' });
    });

    mainWindow!.webContents.send('argon:ui-command', { requestId, action, payload });
  });
}

function flushPendingCliInvocation(): void {
  if (!pendingCliInvocation || !argonBridge) return;
  const invocation = pendingCliInvocation;
  pendingCliInvocation = null;
  argonBridge
    .execute(invocation.command, invocation.args, invocation.focus)
    .catch((err) => console.error('[ArgonBridge] CLI command execution failed:', err));
}

async function runCinemaCleanEpisode(
  seriesId: string,
  episodeId: string,
  replaceOriginal = true,
  regions?: WatermarkRegion[]
) {
  if (activeCleanToken) {
    return { busy: true as const };
  }
  const series = store.getSeries(seriesId);
  const ep = series?.episodes.find((e) => e.id === episodeId);
  if (!series || !ep || !fs.existsSync(ep.filePath)) return null;

  const taskId = crypto.randomUUID();
  const token = createCancelToken();
  activeCleanToken = token;
  activeCleanTaskId = taskId;

  const sourceRegions =
    regions !== undefined
      ? regions
      : ep.watermarkOverride !== undefined
      ? ep.watermarkOverride
      : series.watermarks;
  const manualRegions = sourceRegions.filter((w) => w.enabled);

  try {
    const res = await cinemaCleanEpisodeFile({
      inputPath: ep.filePath,
      manualRegions,
      replaceOriginal,
      cancelToken: token,
      onProgress: (progress, message) => {
        sendProgress({
          taskId,
          type: 'batch-clean',
          status: progress >= 100 ? 'done' : 'running',
          progress,
          message: `Ep ${ep.episodeNumber}: ${message}`,
        });
      },
    });

    const updated = store.markEpisodeCleaned(
      series.id,
      ep.id,
      res.outputPath,
      ep.filePath
    );
    sendDesktopNotification(
      'Ember Player — Cinema Clean Complete',
      `${series.title} Ep ${ep.episodeNumber} is now watermark-free.`
    );
    notifyLibraryChanged();
    return {
      series: updated || series,
      detectedCount: res.detectedCount,
      skippedClean: res.skippedClean,
      cancelled: false,
    };
  } catch (err: any) {
    if (err instanceof CancelledError || token.cancelled) {
      sendProgress({
        taskId,
        type: 'batch-clean',
        status: 'done',
        progress: 100,
        message: 'Cinema Clean stopped by user',
      });
      return {
        series: store.getSeries(series.id) || series,
        detectedCount: 0,
        skippedClean: false,
        cancelled: true,
      };
    }
    sendProgress({
      taskId,
      type: 'batch-clean',
      status: 'error',
      progress: 100,
      message: err?.message || 'Cinema clean failed',
    });
    sendDesktopNotification(
      'Ember Player — Cinema Clean Failed',
      err?.message || 'An error occurred while cleaning the episode.'
    );
    throw err;
  } finally {
    if (activeCleanTaskId === taskId) {
      activeCleanToken = null;
      activeCleanTaskId = null;
    }
  }
}

async function runCinemaCleanSeries(
  seriesId: string,
  replaceOriginal = true,
  forceReclean = false
) {
  if (activeCleanToken) {
    return { busy: true as const };
  }
  const series = store.getSeries(seriesId);
  if (!series) return null;

  const targets = series.episodes.filter(
    (ep) => fs.existsSync(ep.filePath) && (forceReclean || !ep.watermarkCleaned)
  );

  const taskId = crypto.randomUUID();
  if (targets.length === 0) {
    sendProgress({
      taskId,
      type: 'batch-clean',
      status: 'done',
      progress: 100,
      message: 'All available episodes are already cinema-clean!',
    });
    return {
      series,
      cleanedCount: 0,
      skippedCount: series.episodes.length,
      failedCount: 0,
      cancelled: false,
    };
  }

  const token = createCancelToken();
  activeCleanToken = token;
  activeCleanTaskId = taskId;

  let cleanedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let wasCancelled = false;

  try {
    for (let i = 0; i < targets.length; i++) {
      if (token.cancelled) {
        wasCancelled = true;
        break;
      }

      const ep = targets[i];
      const basePct = (i / targets.length) * 100;
      const slicePct = 100 / targets.length;

      const epSourceRegions =
        ep.watermarkOverride !== undefined ? ep.watermarkOverride : series.watermarks;
      const manualRegions = epSourceRegions.filter((w) => w.enabled);

      try {
        const res = await cinemaCleanEpisodeFile({
          inputPath: ep.filePath,
          manualRegions,
          replaceOriginal,
          cancelToken: token,
          onProgress: (epPct, msg) => {
            const overall = Math.min(99, Math.round(basePct + (epPct / 100) * slicePct));
            sendProgress({
              taskId,
              type: 'batch-clean',
              status: 'running',
              progress: overall,
              message: `[${i + 1}/${targets.length}] ${ep.title}: ${msg}`,
            });
          },
        });

        store.markEpisodeCleaned(series.id, ep.id, res.outputPath, ep.filePath);
        if (res.skippedClean) skippedCount++;
        else cleanedCount++;
      } catch (err) {
        if (err instanceof CancelledError || token.cancelled) {
          wasCancelled = true;
          break;
        }
        console.error(`Failed to cinema clean ${ep.filePath}:`, err);
        failedCount++;
      }
    }
  } finally {
    if (activeCleanTaskId === taskId) {
      activeCleanToken = null;
      activeCleanTaskId = null;
    }
  }

  const finalSeries = store.getSeries(series.id) || series;
  const summary = wasCancelled
    ? `Cinema Clean stopped (${cleanedCount} cleaned before stop)`
    : `Cinema Clean finished: ${cleanedCount} cleaned, ${skippedCount} already clean${
        failedCount > 0 ? `, ${failedCount} failed` : ''
      }`;

  sendProgress({
    taskId,
    type: 'batch-clean',
    status: 'done',
    progress: 100,
    message: summary,
  });
  sendDesktopNotification(`Ember Player — ${series.title}`, summary);
  notifyLibraryChanged();

  return {
    series: finalSeries,
    cleanedCount,
    skippedCount,
    failedCount,
    cancelled: wasCancelled,
  };
}

async function runSegmentScanSeries(
  seriesId: string,
  scanKind: 'intro' | 'outro',
  season?: string
) {
  if (activeIntroToken) return null;
  const series = store.getSeries(seriesId);
  if (!series) return null;
  const settings = store.getAll().settings;
  const taskId = crypto.randomUUID();
  const token = createCancelToken();
  activeIntroToken = token;
  const targetSeason = season && season !== '__all__' ? season : undefined;
  const partialSegments: Record<string, Episode['intro']> = {};
  let latestDetails: TaskProgress['introDetails'] | undefined;
  const taskType = scanKind === 'outro' ? 'outro-scan' : 'intro-scan';
  const titleLabel = scanKind === 'outro' ? 'Outro / ED Scan' : 'Intro Scan';
  const pluralNoun = scanKind === 'outro' ? 'outros' : 'intros';
  const singleNoun = scanKind === 'outro' ? 'outro' : 'intro';

  try {
    const existingEps = series.episodes.filter(
      (e) => fs.existsSync(e.filePath) && (!targetSeason || e.season === targetSeason)
    );
    const runner = scanKind === 'outro' ? scanSeriesOutrosDetailed : scanSeriesIntrosDetailed;
    const windowMinutes = scanKind === 'outro' ? 4 : settings.introScanMaxMinutes;

    const summary = await runner(
      existingEps,
      windowMinutes,
      (progress, message, details) => {
        latestDetails = details;
        sendProgress({
          taskId,
          type: taskType,
          status: progress >= 100 ? 'done' : 'running',
          progress,
          message,
          introDetails: details,
        });
      },
      token,
      {
        seriesId: series.id,
        seriesTitle: series.title,
        scanKind,
        scopeSeason: targetSeason,
        partialIntros: partialSegments,
      }
    );
    const updated =
      (scanKind === 'outro'
        ? store.updateSeriesOutros(seriesId, summary.intros, true)
        : store.updateSeriesIntros(seriesId, summary.intros, true)) || null;
    const scopeLabel = targetSeason ? `${series.title} (${targetSeason})` : series.title;
    const found = summary.episodesDetected;
    sendDesktopNotification(
      `Ember Player — ${titleLabel} Complete`,
      found > 0
        ? `Detected ${pluralNoun} across ${found}/${summary.totalEpisodes} episodes of ${scopeLabel}${
            summary.distinctIntrosFound > 1 ? ` (${summary.distinctIntrosFound} blueprints)` : ''
          }.`
        : `No repeated ${singleNoun} found in ${scopeLabel}.`
    );
    notifyLibraryChanged();
    return updated;
  } catch (err: any) {
    if (err instanceof CancelledError || token.cancelled) {
      const savedKeys = Object.keys(partialSegments).filter((id) => Boolean(partialSegments[id]));
      let updatedSeries = store.getSeries(seriesId) || null;
      if (savedKeys.length > 0) {
        const onlyFound: Record<string, Episode['intro']> = {};
        for (const id of savedKeys) onlyFound[id] = partialSegments[id];
        updatedSeries =
          (scanKind === 'outro'
            ? store.updateSeriesOutros(seriesId, onlyFound, true)
            : store.updateSeriesIntros(seriesId, onlyFound, true)) || updatedSeries;
        notifyLibraryChanged();
      }
      sendProgress({
        taskId,
        type: taskType,
        status: 'done',
        progress: 100,
        message:
          savedKeys.length > 0
            ? `${titleLabel} stopped — kept ${savedKeys.length} detected ${savedKeys.length > 1 ? pluralNoun : singleNoun}`
            : `${titleLabel} stopped by user`,
        introDetails: latestDetails ? { ...latestDetails, phase: 'cancelled' } : undefined,
      });
      return updatedSeries;
    }
    sendProgress({
      taskId,
      type: taskType,
      status: 'error',
      progress: 100,
      message: err?.message || `${titleLabel} failed`,
      introDetails: latestDetails,
    });
    sendDesktopNotification(
      `Ember Player — ${titleLabel} Failed`,
      err?.message || `${titleLabel} failed`
    );
    throw err;
  } finally {
    if (activeIntroToken === token) {
      activeIntroToken = null;
    }
  }
}

async function runIntroScanSeries(seriesId: string, season?: string) {
  return runSegmentScanSeries(seriesId, 'intro', season);
}

async function runOutroScanSeries(seriesId: string, season?: string) {
  return runSegmentScanSeries(seriesId, 'outro', season);
}

function sendDesktopNotification(title: string, body: string, force = false): void {
  try {
    if (!Notification.isSupported()) return;
    const isFocused = mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused();
    if (!force && isFocused) return;
    const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
    new Notification({
      title,
      body,
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
    }).show();
  } catch {
    // ignore OS notification failure
  }
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#09080a',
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

  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send('window:fullscreen-changed', true);
  });
  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send('window:fullscreen-changed', false);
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

  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingCliInvocation) {
      setTimeout(() => {
        if (pendingCliInvocation) {
          flushPendingCliInvocation();
        }
      }, 1200);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
  });
}

app.setAppUserModelId('com.emberplayer.app');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const cliCmd = parseArgonCliArgs(commandLine);
    if (cliCmd) {
      if (argonBridge && rendererReady) {
        argonBridge
          .execute(cliCmd.command, cliCmd.args, cliCmd.focus)
          .catch((err) => console.error('[ArgonBridge] Forwarded CLI command failed:', err));
      } else {
        pendingCliInvocation = cliCmd;
        if (cliCmd.focus) focusMainWindow();
      }
      return;
    }
    focusMainWindow();
  });

  app.whenReady().then(async () => {
    const userDataDir = app.getPath('userData');
    store = new LibraryStore(userDataDir);
    mediaServer = new MediaServer();
    await mediaServer.start();

    argonBridge = new ArgonBridge({
      userDataDir,
      appVersion: getEffectiveAppVersion(),
      executablePath: process.execPath,
      focusWindow: focusMainWindow,
      executeCommand: (command, args) =>
        executeArgonCommand(
          {
            store,
            userDataDir,
            documentsDir: app.getPath('documents'),
            windowActions: {
              focus: focusMainWindow,
              minimize: () => mainWindow?.minimize(),
              maximize: () => mainWindow?.maximize(),
              unmaximize: () => mainWindow?.unmaximize(),
              toggleMaximize: () => {
                if (!mainWindow) return false;
                if (mainWindow.isMaximized()) {
                  mainWindow.unmaximize();
                  return false;
                }
                mainWindow.maximize();
                return true;
              },
              setFullscreen: (flag: boolean) => {
                if (!mainWindow) return false;
                mainWindow.setFullScreen(flag);
                return mainWindow.isFullScreen();
              },
              toggleFullscreen: () => {
                if (!mainWindow) return false;
                const next = !mainWindow.isFullScreen();
                mainWindow.setFullScreen(next);
                return next;
              },
              isFullscreen: () => (mainWindow ? mainWindow.isFullScreen() : false),
              setAlwaysOnTop: (flag: boolean) => {
                if (!mainWindow) return false;
                mainWindow.setAlwaysOnTop(flag, 'floating');
                return mainWindow.isAlwaysOnTop();
              },
              isAlwaysOnTop: () => (mainWindow ? mainWindow.isAlwaysOnTop() : false),
            },
            getRendererState: () => latestRendererState,
            getActiveTask: () => latestTaskProgress,
            sendUiCommand,
            notifyLibraryChanged,
            sendProgress,
            cancelActiveTasks: () => {
              const cancelledJobs: string[] = [];
              if (activeCleanToken) {
                activeCleanToken.cancel();
                cancelledJobs.push('Cinema Clean');
              }
              if (activeIntroToken) {
                activeIntroToken.cancel();
                cancelledJobs.push('Intro Scan');
              }
              if (activeUpdateController) {
                activeUpdateController.cancel();
                cancelledJobs.push('Update Download');
              }
              return { cancelled: cancelledJobs.length > 0, cancelledJobs };
            },
            isCleanBusy: () => Boolean(activeCleanToken),
            isIntroBusy: () => Boolean(activeIntroToken),
            isUpdateBusy: () => updateDownloadInProgress,
            setUpdateBusy: (busy: boolean) => {
              updateDownloadInProgress = busy;
            },
            startCinemaCleanSeries: (seriesId, replaceOriginal, forceReclean) => {
              runCinemaCleanSeries(seriesId, replaceOriginal, forceReclean).catch((err) =>
                console.error('[ArgonBridge] Background Cinema Clean error:', err)
              );
            },
            startCinemaCleanEpisode: (seriesId, episodeId, replaceOriginal) => {
              runCinemaCleanEpisode(seriesId, episodeId, replaceOriginal).catch((err) =>
                console.error('[ArgonBridge] Background Cinema Clean episode error:', err)
              );
            },
            startIntroScanSeries: (seriesId, season) => {
              runIntroScanSeries(seriesId, season).catch((err) =>
                console.error('[ArgonBridge] Background Intro Scan error:', err)
              );
            },
          },
          command,
          args
        ),
    });

    // Non-blocking startup of collision-free local Argon control server on 127.0.0.1:0
    argonBridge.start().catch((err) => {
      console.error('[ArgonBridge] Failed to start local control server:', err);
    });

    // Phone Couch Remote & Wi-Fi Companion Server (only binds LAN when enabled by user)
    remoteServer = new PhoneRemoteServer({
      store,
      getMediaPort: () => mediaServer.getPort(),
      getLiveState: () => latestRendererState,
      executePlayerAction: async (action, payload) => {
        const res = await sendUiCommand(action, payload);
        return { ok: res.ok, message: res.message, error: res.error };
      },
    });
    if (store.getAll().settings.remoteEnabled) {
      remoteServer.start().catch((err) => {
        console.warn('[PhoneRemote] Failed to auto-start:', err);
      });
    }

    registerIpcHandlers();
    await createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

app.on('before-quit', () => {
  argonBridge?.stop();
  remoteServer?.stop();
});

process.on('SIGINT', () => {
  argonBridge?.stop();
  remoteServer?.stop();
  app.quit();
});

process.on('SIGTERM', () => {
  argonBridge?.stop();
  remoteServer?.stop();
  app.quit();
});

app.on('window-all-closed', () => {
  activeCleanToken?.cancel();
  activeCleanToken = null;
  activeIntroToken?.cancel();
  activeIntroToken = null;
  argonBridge?.stop();
  remoteServer?.stop();
  mediaServer?.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function registerIpcHandlers(): void {
  ipcMain.handle('app:get-version', () => getEffectiveAppVersion());
  ipcMain.handle('media:get-port', () => mediaServer.getPort());
  ipcMain.handle('library:get', () => store.getAll());
  ipcMain.handle('library:check-health', () => checkAllLibraryHealth(store.getAll().series));
  ipcMain.handle('library:backup-info', () => store.getBackupPaths());

  ipcMain.handle('library:export-backup', async () => {
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export Ember Player Library Backup',
      defaultPath: `ember-player-library-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    store.exportBackupToFile(res.filePath);
    return { canceled: false, filePath: res.filePath };
  });

  ipcMain.handle('library:import-backup', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Restore Ember Player Library Backup',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return store.importBackupFromFile(res.filePaths[0]);
  });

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
    return {
      filePaths: res.filePaths,
      suggestedName: guessSeriesTitle(res.filePaths),
    };
  });

  ipcMain.handle('dialog:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Select Anime / Series Folder',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return scanVideoFolder(res.filePaths[0]);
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

  ipcMain.handle('dialog:pick-image', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Choose Custom Cover Artwork',
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('folder:scan-path', (_, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) {
      return { kind: 'unknown', filePath: targetPath };
    }
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      const folderScan = scanVideoFolder(targetPath);
      return {
        kind: 'folder',
        folderScan,
        filePath: targetPath,
        suggestedName: folderScan.suggestedName,
      };
    }
    const ext = path.extname(targetPath).toLowerCase();
    if (VIDEO_EXTS.has(ext)) {
      return {
        kind: 'video',
        filePath: targetPath,
        suggestedName: guessSeriesTitle([targetPath]),
      };
    }
    if (SUB_EXTS.has(ext)) {
      return { kind: 'subtitle', filePath: targetPath };
    }
    if (IMG_EXTS.has(ext)) {
      return { kind: 'image', filePath: targetPath };
    }
    return { kind: 'unknown', filePath: targetPath };
  });

  ipcMain.handle(
    'library:create-series',
    async (
      _,
      payload: {
        title: string;
        type: 'anime' | 'series';
        filePaths?: string[];
        files?: Array<{ filePath: string; relativePath?: string; season?: string }>;
        rootFolder?: string;
      }
    ) => {
      const userData = app.getPath('userData');
      const items: Array<{ filePath: string; relativePath?: string; season?: string }> =
        payload.files && payload.files.length > 0
          ? payload.files
          : (payload.filePaths || []).map((fp) => ({ filePath: fp }));

      const episodes: Episode[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const ep = await buildEpisodeFromFile(item.filePath, userData, i, {
          season: item.season,
          relativePath: item.relativePath,
        });
        episodes.push(ep);
      }
      const rootFolder =
        payload.rootFolder || (items[0] ? path.dirname(items[0].filePath) : undefined);
      return store.createSeries(payload.title, payload.type, episodes, rootFolder);
    }
  );

  ipcMain.handle(
    'library:add-episodes',
    async (
      _,
      payload: {
        seriesId: string;
        filePaths?: string[];
        files?: Array<{ filePath: string; relativePath?: string; season?: string }>;
        rootFolder?: string;
      }
    ) => {
      const userData = app.getPath('userData');
      const items: Array<{ filePath: string; relativePath?: string; season?: string }> =
        payload.files && payload.files.length > 0
          ? payload.files
          : (payload.filePaths || []).map((fp) => ({ filePath: fp }));

      const episodes: Episode[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const ep = await buildEpisodeFromFile(item.filePath, userData, i, {
          season: item.season,
          relativePath: item.relativePath,
        });
        episodes.push(ep);
      }
      return store.addEpisodesToSeries(payload.seriesId, episodes, payload.rootFolder) || null;
    }
  );

  ipcMain.handle(
    'library:relocate-series',
    async (_, payload: { seriesId: string; includeNewFiles?: boolean }) => {
      const series = store.getSeries(payload.seriesId);
      if (!series) return null;

      const res = await dialog.showOpenDialog(mainWindow!, {
        title: `Locate New Folder for "${series.title}"`,
        properties: ['openDirectory'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;

      const newFolder = res.filePaths[0];
      const scan = scanVideoFolder(newFolder);
      const { matched, unmatchedEpisodeIds, unmatchedNewFiles } = matchEpisodesToFolder(
        series,
        scan
      );

      const extraEpisodes: Episode[] = [];
      if (payload.includeNewFiles && unmatchedNewFiles.length > 0) {
        const userData = app.getPath('userData');
        for (let i = 0; i < unmatchedNewFiles.length; i++) {
          const nf = unmatchedNewFiles[i];
          const ep = await buildEpisodeFromFile(nf.filePath, userData, i, {
            season: nf.season,
            relativePath: nf.relativePath,
          });
          extraEpisodes.push(ep);
        }
      }

      const updated = store.applySeriesRelocation(
        series.id,
        newFolder,
        matched,
        extraEpisodes
      );
      if (!updated) return null;

      return {
        series: updated,
        relocatedCount: matched.size,
        stillMissingCount: unmatchedEpisodeIds.length,
        addedCount: extraEpisodes.length,
      };
    }
  );

  ipcMain.handle('library:rescan-folder', async (_, seriesId: string) => {
    const series = store.getSeries(seriesId);
    if (!series || !series.rootFolder || !fs.existsSync(series.rootFolder)) return null;

    const scan = scanVideoFolder(series.rootFolder);
    const existingLower = new Set(series.episodes.map((e) => e.filePath.toLowerCase()));
    const newFiles = scan.files.filter((f) => !existingLower.has(f.filePath.toLowerCase()));

    if (newFiles.length === 0) {
      return { series, addedCount: 0, introsDetected: 0 };
    }

    const userData = app.getPath('userData');
    const now = Date.now();
    const newEpisodes: Episode[] = [];
    for (let i = 0; i < newFiles.length; i++) {
      const nf = newFiles[i];
      const ep = await buildEpisodeFromFile(nf.filePath, userData, i, {
        season: nf.season,
        relativePath: nf.relativePath,
      });
      ep.addedAt = now;
      newEpisodes.push(ep);
    }

    let updated = store.addEpisodesToSeries(seriesId, newEpisodes, series.rootFolder);
    let introsDetected = 0;
    if (updated && newEpisodes.length > 0) {
      // Instant ~1s Blueprint check for newly discovered episodes against existing season intros
      const bySeason = new Map<string, Episode[]>();
      for (const ep of newEpisodes) {
        const key = ep.season || '__root__';
        const list = bySeason.get(key) || [];
        list.push(ep);
        bySeason.set(key, list);
      }
      const settings = store.getAll().settings;
      const newIntros: Record<string, Episode['intro']> = {};
      for (const [seasonKey, seasonNewEps] of bySeason.entries()) {
        const seasonExisting = updated.episodes.filter(
          (e) =>
            (e.season || '__root__') === seasonKey &&
            !seasonNewEps.some((ne) => ne.id === e.id) &&
            fs.existsSync(e.filePath)
        );
        const matched = await scanNewEpisodesAgainstBlueprint(
          seasonNewEps,
          seasonExisting,
          settings.introScanMaxMinutes
        );
        for (const [id, seg] of Object.entries(matched)) {
          if (seg) {
            newIntros[id] = seg;
            introsDetected++;
          }
        }
      }
      if (introsDetected > 0) {
        updated = store.updateSeriesIntros(seriesId, newIntros, true) || updated;
      }
    }
    return updated ? { series: updated, addedCount: newEpisodes.length, introsDetected } : null;
  });

  ipcMain.handle('library:auto-sync-folders', async () => {
    const allSeries = store.getAll().series;
    const userData = app.getPath('userData');
    const settings = store.getAll().settings;
    const synced: Array<{
      seriesId: string;
      seriesTitle: string;
      addedCount: number;
      introsDetected: number;
    }> = [];

    for (const series of allSeries) {
      if (!series.rootFolder || !fs.existsSync(series.rootFolder)) continue;
      let scan;
      try {
        scan = scanVideoFolder(series.rootFolder);
      } catch {
        continue;
      }
      const existingLower = new Set(series.episodes.map((e) => e.filePath.toLowerCase()));
      const newFiles = scan.files.filter((f) => !existingLower.has(f.filePath.toLowerCase()));
      if (newFiles.length === 0) continue;

      const now = Date.now();
      const newEpisodes: Episode[] = [];
      for (let i = 0; i < newFiles.length; i++) {
        const nf = newFiles[i];
        try {
          const ep = await buildEpisodeFromFile(nf.filePath, userData, i, {
            season: nf.season,
            relativePath: nf.relativePath,
          });
          ep.addedAt = now;
          newEpisodes.push(ep);
        } catch {
          // ignore unreadable new file
        }
      }
      if (newEpisodes.length === 0) continue;

      let updated = store.addEpisodesToSeries(series.id, newEpisodes, series.rootFolder);
      let introsDetected = 0;
      if (updated) {
        const bySeason = new Map<string, Episode[]>();
        for (const ep of newEpisodes) {
          const key = ep.season || '__root__';
          const list = bySeason.get(key) || [];
          list.push(ep);
          bySeason.set(key, list);
        }
        const newIntros: Record<string, Episode['intro']> = {};
        for (const [seasonKey, seasonNewEps] of bySeason.entries()) {
          const seasonExisting = updated.episodes.filter(
            (e) =>
              (e.season || '__root__') === seasonKey &&
              !seasonNewEps.some((ne) => ne.id === e.id) &&
              fs.existsSync(e.filePath)
          );
          const matched = await scanNewEpisodesAgainstBlueprint(
            seasonNewEps,
            seasonExisting,
            settings.introScanMaxMinutes
          );
          for (const [id, seg] of Object.entries(matched)) {
            if (seg) {
              newIntros[id] = seg;
              introsDetected++;
            }
          }
        }
        if (introsDetected > 0) {
          store.updateSeriesIntros(series.id, newIntros, true);
        }
        synced.push({
          seriesId: series.id,
          seriesTitle: series.title,
          addedCount: newEpisodes.length,
          introsDetected,
        });
      }
    }

    if (synced.length > 0) {
      notifyLibraryChanged();
    }
    return {
      synced,
      totalAdded: synced.reduce((a, s) => a + s.addedCount, 0),
      totalIntrosDetected: synced.reduce((a, s) => a + s.introsDetected, 0),
    };
  });

  ipcMain.handle(
    'metadata:search',
    async (_, payload: { query: string; type: 'anime' | 'series' }) =>
      searchSeriesMetadata(payload.query, payload.type)
  );

  ipcMain.handle(
    'metadata:apply',
    async (
      _,
      payload: {
        seriesId: string;
        item: {
          title?: string;
          synopsis?: string;
          year?: number;
          studio?: string;
          genres?: string[];
          coverUrl?: string;
          bannerUrl?: string;
          score?: number;
        };
        overwriteTitle?: boolean;
      }
    ) => {
      const userData = app.getPath('userData');
      const [localCover, localBanner] = await Promise.all([
        payload.item.coverUrl
          ? downloadImageToLocal(payload.item.coverUrl, userData, `cover-${payload.seriesId}`)
          : Promise.resolve(undefined),
        payload.item.bannerUrl
          ? downloadImageToLocal(payload.item.bannerUrl, userData, `banner-${payload.seriesId}`)
          : Promise.resolve(undefined),
      ]);

      return (
        store.updateSeriesMetadata(payload.seriesId, {
          ...(payload.overwriteTitle && payload.item.title ? { title: payload.item.title } : {}),
          ...(localCover ? { customCoverPath: localCover } : {}),
          ...(localBanner ? { bannerPath: localBanner } : {}),
          ...(payload.item.synopsis ? { synopsis: payload.item.synopsis } : {}),
          ...(typeof payload.item.year === 'number' ? { year: payload.item.year } : {}),
          ...(payload.item.studio ? { studio: payload.item.studio } : {}),
          ...(Array.isArray(payload.item.genres) && payload.item.genres.length > 0
            ? { tags: payload.item.genres }
            : {}),
        }) || null
      );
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
    'library:update-meta',
    (_, payload: { seriesId: string; patch: any }) =>
      store.updateSeriesMetadata(payload.seriesId, payload.patch) || null
  );

  ipcMain.handle(
    'media:save-cover-dataurl',
    (_, payload: { seriesId: string; dataUrl: string }) => {
      const base64 = payload.dataUrl.replace(/^data:image\/\w+;base64,/, '');
      const coversDir = path.join(app.getPath('userData'), 'covers');
      if (!fs.existsSync(coversDir)) fs.mkdirSync(coversDir, { recursive: true });
      const outPath = path.join(coversDir, `${payload.seriesId}-${Date.now()}.jpg`);
      fs.writeFileSync(outPath, Buffer.from(base64, 'base64'));
      return store.updateSeriesMetadata(payload.seriesId, { customCoverPath: outPath }) || null;
    }
  );

  ipcMain.handle(
    'library:set-episode-watched',
    (_, payload: { seriesId: string; episodeId: string; watched: boolean }) =>
      store.setEpisodeWatched(payload.seriesId, payload.episodeId, payload.watched) || null
  );

  ipcMain.handle(
    'library:set-series-watched',
    (_, payload: { seriesId: string; watched: boolean; season?: string }) =>
      store.setSeriesWatched(payload.seriesId, payload.watched, payload.season) || null
  );

  ipcMain.handle(
    'library:add-bookmark',
    (
      _,
      payload: {
        seriesId: string;
        episodeId: string;
        bookmark: { time: number; label: string; thumbDataUrl?: string };
      }
    ) =>
      store.addEpisodeBookmark(payload.seriesId, payload.episodeId, payload.bookmark) || null
  );

  ipcMain.handle(
    'library:remove-bookmark',
    (_, payload: { seriesId: string; episodeId: string; bookmarkId: string }) =>
      store.removeEpisodeBookmark(payload.seriesId, payload.episodeId, payload.bookmarkId) ||
      null
  );

  ipcMain.handle(
    'library:record-watch-time',
    (_, payload: { seriesId: string; deltaSeconds: number; episodeCompleted?: boolean }) =>
      store.recordWatchTime(
        payload.seriesId,
        payload.deltaSeconds,
        Boolean(payload.episodeCompleted)
      )
  );

  ipcMain.handle(
    'library:remove-episode',
    (_, payload: { seriesId: string; episodeId: string }) =>
      store.removeEpisode(payload.seriesId, payload.episodeId) || null
  );

  ipcMain.handle(
    'library:remove-missing',
    (_, payload: { seriesId: string; episodeIds: string[] }) =>
      store.removeEpisodes(payload.seriesId, payload.episodeIds) || null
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
    ) =>
      store.updateEpisodeProgress(
        payload.seriesId,
        payload.episodeId,
        payload.position,
        payload.duration
      ) || null
  );

  ipcMain.handle('media:probe', (_, filePath: string) => probeMedia(filePath));

  ipcMain.handle('media:find-sidecar-subs', (_, videoPath: string): SidecarSubtitle[] => {
    try {
      if (!videoPath || !fs.existsSync(videoPath)) return [];
      const dir = path.dirname(videoPath);
      const stem = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const results: SidecarSubtitle[] = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUB_EXTS.has(ext)) continue;
        const subStem = path.basename(entry.name, ext).toLowerCase();
        if (subStem === stem || subStem.startsWith(`${stem}.`) || subStem.startsWith(`${stem}_`)) {
          const suffix = entry.name.slice(stem.length, entry.name.length - ext.length).replace(/^[._\-\s]+/, '');
          results.push({
            filePath: path.join(dir, entry.name),
            label: suffix ? `${suffix} (${ext.slice(1).toUpperCase()})` : `Sidecar (${ext.slice(1).toUpperCase()})`,
            ext: ext.slice(1),
          });
        }
      }
      return results;
    } catch {
      return [];
    }
  });

  ipcMain.handle(
    'media:save-screenshot',
    (
      _,
      payload: {
        dataUrl: string;
        seriesTitle: string;
        episodeNumber: number;
        timeSeconds: number;
      }
    ) => {
      const picturesDir = app.getPath('pictures');
      const outDir = path.join(picturesDir, 'Ember Player Screenshots');
      if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
      const safeTitle = payload.seriesTitle.replace(/[<>:"/\\|?*]+/g, '_').slice(0, 48);
      const mins = Math.floor(payload.timeSeconds / 60);
      const secs = Math.floor(payload.timeSeconds % 60);
      const stamp = `${String(mins).padStart(2, '0')}m${String(secs).padStart(2, '0')}s`;
      const fileName = `${safeTitle}_EP${String(payload.episodeNumber).padStart(2, '0')}_${stamp}_${Date.now() % 10000}.png`;
      const outPath = path.join(outDir, fileName);
      const base64 = payload.dataUrl.replace(/^data:image\/\w+;base64,/, '');
      fs.writeFileSync(outPath, Buffer.from(base64, 'base64'));
      return { filePath: outPath };
    }
  );

  ipcMain.handle('shell:reveal-path', async (_, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return false;
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      await shell.openPath(targetPath);
    } else {
      shell.showItemInFolder(targetPath);
    }
    return true;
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
        clearEpisodeId?: string;
      }
    ) =>
      store.updateSeriesWatermarks(
        payload.seriesId,
        payload.watermarks,
        payload.enabled,
        payload.mode,
        payload.clearEpisodeId
      ) || null
  );

  ipcMain.handle(
    'watermark:update-episode',
    (
      _,
      payload: {
        seriesId: string;
        episodeId: string;
        watermarks?: WatermarkRegion[];
      }
    ) =>
      store.updateEpisodeWatermarks(payload.seriesId, payload.episodeId, payload.watermarks) ||
      null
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
        sendDesktopNotification('Ember Player — Export Complete', `Saved clean copy to ${path.basename(res.filePath)}`);
        return { canceled: false, outputPath: res.filePath };
      } catch (err: any) {
        sendProgress({
          taskId,
          type: 'export',
          status: 'error',
          progress: 100,
          message: err?.message || 'Export failed',
        });
        sendDesktopNotification('Ember Player — Export Failed', err?.message || 'Could not export clean copy');
        throw err;
      }
    }
  );

  ipcMain.handle('watermark:cancel-clean', () => {
    if (!activeCleanToken) return false;
    activeCleanToken.cancel();
    return true;
  });

  ipcMain.handle('gpu:get-info', async () => {
    const profile = await detectBestGpuProfile();
    return { label: profile.label, encoder: profile.encoder, isGpu: profile.isGpu };
  });

  ipcMain.handle(
    'watermark:cinema-clean-episode',
    async (
      _,
      payload: {
        seriesId: string;
        episodeId: string;
        replaceOriginal?: boolean;
        regions?: WatermarkRegion[];
      }
    ) => {
      if (activeCleanToken) {
        return { busy: true };
      }
      const series = store.getSeries(payload.seriesId);
      const ep = series?.episodes.find((e) => e.id === payload.episodeId);
      if (!series || !ep || !fs.existsSync(ep.filePath)) return null;

      const taskId = crypto.randomUUID();
      const token = createCancelToken();
      activeCleanToken = token;
      activeCleanTaskId = taskId;

      const replaceOriginal = payload.replaceOriginal !== false;
      const sourceRegions =
        payload.regions !== undefined
          ? payload.regions
          : ep.watermarkOverride !== undefined
          ? ep.watermarkOverride
          : series.watermarks;
      const manualRegions = sourceRegions.filter((w) => w.enabled);

      try {
        const res = await cinemaCleanEpisodeFile({
          inputPath: ep.filePath,
          manualRegions,
          replaceOriginal,
          cancelToken: token,
          onProgress: (progress, message) => {
            sendProgress({
              taskId,
              type: 'batch-clean',
              status: progress >= 100 ? 'done' : 'running',
              progress,
              message: `Ep ${ep.episodeNumber}: ${message}`,
            });
          },
        });

        const updated = store.markEpisodeCleaned(
          series.id,
          ep.id,
          res.outputPath,
          ep.filePath
        );
        sendDesktopNotification(
          'Ember Player — Cinema Clean Complete',
          `${series.title} Ep ${ep.episodeNumber} is now watermark-free.`
        );
        return {
          series: updated || series,
          detectedCount: res.detectedCount,
          skippedClean: res.skippedClean,
          cancelled: false,
        };
      } catch (err: any) {
        if (err instanceof CancelledError || token.cancelled) {
          sendProgress({
            taskId,
            type: 'batch-clean',
            status: 'done',
            progress: 100,
            message: 'Cinema Clean stopped by user',
          });
          return {
            series: store.getSeries(series.id) || series,
            detectedCount: 0,
            skippedClean: false,
            cancelled: true,
          };
        }
        sendProgress({
          taskId,
          type: 'batch-clean',
          status: 'error',
          progress: 100,
          message: err?.message || 'Cinema clean failed',
        });
        sendDesktopNotification(
          'Ember Player — Cinema Clean Failed',
          err?.message || 'An error occurred while cleaning the episode.'
        );
        throw err;
      } finally {
        if (activeCleanTaskId === taskId) {
          activeCleanToken = null;
          activeCleanTaskId = null;
        }
      }
    }
  );

  ipcMain.handle(
    'watermark:cinema-clean-series',
    async (_, payload: { seriesId: string; replaceOriginal?: boolean; forceReclean?: boolean }) =>
      runCinemaCleanSeries(
        payload.seriesId,
        payload.replaceOriginal !== false,
        Boolean(payload.forceReclean)
      )
  );

  // =========================================================================
  // v2.6.0: GHOST ERASE — <=5s Whole-Anime Invisible Inverse-Alpha Matte!
  // =========================================================================
  ipcMain.handle(
    'watermark:ghost-erase-series',
    async (
      _,
      payload: {
        seriesId: string;
        regions?: WatermarkRegion[];
      }
    ) => {
      if (activeCleanToken) {
        return { busy: true as const };
      }
      const series = store.getSeries(payload.seriesId);
      if (!series) return null;

      const taskId = crypto.randomUUID();
      const token = createCancelToken();
      activeCleanToken = token;
      activeCleanTaskId = taskId;

      try {
        const res = await autoDetectAndCalibrateWatermarks({
          seriesId: series.id,
          episodes: series.episodes,
          existingRegions: payload.regions ?? series.watermarks,
          userDataDir: app.getPath('userData'),
          cancelToken: token,
          onProgress: (progress, message) => {
            sendProgress({
              taskId,
              type: 'watermark-detect',
              status: progress >= 100 ? 'done' : 'running',
              progress,
              message,
            });
          },
        });

        if (res.regions.length > 0) {
          const updated = store.updateSeriesWatermarks(
            series.id,
            res.regions,
            true,
            'ghost'
          );
          notifyLibraryChanged();
          return {
            series: updated || series,
            count: res.regions.length,
            autoDetected: res.autoDetected,
            elapsedMs: res.elapsedMs,
            cancelled: false,
          };
        }
        return {
          series,
          count: 0,
          autoDetected: res.autoDetected,
          elapsedMs: res.elapsedMs,
          cancelled: false,
        };
      } catch (err: any) {
        if (err instanceof CancelledError || token.cancelled) {
          sendProgress({
            taskId,
            type: 'watermark-detect',
            status: 'done',
            progress: 100,
            message: 'Ghost Erase calibration cancelled',
          });
          return { series, count: 0, autoDetected: false, elapsedMs: 0, cancelled: true };
        }
        sendProgress({
          taskId,
          type: 'watermark-detect',
          status: 'error',
          progress: 100,
          message: err?.message || 'Ghost Erase calibration failed',
        });
        throw err;
      } finally {
        if (activeCleanTaskId === taskId) {
          activeCleanToken = null;
          activeCleanTaskId = null;
        }
      }
    }
  );

  // =========================================================================
  // v2.6.0: Online Subtitles (#07) + Dialogue Scene Search (#08)
  // =========================================================================
  ipcMain.handle(
    'subs:search-online',
    async (
      _,
      payload: {
        filePath?: string;
        seriesTitle: string;
        episodeNumber?: number;
        season?: string;
        language?: string;
      }
    ) => {
      const apiKey = store.getAll().settings.tracker?.openSubtitlesApiKey;
      return searchOnlineSubtitles({ ...payload, openSubtitlesApiKey: apiKey });
    }
  );

  ipcMain.handle(
    'subs:download-online',
    async (_, payload: { result: any; videoFilePath: string }) => {
      const apiKey = store.getAll().settings.tracker?.openSubtitlesApiKey;
      const savedPath = await downloadOnlineSubtitle({
        result: payload.result,
        videoFilePath: payload.videoFilePath,
        openSubtitlesApiKey: apiKey,
      });
      return { filePath: savedPath };
    }
  );

  ipcMain.handle(
    'subs:search-episode',
    async (
      _,
      payload: {
        videoFilePath: string;
        query: string;
        trackIndex?: number;
        externalSubPath?: string | null;
      }
    ) => searchDialogueInEpisode(payload)
  );

  ipcMain.handle(
    'subs:search-series',
    async (_, payload: { seriesId: string; query: string }) => {
      const series = store.getSeries(payload.seriesId);
      if (!series) return [];
      return searchDialogueAcrossSeries(series.episodes, payload.query);
    }
  );

  // =========================================================================
  // v2.6.0: 2-Way AniList & MAL Auto-Scrobbling (#09)
  // =========================================================================
  ipcMain.handle('tracker:verify-anilist', async (_, token: string) => {
    const viewer = await verifyAniListToken(token);
    const updatedSettings = store.updateSettings({
      tracker: {
        ...(store.getAll().settings.tracker || {}),
        anilistToken: token.trim().replace(/^Bearer\s+/i, ''),
        anilistUsername: viewer.name,
        anilistUserId: viewer.id,
        autoScrobble: true,
      },
    });
    return { viewer, settings: updatedSettings };
  });

  ipcMain.handle('tracker:verify-mal', async (_, token: string) => {
    const user = await verifyMalToken(token);
    const updatedSettings = store.updateSettings({
      tracker: {
        ...(store.getAll().settings.tracker || {}),
        malAccessToken: token.trim().replace(/^Bearer\s+/i, ''),
        malUsername: user.name,
        autoScrobble: true,
      },
    });
    return { user, settings: updatedSettings };
  });

  ipcMain.handle('tracker:disconnect', (_, provider: 'anilist' | 'mal') => {
    const cur = { ...(store.getAll().settings.tracker || {}) };
    if (provider === 'anilist') {
      delete cur.anilistToken;
      delete cur.anilistUsername;
      delete cur.anilistUserId;
    } else {
      delete cur.malAccessToken;
      delete cur.malUsername;
    }
    return store.updateSettings({ tracker: cur });
  });

  ipcMain.handle(
    'tracker:scrobble-episode',
    async (
      _,
      payload: {
        seriesId: string;
        episodeId: string;
        overrideEpisodeNumber?: number;
      }
    ) => {
      const lib = store.getAll();
      const tracker = lib.settings.tracker;
      if (!tracker || (!tracker.anilistToken && !tracker.malAccessToken)) {
        return { syncedAnilist: false, syncedMal: false, message: 'No tracker connected' };
      }
      const series = store.getSeries(payload.seriesId);
      const ep = series?.episodes.find((e) => e.id === payload.episodeId);
      if (!series || !ep) {
        return { syncedAnilist: false, syncedMal: false, message: 'Episode not found' };
      }
      const epNum =
        typeof payload.overrideEpisodeNumber === 'number'
          ? payload.overrideEpisodeNumber
          : ep.episodeNumber;
      const res = await scrobbleToTrackers({
        tracker,
        seriesTitle: series.title,
        anilistId: series.anilistId,
        malId: series.malId,
        episodeNumber: epNum,
        totalEpisodes: series.episodes.length,
        ratingFiveStar: series.rating,
      });
      const updated = store.markEpisodeScrobbled(series.id, ep.id, {
        anilist: res.syncedAnilist ? true : undefined,
        mal: res.syncedMal ? true : undefined,
        anilistId: res.resolvedAnilistId,
        malId: res.resolvedMalId,
      });
      return { ...res, series: updated || series };
    }
  );

  ipcMain.handle('shell:open-external', (_, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return shell.openExternal(url);
    }
    return Promise.resolve();
  });

  // =========================================================================
  // v2.6.0: Episode Guide, Story Arcs, Filler-Skip & Franchise Timeline (#10, #12)
  // =========================================================================
  ipcMain.handle('guide:fetch-series', async (_, seriesId: string) => {
    const all = store.getAll().series;
    const series = store.getSeries(seriesId);
    if (!series) return null;
    const guide = await fetchSeriesEpisodeGuide(series, all);
    const updated = store.applySeriesGuide(series.id, {
      anilistId: guide.anilistId,
      malId: guide.malId,
      tvmazeId: guide.tvmazeId,
      franchiseRelations: guide.franchiseRelations,
      episodePatches: guide.episodePatches,
    });
    notifyLibraryChanged();
    return {
      series: updated || series,
      enrichedCount: guide.enrichedCount,
      fillerCount: guide.fillerCount,
      relationsCount: guide.franchiseRelations.length,
    };
  });

  ipcMain.handle(
    'guide:set-episode-canon',
    (
      _,
      payload: {
        seriesId: string;
        episodeId: string;
        canonStatus: Episode['canonStatus'];
      }
    ) =>
      store.updateEpisodeCanonStatus(
        payload.seriesId,
        payload.episodeId,
        payload.canonStatus
      ) || null
  );

  // =========================================================================
  // v2.6.0: Phone Couch Remote & Wi-Fi Companion Stream (#14)
  // =========================================================================
  ipcMain.handle('remote:get-status', () => {
    return (
      remoteServer?.getStatus() || {
        enabled: false,
        port: 0,
        pin: '',
        urls: [],
        connectedClients: 0,
      }
    );
  });

  ipcMain.handle('remote:set-enabled', async (_, enabled: boolean) => {
    store.updateSettings({ remoteEnabled: enabled });
    if (!remoteServer) {
      return { enabled: false, port: 0, pin: '', urls: [], connectedClients: 0 };
    }
    if (enabled) {
      return remoteServer.start();
    }
    remoteServer.stop();
    return remoteServer.getStatus();
  });

  ipcMain.handle('intro:cancel-scan', () => {
    if (!activeIntroToken) return false;
    activeIntroToken.cancel();
    return true;
  });

  ipcMain.handle(
    'intro:scan-series',
    async (_, payload: string | { seriesId: string; season?: string }) => {
      if (typeof payload === 'string') {
        return runIntroScanSeries(payload);
      }
      return runIntroScanSeries(payload.seriesId, payload.season);
    }
  );

  ipcMain.handle(
    'intro:scan-outros',
    async (_, payload: string | { seriesId: string; season?: string }) => {
      if (typeof payload === 'string') {
        return runOutroScanSeries(payload);
      }
      return runOutroScanSeries(payload.seriesId, payload.season);
    }
  );

  ipcMain.handle(
    'intro:update-episode',
    (_, payload: { seriesId: string; episodeId: string; intro?: any }) =>
      store.updateEpisodeIntro(payload.seriesId, payload.episodeId, payload.intro) || null
  );

  ipcMain.handle(
    'intro:update-episode-outro',
    (_, payload: { seriesId: string; episodeId: string; outro?: any }) =>
      store.updateEpisodeOutro(payload.seriesId, payload.episodeId, payload.outro) || null
  );

  ipcMain.handle('settings:update', (_, partial) => store.updateSettings(partial));

  ipcMain.handle('updater:check', () => checkForUpdates());

  ipcMain.handle('updater:cancel-download', () => {
    if (!activeUpdateController) return false;
    activeUpdateController.cancel();
    return true;
  });

  ipcMain.handle(
    'updater:download-install',
    async (
      _,
      payload: {
        downloadUrl: string;
        assetName?: string;
        latestVersion?: string;
        releaseNotes?: string;
        updateMode?: 'hot-delta' | 'full-installer';
        patchUrl?: string;
        manifestUrl?: string;
      }
    ) => {
      if (updateDownloadInProgress) {
        return;
      }
      updateDownloadInProgress = true;
      const controller = createUpdateDownloadController();
      activeUpdateController = controller;
      const taskId = crypto.randomUUID();
      let latestUpdateDetails: TaskProgress['updateDetails'] | undefined;
      try {
        await downloadAndInstallUpdate(
          payload.downloadUrl,
          payload.assetName,
          (progress, message, details) => {
            latestUpdateDetails = details;
            sendProgress({
              taskId,
              type: 'update-download',
              status: progress >= 100 ? 'done' : 'running',
              progress,
              message,
              updateDetails: details,
            });
          },
          {
            latestVersion: payload.latestVersion,
            releaseNotes: payload.releaseNotes,
            updateMode: payload.updateMode,
            patchUrl: payload.patchUrl,
            manifestUrl: payload.manifestUrl,
            controller,
          }
        );
      } catch (err: any) {
        updateDownloadInProgress = false;
        if (err instanceof UpdateCancelledError || controller.cancelled) {
          sendProgress({
            taskId,
            type: 'update-download',
            status: 'done',
            progress: 100,
            message: 'Update download cancelled',
            updateDetails: latestUpdateDetails
              ? { ...latestUpdateDetails, stage: 'cancelled' }
              : undefined,
          });
          return;
        }
        sendProgress({
          taskId,
          type: 'update-download',
          status: 'error',
          progress: 100,
          message: err?.message || 'Update download failed',
          updateDetails: latestUpdateDetails
            ? { ...latestUpdateDetails, stage: 'error' }
            : undefined,
        });
        throw err;
      } finally {
        if (activeUpdateController === controller) {
          activeUpdateController = null;
        }
      }
    }
  );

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
  ipcMain.handle('window:set-always-on-top', (_, flag: boolean) => {
    if (!mainWindow) return false;
    mainWindow.setAlwaysOnTop(flag, 'floating');
    return mainWindow.isAlwaysOnTop();
  });
  ipcMain.handle('window:is-always-on-top', () => {
    return mainWindow ? mainWindow.isAlwaysOnTop() : false;
  });

  ipcMain.on('argon:renderer-ready', () => {
    rendererReady = true;
    while (rendererReadyWaiters.length > 0) {
      const fn = rendererReadyWaiters.shift();
      fn?.();
    }
    flushPendingCliInvocation();
  });

  ipcMain.on('argon:state-update', (_, state: ArgonRendererState) => {
    if (state && typeof state === 'object') {
      latestRendererState = state;
    }
  });
}
