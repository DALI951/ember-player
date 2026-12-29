import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { shell } from 'electron';
import { LibraryStore } from './store';
import { buildEpisodeFromFile, probeMedia } from './probe';
import {
  checkAllLibraryHealth,
  matchEpisodesToFolder,
  scanVideoFolder,
} from './folderScanner';
import { guessSeriesTitle } from './titleGuesser';
import { detectBestGpuProfile } from './gpuAccel';
import { exportCleanVideo } from './watermarkDetector';
import { checkForUpdates, downloadAndInstallUpdate } from './updater';
import {
  AppSettings,
  AudioPreset,
  Episode,
  Series,
  SidecarSubtitle,
  TaskProgress,
  ThemePreset,
  VideoPreset,
  WatermarkMode,
  WatermarkRegion,
} from './types';
import { ArgonExecuteResult, ArgonRendererState } from './argonBridge';

const SUB_EXTS = new Set(['.srt', '.ass', '.ssa', '.vtt']);
const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export interface ArgonWindowActions {
  focus: () => void;
  minimize: () => void;
  maximize: () => void;
  unmaximize: () => void;
  toggleMaximize: () => boolean;
  setFullscreen: (flag: boolean) => boolean;
  toggleFullscreen: () => boolean;
  isFullscreen: () => boolean;
  setAlwaysOnTop: (flag: boolean) => boolean;
  isAlwaysOnTop: () => boolean;
}

export interface ArgonExecutorContext {
  store: LibraryStore;
  userDataDir: string;
  documentsDir: string;
  windowActions: ArgonWindowActions;
  getRendererState: () => ArgonRendererState;
  getActiveTask: () => TaskProgress | null;
  sendUiCommand: (
    action: string,
    payload?: Record<string, unknown>
  ) => Promise<ArgonExecuteResult>;
  notifyLibraryChanged: () => void;
  sendProgress: (progress: TaskProgress) => void;
  cancelActiveTasks: () => { cancelled: boolean; cancelledJobs: string[] };
  isCleanBusy: () => boolean;
  isIntroBusy: () => boolean;
  isUpdateBusy: () => boolean;
  setUpdateBusy: (busy: boolean) => void;
  startCinemaCleanSeries: (
    seriesId: string,
    replaceOriginal: boolean,
    forceReclean: boolean
  ) => void;
  startCinemaCleanEpisode: (
    seriesId: string,
    episodeId: string,
    replaceOriginal: boolean
  ) => void;
  startIntroScanSeries: (seriesId: string, season?: string) => void;
}

function resolveSeries(
  store: LibraryStore,
  args: Record<string, unknown>
): { series?: Series; error?: string } {
  const seriesId = typeof args.seriesId === 'string' ? args.seriesId.trim() : '';
  const seriesTitle = typeof args.seriesTitle === 'string' ? args.seriesTitle.trim() : '';

  if (seriesId) {
    const found = store.getSeries(seriesId);
    if (!found) {
      return { error: `Series with ID "${seriesId}" was not found.` };
    }
    return { series: found };
  }

  if (seriesTitle) {
    const all = store.getAll().series;
    const lower = seriesTitle.toLowerCase();
    const exact = all.find((s) => s.title.toLowerCase() === lower);
    if (exact) return { series: exact };
    const partial = all.find((s) => s.title.toLowerCase().includes(lower));
    if (partial) return { series: partial };
    return { error: `No series matching "${seriesTitle}" was found in the library.` };
  }

  return { error: 'Provide either "seriesId" or "seriesTitle".' };
}

function resolveEpisode(
  series: Series,
  args: Record<string, unknown>
): { episode?: Episode; error?: string } {
  const episodeId = typeof args.episodeId === 'string' ? args.episodeId.trim() : '';
  const season = typeof args.season === 'string' ? args.season.trim() : '';
  const episodeNumber =
    typeof args.episodeNumber === 'number' && Number.isFinite(args.episodeNumber)
      ? args.episodeNumber
      : undefined;

  if (episodeId) {
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return { error: `Episode ID "${episodeId}" not found in "${series.title}".` };
    return { episode: ep };
  }

  if (episodeNumber !== undefined) {
    const ep = series.episodes.find(
      (e) => e.episodeNumber === episodeNumber && (!season || e.season === season)
    );
    if (!ep) {
      return {
        error: `Episode ${episodeNumber}${season ? ` (${season})` : ''} not found in "${series.title}".`,
      };
    }
    return { episode: ep };
  }

  return { error: 'Provide either "episodeId" or "episodeNumber".' };
}

function summarizeSeries(s: Series) {
  const watchedCount = s.episodes.filter((e) => e.watched).length;
  return {
    id: s.id,
    title: s.title,
    type: s.type,
    episodeCount: s.episodes.length,
    watchedCount,
    favorite: Boolean(s.favorite),
    rating: s.rating ?? null,
    tags: s.tags || [],
    notes: s.notes || '',
    rootFolder: s.rootFolder || null,
    coverPath: s.customCoverPath || s.coverPath || null,
    hasCustomCover: Boolean(s.customCoverPath),
    watermarkRemovalEnabled: s.watermarkRemovalEnabled,
    watermarkMode: s.watermarkMode,
    lastWatchedAt: s.lastWatchedAt || null,
    lastWatchedEpisodeId: s.lastWatchedEpisodeId || null,
  };
}

function findSidecarSubtitles(videoPath: string): SidecarSubtitle[] {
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
        const suffix = entry.name
          .slice(stem.length, entry.name.length - ext.length)
          .replace(/^[._\-\s]+/, '');
        results.push({
          filePath: path.join(dir, entry.name),
          label: suffix
            ? `${suffix} (${ext.slice(1).toUpperCase()})`
            : `Sidecar (${ext.slice(1).toUpperCase()})`,
          ext: ext.slice(1),
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

export async function executeArgonCommand(
  ctx: ArgonExecutorContext,
  command: string,
  args: Record<string, unknown>
): Promise<ArgonExecuteResult> {
  switch (command) {
    // ── Core Utilities & Window Controls ───────────────────────────────────────
    case 'focus_window': {
      ctx.windowActions.focus();
      return {
        ok: true,
        message: 'Ember Player window brought to the foreground.',
        data: { focused: true },
      };
    }

    case 'window_control': {
      const action = String(args.action || '').trim();
      switch (action) {
        case 'minimize':
          ctx.windowActions.minimize();
          return { ok: true, message: 'Ember Player minimized.', data: { action } };
        case 'maximize':
          ctx.windowActions.maximize();
          return { ok: true, message: 'Ember Player maximized.', data: { action } };
        case 'unmaximize':
          ctx.windowActions.unmaximize();
          return { ok: true, message: 'Ember Player restored.', data: { action } };
        case 'toggle_maximize': {
          const isMax = ctx.windowActions.toggleMaximize();
          return {
            ok: true,
            message: isMax ? 'Ember Player maximized.' : 'Ember Player restored.',
            data: { maximized: isMax },
          };
        }
        case 'fullscreen': {
          const fsState = ctx.windowActions.setFullscreen(true);
          return { ok: true, message: 'Entered fullscreen.', data: { isFullscreen: fsState } };
        }
        case 'exit_fullscreen': {
          const fsState = ctx.windowActions.setFullscreen(false);
          return { ok: true, message: 'Exited fullscreen.', data: { isFullscreen: fsState } };
        }
        case 'toggle_fullscreen': {
          const fsState = ctx.windowActions.toggleFullscreen();
          return {
            ok: true,
            message: fsState ? 'Entered fullscreen.' : 'Exited fullscreen.',
            data: { isFullscreen: fsState },
          };
        }
        case 'set_always_on_top': {
          const flag = Boolean(args.alwaysOnTop);
          const next = ctx.windowActions.setAlwaysOnTop(flag);
          return {
            ok: true,
            message: next ? 'Pinned Ember Player always on top.' : 'Unpinned Ember Player.',
            data: { alwaysOnTop: next },
          };
        }
        case 'toggle_always_on_top': {
          const next = ctx.windowActions.setAlwaysOnTop(!ctx.windowActions.isAlwaysOnTop());
          return {
            ok: true,
            message: next ? 'Pinned Ember Player always on top.' : 'Unpinned Ember Player.',
            data: { alwaysOnTop: next },
          };
        }
        case 'open_series_settings': {
          const { series, error } = resolveSeries(ctx.store, args);
          if (!series) return { ok: false, statusCode: 404, error };
          return ctx.sendUiCommand('window_control', {
            action,
            seriesId: series.id,
            seriesTitle: series.title,
          });
        }
        case 'toggle_sidebar':
        case 'open_settings':
        case 'close_settings':
        case 'open_command_palette':
        case 'close_command_palette':
        case 'open_add_series_modal':
        case 'close_modals':
        case 'go_back':
          return ctx.sendUiCommand('window_control', { action });
        default:
          return {
            ok: false,
            statusCode: 400,
            error: `Unsupported window_control action "${action}".`,
          };
      }
    }

    case 'get_status': {
      const lib = ctx.store.getAll();
      const rendererState = ctx.getRendererState();
      const activeTask = ctx.getActiveTask();
      const totalEpisodes = lib.series.reduce((acc, s) => acc + s.episodes.length, 0);
      const watchedEpisodes = lib.series.reduce(
        (acc, s) => acc + s.episodes.filter((e) => e.watched).length,
        0
      );
      const bookmarksCount = lib.series.reduce(
        (acc, s) => acc + s.episodes.reduce((a, e) => a + (e.bookmarks?.length || 0), 0),
        0
      );

      let summary = `Ember Player is on ${rendererState.view.kind}`;
      if (rendererState.view.kind === 'player' || rendererState.view.kind === 'standalone') {
        const stateWord = rendererState.playback?.playing ? 'Playing' : 'Paused on';
        const epLabel = rendererState.view.episodeNumber
          ? ` Episode ${rendererState.view.episodeNumber}`
          : '';
        summary = `${stateWord} ${rendererState.view.seriesTitle || rendererState.view.episodeTitle || 'video'}${epLabel}.`;
      } else if (rendererState.view.kind === 'series' && rendererState.view.seriesTitle) {
        summary = `Viewing ${rendererState.view.seriesTitle}.`;
      } else if (rendererState.view.section) {
        summary = `Viewing ${rendererState.view.section} (${lib.series.length} series in library).`;
      }

      if (activeTask && activeTask.status === 'running') {
        summary += ` Background task active: ${activeTask.message} (${Math.round(activeTask.progress)}%).`;
      }

      return {
        ok: true,
        message: summary,
        data: {
          view: rendererState.view,
          playback: rendererState.playback || null,
          window: {
            isFullscreen: ctx.windowActions.isFullscreen(),
            alwaysOnTop: ctx.windowActions.isAlwaysOnTop(),
          },
          activeTask: activeTask && activeTask.status === 'running' ? activeTask : null,
          busy: {
            cinemaClean: ctx.isCleanBusy(),
            introScan: ctx.isIntroBusy(),
            updateDownload: ctx.isUpdateBusy(),
          },
          library: {
            seriesCount: lib.series.length,
            totalEpisodes,
            watchedEpisodes,
            favoritesCount: lib.series.filter((s) => s.favorite).length,
            bookmarksCount,
          },
          theme: lib.settings.theme,
        },
      };
    }

    case 'cancel_task': {
      const res = ctx.cancelActiveTasks();
      if (!res.cancelled) {
        return {
          ok: true,
          message: 'No background task is currently running.',
          data: { cancelled: false, cancelledJobs: [] },
        };
      }
      return {
        ok: true,
        message: `Cancelled running task: ${res.cancelledJobs.join(', ')}.`,
        data: res,
      };
    }

    // ── Library, Series, Cover Art & Files ─────────────────────────────────────
    case 'list_library': {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const typeFilter = args.type === 'anime' || args.type === 'series' ? args.type : null;
      const favoritesOnly = Boolean(args.favoritesOnly);

      const items = ctx.store
        .getAll()
        .series.filter((s) => {
          if (typeFilter && s.type !== typeFilter) return false;
          if (favoritesOnly && !s.favorite) return false;
          if (query) {
            const inTitle = s.title.toLowerCase().includes(query);
            const inTags = (s.tags || []).some((t) => t.toLowerCase().includes(query));
            if (!inTitle && !inTags) return false;
          }
          return true;
        })
        .map(summarizeSeries);

      return {
        ok: true,
        message:
          items.length === 0
            ? 'No matching series found in Ember Player.'
            : `Found ${items.length} series in Ember Player.`,
        data: { count: items.length, series: items },
      };
    }

    case 'get_series_details': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const health = checkAllLibraryHealth([series])[series.id];
      const missingSet = new Set(health?.missingEpisodeIds || []);

      return {
        ok: true,
        message: `"${series.title}" has ${series.episodes.length} episodes (${series.episodes.filter((e) => e.watched).length} watched).`,
        data: {
          ...summarizeSeries(series),
          watermarks: series.watermarks,
          health,
          episodes: series.episodes.map((ep) => ({
            id: ep.id,
            episodeNumber: ep.episodeNumber,
            title: ep.title,
            season: ep.season || null,
            filePath: ep.filePath,
            missing: missingSet.has(ep.id),
            duration: ep.duration,
            width: ep.width,
            height: ep.height,
            videoCodec: ep.videoCodec || null,
            lastPosition: ep.lastPosition,
            watched: ep.watched,
            intro: ep.intro || null,
            outro: ep.outro || null,
            watermarkCleaned: Boolean(ep.watermarkCleaned),
            bookmarksCount: ep.bookmarks?.length || 0,
            bookmarks: (ep.bookmarks || []).map((b) => ({
              id: b.id,
              time: b.time,
              label: b.label,
              createdAt: b.createdAt,
            })),
          })),
        },
      };
    }

    case 'search_library': {
      const query = String(args.query || '').trim().toLowerCase();
      if (!query) {
        return { ok: false, statusCode: 400, error: 'Search query cannot be empty.' };
      }

      const matchedSeries: Array<ReturnType<typeof summarizeSeries>> = [];
      const matchedEpisodes: Array<{
        seriesId: string;
        seriesTitle: string;
        episodeId: string;
        episodeNumber: number;
        title: string;
        watched: boolean;
      }> = [];
      const matchedBookmarks: Array<{
        seriesId: string;
        seriesTitle: string;
        episodeId: string;
        episodeNumber: number;
        bookmarkId: string;
        time: number;
        label: string;
      }> = [];

      for (const s of ctx.store.getAll().series) {
        const seriesHit =
          s.title.toLowerCase().includes(query) ||
          (s.notes || '').toLowerCase().includes(query) ||
          (s.tags || []).some((t) => t.toLowerCase().includes(query));
        if (seriesHit) {
          matchedSeries.push(summarizeSeries(s));
        }
        for (const ep of s.episodes) {
          if (ep.title.toLowerCase().includes(query)) {
            matchedEpisodes.push({
              seriesId: s.id,
              seriesTitle: s.title,
              episodeId: ep.id,
              episodeNumber: ep.episodeNumber,
              title: ep.title,
              watched: ep.watched,
            });
          }
          for (const bm of ep.bookmarks || []) {
            if (bm.label.toLowerCase().includes(query)) {
              matchedBookmarks.push({
                seriesId: s.id,
                seriesTitle: s.title,
                episodeId: ep.id,
                episodeNumber: ep.episodeNumber,
                bookmarkId: bm.id,
                time: bm.time,
                label: bm.label,
              });
            }
          }
        }
      }

      return {
        ok: true,
        message: `Found ${matchedSeries.length} series, ${matchedEpisodes.length} episodes, and ${matchedBookmarks.length} bookmarks matching "${args.query}".`,
        data: {
          query: args.query,
          series: matchedSeries,
          episodes: matchedEpisodes.slice(0, 50),
          bookmarks: matchedBookmarks.slice(0, 50),
        },
      };
    }

    case 'check_library_health': {
      let targetSeries = ctx.store.getAll().series;
      if (args.seriesId || args.seriesTitle) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        targetSeries = [series];
      }
      const healthMap = checkAllLibraryHealth(targetSeries);
      const totalMissing = Object.values(healthMap).reduce((acc, h) => acc + h.missingCount, 0);
      return {
        ok: true,
        message:
          totalMissing === 0
            ? 'All library video files are healthy and accessible on disk.'
            : `Found ${totalMissing} missing video file${totalMissing === 1 ? '' : 's'} across ${Object.values(healthMap).filter((h) => h.missingCount > 0).length} series.`,
        data: { totalMissing, health: healthMap },
      };
    }

    case 'import_folder': {
      const folderPath = String(args.folderPath || '').trim();
      if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
        return {
          ok: false,
          statusCode: 404,
          error: `Folder not found: "${folderPath}".`,
        };
      }

      const scan = scanVideoFolder(folderPath);
      if (scan.files.length === 0) {
        return {
          ok: false,
          statusCode: 400,
          error: `No supported video files were found in "${folderPath}".`,
        };
      }

      const episodes: Episode[] = [];
      for (let i = 0; i < scan.files.length; i++) {
        const f = scan.files[i];
        const ep = await buildEpisodeFromFile(f.filePath, ctx.userDataDir, i, {
          season: f.season,
          relativePath: f.relativePath,
        });
        episodes.push(ep);
      }

      let resultSeries: Series | undefined;
      let createdNew = false;

      if (typeof args.seriesId === 'string' && args.seriesId.trim()) {
        resultSeries = ctx.store.addEpisodesToSeries(args.seriesId.trim(), episodes, folderPath);
        if (!resultSeries) {
          return {
            ok: false,
            statusCode: 404,
            error: `Target series "${args.seriesId}" not found.`,
          };
        }
      } else {
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim()
            : scan.suggestedName || path.basename(folderPath);
        const type = args.type === 'series' ? 'series' : 'anime';
        resultSeries = ctx.store.createSeries(title, type, episodes, folderPath);
        createdNew = true;
      }

      ctx.notifyLibraryChanged();
      await ctx
        .sendUiCommand('navigate', {
          seriesId: resultSeries.id,
          seriesTitle: resultSeries.title,
        })
        .catch(() => {});

      if (Boolean(args.autoScanIntros) && resultSeries.episodes.length >= 2 && !ctx.isIntroBusy()) {
        ctx.startIntroScanSeries(resultSeries.id);
      }

      return {
        ok: true,
        message: createdNew
          ? `Imported "${resultSeries.title}" with ${resultSeries.episodes.length} episodes.`
          : `Added episodes from folder to "${resultSeries.title}" (now ${resultSeries.episodes.length} episodes).`,
        data: {
          createdNew,
          series: summarizeSeries(resultSeries),
        },
      };
    }

    case 'import_files': {
      const rawPaths = Array.isArray(args.filePaths)
        ? args.filePaths.map((p) => String(p).trim()).filter(Boolean)
        : [];
      if (rawPaths.length === 0) {
        return { ok: false, statusCode: 400, error: 'Provide at least one path in "filePaths".' };
      }
      const validPaths = rawPaths.filter((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (validPaths.length === 0) {
        return { ok: false, statusCode: 404, error: 'None of the provided filePaths exist on disk.' };
      }

      const episodes: Episode[] = [];
      for (let i = 0; i < validPaths.length; i++) {
        const ep = await buildEpisodeFromFile(validPaths[i], ctx.userDataDir, i);
        episodes.push(ep);
      }

      let resultSeries: Series | undefined;
      let createdNew = false;

      if (args.seriesId || args.seriesTitle) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        resultSeries = ctx.store.addEpisodesToSeries(series.id, episodes);
      } else {
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim()
            : guessSeriesTitle(validPaths);
        const type = args.type === 'series' ? 'series' : 'anime';
        const rootFolder = path.dirname(validPaths[0]);
        resultSeries = ctx.store.createSeries(title, type, episodes, rootFolder);
        createdNew = true;
      }

      if (!resultSeries) {
        return { ok: false, statusCode: 500, error: 'Failed to import video files.' };
      }

      ctx.notifyLibraryChanged();
      await ctx
        .sendUiCommand('navigate', {
          seriesId: resultSeries.id,
          seriesTitle: resultSeries.title,
        })
        .catch(() => {});

      return {
        ok: true,
        message: createdNew
          ? `Created "${resultSeries.title}" with ${episodes.length} video file${episodes.length === 1 ? '' : 's'}.`
          : `Added ${episodes.length} episode${episodes.length === 1 ? '' : 's'} to "${resultSeries.title}".`,
        data: { createdNew, series: summarizeSeries(resultSeries) },
      };
    }

    case 'rescan_series_folder': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      if (!series.rootFolder || !fs.existsSync(series.rootFolder)) {
        return {
          ok: false,
          statusCode: 400,
          error: `Root folder for "${series.title}" is missing or not set. Use relocate_series instead.`,
        };
      }

      const scan = scanVideoFolder(series.rootFolder);
      const existingLower = new Set(series.episodes.map((e) => e.filePath.toLowerCase()));
      const newFiles = scan.files.filter((f) => !existingLower.has(f.filePath.toLowerCase()));

      if (newFiles.length === 0) {
        return {
          ok: true,
          message: `"${series.title}" is up to date — no new videos found.`,
          data: { seriesId: series.id, addedCount: 0, totalEpisodes: series.episodes.length },
        };
      }

      const newEpisodes: Episode[] = [];
      for (let i = 0; i < newFiles.length; i++) {
        const nf = newFiles[i];
        const ep = await buildEpisodeFromFile(nf.filePath, ctx.userDataDir, i, {
          season: nf.season,
          relativePath: nf.relativePath,
        });
        newEpisodes.push(ep);
      }

      const updated = ctx.store.addEpisodesToSeries(series.id, newEpisodes, series.rootFolder);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Added ${newEpisodes.length} new episode${newEpisodes.length === 1 ? '' : 's'} to "${series.title}".`,
        data: {
          seriesId: series.id,
          addedCount: newEpisodes.length,
          totalEpisodes: updated?.episodes.length || series.episodes.length,
        },
      };
    }

    case 'relocate_series': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const folderPath = String(args.folderPath || '').trim();
      if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
        return { ok: false, statusCode: 404, error: `New folder not found: "${folderPath}".` };
      }

      const includeNewFiles = args.includeNewFiles !== false;
      const scan = scanVideoFolder(folderPath);
      const { matched, unmatchedEpisodeIds, unmatchedNewFiles } = matchEpisodesToFolder(
        series,
        scan
      );

      const extraEpisodes: Episode[] = [];
      if (includeNewFiles && unmatchedNewFiles.length > 0) {
        for (let i = 0; i < unmatchedNewFiles.length; i++) {
          const nf = unmatchedNewFiles[i];
          const ep = await buildEpisodeFromFile(nf.filePath, ctx.userDataDir, i, {
            season: nf.season,
            relativePath: nf.relativePath,
          });
          extraEpisodes.push(ep);
        }
      }

      const updated = ctx.store.applySeriesRelocation(
        series.id,
        folderPath,
        matched,
        extraEpisodes
      );
      if (!updated) {
        return { ok: false, statusCode: 500, error: 'Failed to relocate series.' };
      }
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Relocated "${updated.title}": matched ${matched.size} files, added ${extraEpisodes.length} new, ${unmatchedEpisodeIds.length} still missing.`,
        data: {
          series: summarizeSeries(updated),
          relocatedCount: matched.size,
          addedCount: extraEpisodes.length,
          stillMissingCount: unmatchedEpisodeIds.length,
        },
      };
    }

    case 'update_series': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };

      const patch: {
        title?: string;
        type?: 'anime' | 'series';
        favorite?: boolean;
        rating?: number;
        tags?: string[];
        notes?: string;
        customCoverPath?: string | null;
      } = {};
      if (typeof args.title === 'string' && args.title.trim()) patch.title = args.title.trim();
      if (args.type === 'anime' || args.type === 'series') patch.type = args.type;
      if (typeof args.favorite === 'boolean') patch.favorite = args.favorite;
      if (typeof args.rating === 'number' && Number.isFinite(args.rating)) patch.rating = args.rating;
      if (Array.isArray(args.tags)) patch.tags = args.tags.map((t) => String(t));
      if (typeof args.notes === 'string') patch.notes = args.notes;
      if (args.customCoverPath === null || args.customCoverPath === '') {
        patch.customCoverPath = null;
      } else if (typeof args.customCoverPath === 'string' && args.customCoverPath.trim()) {
        const imgPath = args.customCoverPath.trim();
        if (!fs.existsSync(imgPath) || !fs.statSync(imgPath).isFile()) {
          return { ok: false, statusCode: 404, error: `Cover image file not found: "${imgPath}".` };
        }
        patch.customCoverPath = imgPath;
      }

      if (Object.keys(patch).length === 0) {
        return { ok: false, statusCode: 400, error: 'No metadata fields provided to update.' };
      }

      const updated = ctx.store.updateSeriesMetadata(series.id, patch);
      if (!updated) {
        return { ok: false, statusCode: 404, error: 'Series not found.' };
      }
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Updated "${updated.title}".`,
        data: { series: summarizeSeries(updated) },
      };
    }

    case 'set_series_cover': {
      if (Boolean(args.useCurrentFrame)) {
        return ctx.sendUiCommand('playback_control', { action: 'set_frame_as_cover' });
      }

      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };

      if (Boolean(args.reset)) {
        const updated = ctx.store.updateSeriesMetadata(series.id, { customCoverPath: null });
        if (!updated) return { ok: false, statusCode: 500, error: 'Failed to reset cover.' };
        ctx.notifyLibraryChanged();
        return {
          ok: true,
          message: `Reset cover photo for "${updated.title}" to default.`,
          data: { series: summarizeSeries(updated) },
        };
      }

      const imagePath = typeof args.imagePath === 'string' ? args.imagePath.trim() : '';
      if (!imagePath) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Provide "imagePath", or set "useCurrentFrame": true, or "reset": true.',
        };
      }
      if (!fs.existsSync(imagePath) || !fs.statSync(imagePath).isFile()) {
        return { ok: false, statusCode: 404, error: `Cover image file not found: "${imagePath}".` };
      }
      const ext = path.extname(imagePath).toLowerCase();
      if (!IMG_EXTS.has(ext)) {
        return {
          ok: false,
          statusCode: 400,
          error: `Unsupported image format "${ext}". Supported: .png, .jpg, .jpeg, .webp, .gif.`,
        };
      }

      const updated = ctx.store.updateSeriesMetadata(series.id, { customCoverPath: imagePath });
      if (!updated) return { ok: false, statusCode: 500, error: 'Failed to update cover photo.' };
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Updated cover photo for "${updated.title}".`,
        data: { series: summarizeSeries(updated), customCoverPath: imagePath },
      };
    }

    case 'set_episode_watched': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      if (typeof args.watched !== 'boolean') {
        return { ok: false, statusCode: 400, error: '"watched" must be a boolean.' };
      }

      let updated: Series | undefined;
      if (args.episodeId || args.episodeNumber !== undefined) {
        const { episode, error: epErr } = resolveEpisode(series, args);
        if (!episode) return { ok: false, statusCode: 404, error: epErr };
        updated = ctx.store.setEpisodeWatched(series.id, episode.id, args.watched);
      } else {
        const season = typeof args.season === 'string' ? args.season : undefined;
        updated = ctx.store.setSeriesWatched(series.id, args.watched, season);
      }

      if (!updated) {
        return { ok: false, statusCode: 500, error: 'Failed to update watched state.' };
      }
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Marked ${args.episodeNumber ? `Episode ${args.episodeNumber} of ` : ''}"${updated.title}" as ${args.watched ? 'watched' : 'unwatched'}.`,
        data: { series: summarizeSeries(updated) },
      };
    }

    case 'update_episode_progress': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const { episode, error: epErr } = resolveEpisode(series, args);
      if (!episode) return { ok: false, statusCode: 404, error: epErr };
      const position = Number(args.position);
      if (!Number.isFinite(position) || position < 0) {
        return { ok: false, statusCode: 400, error: '"position" must be a non-negative number.' };
      }
      const updated = ctx.store.updateEpisodeProgress(series.id, episode.id, position);
      if (!updated) return { ok: false, statusCode: 500, error: 'Failed to update progress.' };
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Updated resume position for "${series.title}" Episode ${episode.episodeNumber} to ${Math.round(position)}s.`,
        data: { seriesId: series.id, episodeId: episode.id, position },
      };
    }

    case 'remove_episode': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };

      if (Boolean(args.removeMissing)) {
        const health = checkAllLibraryHealth([series])[series.id];
        const missingIds = health?.missingEpisodeIds || [];
        if (missingIds.length === 0) {
          return {
            ok: true,
            message: `No missing episodes found in "${series.title}".`,
            data: { removedCount: 0 },
          };
        }
        const updated = ctx.store.removeEpisodes(series.id, missingIds);
        ctx.notifyLibraryChanged();
        return {
          ok: true,
          message: `Removed ${missingIds.length} missing episode${missingIds.length === 1 ? '' : 's'} from "${series.title}".`,
          data: { removedCount: missingIds.length, series: updated ? summarizeSeries(updated) : null },
        };
      }

      const { episode, error: epErr } = resolveEpisode(series, args);
      if (!episode) return { ok: false, statusCode: 404, error: epErr };

      const updated = ctx.store.removeEpisode(series.id, episode.id);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Removed Episode ${episode.episodeNumber} ("${episode.title}") from "${series.title}".`,
        data: { removedEpisodeId: episode.id, series: updated ? summarizeSeries(updated) : null },
      };
    }

    case 'delete_series': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };

      const deleted = ctx.store.deleteSeries(series.id);
      if (!deleted) {
        return { ok: false, statusCode: 404, error: 'Series could not be deleted.' };
      }
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Removed "${series.title}" from the Ember Player library.`,
        data: { deleted: true, seriesId: series.id, title: series.title },
      };
    }

    case 'reveal_in_explorer': {
      let targetPath = typeof args.path === 'string' ? args.path.trim() : '';
      if (!targetPath && (args.seriesId || args.seriesTitle)) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        if (args.episodeId || args.episodeNumber !== undefined) {
          const { episode, error: epErr } = resolveEpisode(series, args);
          if (!episode) return { ok: false, statusCode: 404, error: epErr };
          targetPath = episode.filePath;
        } else {
          targetPath = series.rootFolder || series.episodes[0]?.filePath || '';
        }
      }

      if (!targetPath || !fs.existsSync(targetPath)) {
        return { ok: false, statusCode: 404, error: `Path does not exist: "${targetPath}".` };
      }

      const stat = fs.statSync(targetPath);
      if (stat.isDirectory()) {
        await shell.openPath(targetPath);
      } else {
        shell.showItemInFolder(targetPath);
      }
      return {
        ok: true,
        message: `Revealed "${path.basename(targetPath)}" in File Explorer.`,
        data: { path: targetPath },
      };
    }

    // ── Bookmarks & Watch Stats ────────────────────────────────────────────────
    case 'list_bookmarks': {
      let targetSeries = ctx.store.getAll().series;
      if (args.seriesId || args.seriesTitle) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        targetSeries = [series];
      }

      const bookmarks: Array<{
        bookmarkId: string;
        seriesId: string;
        seriesTitle: string;
        episodeId: string;
        episodeNumber: number;
        episodeTitle: string;
        time: number;
        label: string;
        createdAt: number;
      }> = [];

      for (const s of targetSeries) {
        for (const ep of s.episodes) {
          for (const bm of ep.bookmarks || []) {
            bookmarks.push({
              bookmarkId: bm.id,
              seriesId: s.id,
              seriesTitle: s.title,
              episodeId: ep.id,
              episodeNumber: ep.episodeNumber,
              episodeTitle: ep.title,
              time: bm.time,
              label: bm.label,
              createdAt: bm.createdAt,
            });
          }
        }
      }

      return {
        ok: true,
        message: `Found ${bookmarks.length} scene bookmark${bookmarks.length === 1 ? '' : 's'}.`,
        data: { count: bookmarks.length, bookmarks },
      };
    }

    case 'add_bookmark': {
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      const time =
        typeof args.time === 'number' && Number.isFinite(args.time) && args.time >= 0
          ? args.time
          : undefined;

      // If seriesId/seriesTitle specified, add directly to store without requiring active player
      if (args.seriesId || args.seriesTitle) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        const { episode, error: epErr } = resolveEpisode(series, args);
        if (!episode) return { ok: false, statusCode: 404, error: epErr };
        const bookmarkTime = time ?? episode.lastPosition ?? 0;
        const bmLabel = label || `Moment at ${Math.round(bookmarkTime)}s`;
        const updated = ctx.store.addEpisodeBookmark(series.id, episode.id, {
          time: bookmarkTime,
          label: bmLabel,
        });
        if (!updated) return { ok: false, statusCode: 500, error: 'Failed to add bookmark.' };
        ctx.notifyLibraryChanged();
        return {
          ok: true,
          message: `Bookmarked "${bmLabel}" in "${series.title}" Episode ${episode.episodeNumber}.`,
          data: { seriesId: series.id, episodeId: episode.id, time: bookmarkTime, label: bmLabel },
        };
      }

      return ctx.sendUiCommand('add_bookmark', { label, time });
    }

    case 'remove_bookmark': {
      const bookmarkId = String(args.bookmarkId || '').trim();
      let seriesId = typeof args.seriesId === 'string' ? args.seriesId.trim() : '';
      let episodeId = typeof args.episodeId === 'string' ? args.episodeId.trim() : '';

      if (!seriesId || !episodeId) {
        for (const s of ctx.store.getAll().series) {
          for (const ep of s.episodes) {
            if ((ep.bookmarks || []).some((b) => b.id === bookmarkId)) {
              seriesId = s.id;
              episodeId = ep.id;
              break;
            }
          }
          if (seriesId && episodeId) break;
        }
      }

      if (!seriesId || !episodeId) {
        return { ok: false, statusCode: 404, error: `Bookmark "${bookmarkId}" not found.` };
      }

      const updated = ctx.store.removeEpisodeBookmark(seriesId, episodeId, bookmarkId);
      if (!updated) return { ok: false, statusCode: 404, error: 'Bookmark not found.' };
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: 'Scene bookmark removed.',
        data: { removed: true, bookmarkId, seriesId, episodeId },
      };
    }

    case 'get_watch_stats': {
      const lib = ctx.store.getAll();
      const history = lib.watchHistory || [];
      const totalSeconds = history.reduce((a, d) => a + d.seconds, 0);
      const totalCompleted = history.reduce((a, d) => a + d.episodesCompleted, 0);
      const topSeries = [...lib.series]
        .sort((a, b) => (b.totalWatchSeconds || 0) - (a.totalWatchSeconds || 0))
        .slice(0, 10)
        .map((s) => ({
          id: s.id,
          title: s.title,
          totalWatchSeconds: s.totalWatchSeconds || 0,
          watchedEpisodes: s.episodes.filter((e) => e.watched).length,
          totalEpisodes: s.episodes.length,
        }));

      const hours = Math.round((totalSeconds / 3600) * 10) / 10;
      return {
        ok: true,
        message: `Total watch time is ${hours} hours with ${totalCompleted} episodes completed across ${lib.series.length} series.`,
        data: {
          totalWatchSeconds: totalSeconds,
          totalWatchHours: hours,
          totalEpisodesCompleted: totalCompleted,
          recentDays: history.slice(-30),
          topSeries,
        },
      };
    }

    // ── Navigation & Live Playback Controls ────────────────────────────────────
    case 'navigate': {
      const validSections = new Set(['home', 'library', 'favorites', 'bookmarks', 'stats']);
      if (typeof args.section === 'string' && validSections.has(args.section)) {
        return ctx.sendUiCommand('navigate', { section: args.section });
      }
      if (args.seriesId || args.seriesTitle) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        return ctx.sendUiCommand('navigate', { seriesId: series.id, seriesTitle: series.title });
      }
      return {
        ok: false,
        statusCode: 400,
        error:
          'Specify a valid "section" (home, library, favorites, bookmarks, stats) or "seriesId"/"seriesTitle".',
      };
    }

    case 'play_series': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      if (series.episodes.length === 0) {
        return {
          ok: false,
          statusCode: 400,
          error: `Series "${series.title}" has no episodes to play.`,
        };
      }

      const health = checkAllLibraryHealth([series])[series.id];
      const missingSet = new Set(health?.missingEpisodeIds || []);

      let targetEp: Episode | undefined;
      if (args.episodeId || args.episodeNumber !== undefined) {
        const resolved = resolveEpisode(series, args);
        if (!resolved.episode) {
          return { ok: false, statusCode: 404, error: resolved.error };
        }
        targetEp = resolved.episode;
      } else {
        const season = typeof args.season === 'string' ? args.season.trim() : '';
        const candidates = season
          ? series.episodes.filter((e) => e.season === season)
          : series.episodes;
        const lastEp = series.lastWatchedEpisodeId
          ? candidates.find((e) => e.id === series.lastWatchedEpisodeId)
          : undefined;
        targetEp =
          (lastEp && !lastEp.watched && !missingSet.has(lastEp.id) ? lastEp : undefined) ||
          candidates.find((e) => !e.watched && !missingSet.has(e.id)) ||
          candidates.find((e) => !missingSet.has(e.id)) ||
          candidates[0];
      }

      if (!targetEp) {
        return { ok: false, statusCode: 404, error: `No playable episode found in "${series.title}".` };
      }

      const startAt =
        typeof args.startAt === 'number' && Number.isFinite(args.startAt) && args.startAt >= 0
          ? args.startAt
          : undefined;

      return ctx.sendUiCommand('play_series', {
        seriesId: series.id,
        seriesTitle: series.title,
        episodeId: targetEp.id,
        episodeNumber: targetEp.episodeNumber,
        episodeTitle: targetEp.title,
        startAt,
      });
    }

    case 'play_file': {
      const filePath = String(args.filePath || '').trim();
      if (!filePath || !fs.existsSync(filePath)) {
        return {
          ok: false,
          statusCode: 404,
          error: `Video file does not exist: "${filePath}".`,
        };
      }
      if (!fs.statSync(filePath).isFile()) {
        return {
          ok: false,
          statusCode: 400,
          error: `Path is not a file: "${filePath}". Use import_folder for folders.`,
        };
      }
      return ctx.sendUiCommand('play_file', { filePath });
    }

    case 'playback_control': {
      const action = String(args.action || '').trim();
      const allowed = new Set([
        'play',
        'pause',
        'toggle',
        'next_episode',
        'prev_episode',
        'seek',
        'seek_relative',
        'frame_forward',
        'frame_backward',
        'skip_intro',
        'skip_outro',
        'set_volume',
        'mute',
        'unmute',
        'toggle_mute',
        'set_audio_track',
        'set_audio_preset',
        'set_audio_eq',
        'set_speed',
        'set_subtitle_track',
        'load_external_subtitle',
        'set_subtitle_delay',
        'set_video_preset',
        'set_video_filters',
        'set_aspect_mode',
        'set_zoom',
        'toggle_flip',
        'rotate',
        'reset_picture',
        'take_screenshot',
        'set_frame_as_cover',
        'toggle_pip',
        'toggle_fullscreen',
        'toggle_stats_hud',
        'toggle_shortcuts',
        'set_ab_loop',
        'set_sleep_timer',
        'open_panel',
      ]);
      if (!allowed.has(action)) {
        return {
          ok: false,
          statusCode: 400,
          error: `Unsupported playback action "${action}".`,
        };
      }
      if (action === 'load_external_subtitle') {
        const subPath = String(args.filePath || '').trim();
        if (!subPath || !fs.existsSync(subPath)) {
          return { ok: false, statusCode: 404, error: `Subtitle file not found: "${subPath}".` };
        }
      }
      return ctx.sendUiCommand('playback_control', args);
    }

    case 'get_player_tracks': {
      return ctx.sendUiCommand('get_player_tracks', {});
    }

    case 'probe_media': {
      const filePath = String(args.filePath || '').trim();
      if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        return { ok: false, statusCode: 404, error: `Video file not found: "${filePath}".` };
      }
      const info = await probeMedia(filePath);
      const sidecarSubtitles = findSidecarSubtitles(filePath);
      return {
        ok: true,
        message: `Probed "${path.basename(filePath)}" (${info.width}x${info.height}, ${info.videoCodec}, ${info.audioTracks.length} audio tracks, ${info.subtitleTracks.length} embedded subs).`,
        data: { filePath, mediaInfo: info, sidecarSubtitles },
      };
    }

    // ── Intro / Outro & Watermark Studio ───────────────────────────────────────
    case 'scan_series_intros': {
      if (ctx.isIntroBusy()) {
        return {
          ok: false,
          statusCode: 409,
          error: 'An intro scan is already running. Check get_status or call cancel_task first.',
        };
      }
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const season = typeof args.season === 'string' && args.season.trim() ? args.season.trim() : undefined;
      const targetEps = season
        ? series.episodes.filter((e) => e.season === season)
        : series.episodes;
      if (targetEps.length === 0) {
        return {
          ok: false,
          statusCode: 404,
          error: season
            ? `No episodes found in season "${season}" for "${series.title}".`
            : `"${series.title}" has no episodes to scan.`,
        };
      }

      ctx.startIntroScanSeries(series.id, season);
      return {
        ok: true,
        message: season
          ? `Started smart intro scan for "${series.title}" (${season}).`
          : `Started smart per-season intro scan for "${series.title}".`,
        data: {
          seriesId: series.id,
          seriesTitle: series.title,
          season: season || null,
          episodeCount: targetEps.length,
          started: true,
        },
      };
    }

    case 'set_episode_intro': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const { episode, error: epErr } = resolveEpisode(series, args);
      if (!episode) return { ok: false, statusCode: 404, error: epErr };

      if (Boolean(args.clear)) {
        ctx.store.updateEpisodeIntro(series.id, episode.id, undefined);
        ctx.notifyLibraryChanged();
        return {
          ok: true,
          message: `Cleared intro segment for "${series.title}" Episode ${episode.episodeNumber}.`,
          data: { seriesId: series.id, episodeId: episode.id, intro: null },
        };
      }

      const start = Number(args.start);
      const end = Number(args.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Provide valid numeric "start" and "end" seconds (end > start), or "clear": true.',
        };
      }

      const intro = { start, end, confidence: 1, source: 'manual' as const };
      ctx.store.updateEpisodeIntro(series.id, episode.id, intro);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Set intro for "${series.title}" Episode ${episode.episodeNumber} (${start}s – ${end}s).`,
        data: { seriesId: series.id, episodeId: episode.id, intro },
      };
    }

    case 'set_episode_outro': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const { episode, error: epErr } = resolveEpisode(series, args);
      if (!episode) return { ok: false, statusCode: 404, error: epErr };

      if (Boolean(args.clear)) {
        ctx.store.updateEpisodeOutro(series.id, episode.id, undefined);
        ctx.notifyLibraryChanged();
        return {
          ok: true,
          message: `Cleared outro segment for "${series.title}" Episode ${episode.episodeNumber}.`,
          data: { seriesId: series.id, episodeId: episode.id, outro: null },
        };
      }

      const start = Number(args.start);
      const end = Number(args.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Provide valid numeric "start" and "end" seconds (end > start), or "clear": true.',
        };
      }

      const outro = { start, end, confidence: 1, source: 'manual' as const };
      ctx.store.updateEpisodeOutro(series.id, episode.id, outro);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Set outro for "${series.title}" Episode ${episode.episodeNumber} (${start}s – ${end}s).`,
        data: { seriesId: series.id, episodeId: episode.id, outro },
      };
    }

    case 'update_watermarks': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };

      const normalizeRegions = (raw: unknown): WatermarkRegion[] => {
        if (!Array.isArray(raw)) return series.watermarks;
        return raw
          .filter((r) => r && typeof r === 'object')
          .map((r: any) => ({
            id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID(),
            x: Math.max(0, Math.min(1, Number(r.x) || 0)),
            y: Math.max(0, Math.min(1, Number(r.y) || 0)),
            width: Math.max(0.005, Math.min(1, Number(r.width) || 0.1)),
            height: Math.max(0.005, Math.min(1, Number(r.height) || 0.05)),
            enabled: r.enabled !== false,
            source: (r.source === 'ai' ? 'ai' : 'manual') as 'ai' | 'manual',
            startTime: typeof r.startTime === 'number' ? r.startTime : undefined,
            endTime: typeof r.endTime === 'number' ? r.endTime : undefined,
          }));
      };

      if (args.episodeId || args.episodeNumber !== undefined) {
        const { episode, error: epErr } = resolveEpisode(series, args);
        if (!episode) return { ok: false, statusCode: 404, error: epErr };
        const override = Boolean(args.clearOverride) ? undefined : normalizeRegions(args.regions);
        ctx.store.updateEpisodeWatermarks(series.id, episode.id, override);
        ctx.notifyLibraryChanged();
        return {
          ok: true,
          message: Boolean(args.clearOverride)
            ? `Cleared episode watermark override for "${series.title}" Episode ${episode.episodeNumber}.`
            : `Updated episode watermark regions for "${series.title}" Episode ${episode.episodeNumber}.`,
          data: { seriesId: series.id, episodeId: episode.id, regions: override ?? null },
        };
      }

      const validModes = new Set<WatermarkMode>(['inpaint', 'blur', 'patch']);
      const mode =
        typeof args.mode === 'string' && validModes.has(args.mode as WatermarkMode)
          ? (args.mode as WatermarkMode)
          : undefined;
      const enabled = typeof args.enabled === 'boolean' ? args.enabled : undefined;
      const regions = Array.isArray(args.regions) ? normalizeRegions(args.regions) : series.watermarks;

      const updated = ctx.store.updateSeriesWatermarks(series.id, regions, enabled, mode);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Updated watermark settings for "${series.title}".`,
        data: {
          seriesId: series.id,
          enabled: updated?.watermarkRemovalEnabled,
          mode: updated?.watermarkMode,
          regionCount: updated?.watermarks.length || 0,
        },
      };
    }

    case 'cinema_clean_episode': {
      if (ctx.isCleanBusy()) {
        return {
          ok: false,
          statusCode: 409,
          error: 'Cinema Clean is already running. Check get_status or call cancel_task first.',
        };
      }
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      const { episode, error: epErr } = resolveEpisode(series, args);
      if (!episode) return { ok: false, statusCode: 404, error: epErr };
      if (!fs.existsSync(episode.filePath)) {
        return { ok: false, statusCode: 404, error: `Episode file missing: "${episode.filePath}".` };
      }

      const replaceOriginal = args.replaceOriginal !== false;
      ctx.startCinemaCleanEpisode(series.id, episode.id, replaceOriginal);
      return {
        ok: true,
        message: `Started GPU Cinema Clean for "${series.title}" Episode ${episode.episodeNumber}.`,
        data: {
          seriesId: series.id,
          episodeId: episode.id,
          episodeNumber: episode.episodeNumber,
          replaceOriginal,
          started: true,
        },
      };
    }

    case 'cinema_clean_series': {
      if (ctx.isCleanBusy()) {
        return {
          ok: false,
          statusCode: 409,
          error: 'Cinema Clean is already running. Check get_status or call cancel_task first.',
        };
      }
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };

      const replaceOriginal = args.replaceOriginal !== false;
      const forceReclean = Boolean(args.forceReclean);
      ctx.startCinemaCleanSeries(series.id, replaceOriginal, forceReclean);

      return {
        ok: true,
        message: `Started GPU Cinema Clean for "${series.title}".`,
        data: {
          seriesId: series.id,
          seriesTitle: series.title,
          replaceOriginal,
          forceReclean,
          started: true,
        },
      };
    }

    case 'export_clean_video': {
      const outputPath = String(args.outputPath || '').trim();
      if (!outputPath) {
        return { ok: false, statusCode: 400, error: 'Missing required "outputPath".' };
      }

      let inputPath = typeof args.filePath === 'string' ? args.filePath.trim() : '';
      let regions: WatermarkRegion[] = [];

      if (!inputPath && (args.seriesId || args.seriesTitle)) {
        const { series, error } = resolveSeries(ctx.store, args);
        if (!series) return { ok: false, statusCode: 404, error };
        const { episode, error: epErr } = resolveEpisode(series, args);
        if (!episode) return { ok: false, statusCode: 404, error: epErr };
        inputPath = episode.filePath;
        regions =
          episode.watermarkOverride !== undefined ? episode.watermarkOverride : series.watermarks;
      }

      if (!inputPath || !fs.existsSync(inputPath)) {
        return { ok: false, statusCode: 404, error: `Input video file not found: "${inputPath}".` };
      }

      if (Array.isArray(args.regions)) {
        regions = (args.regions as any[])
          .filter((r) => r && typeof r === 'object')
          .map((r) => ({
            id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID(),
            x: Math.max(0, Math.min(1, Number(r.x) || 0)),
            y: Math.max(0, Math.min(1, Number(r.y) || 0)),
            width: Math.max(0.005, Math.min(1, Number(r.width) || 0.1)),
            height: Math.max(0.005, Math.min(1, Number(r.height) || 0.05)),
            enabled: r.enabled !== false,
            source: 'manual',
          }));
      }

      const enabledRegions = regions.filter((r) => r.enabled);
      if (enabledRegions.length === 0) {
        return {
          ok: false,
          statusCode: 400,
          error: 'No enabled watermark regions to remove. Specify "regions" or configure watermarks first.',
        };
      }

      const taskId = crypto.randomUUID();
      exportCleanVideo(inputPath, outputPath, enabledRegions, (progress, message) => {
        ctx.sendProgress({
          taskId,
          type: 'export',
          status: progress >= 100 ? 'done' : 'running',
          progress,
          message,
        });
      }).catch((err: any) => {
        ctx.sendProgress({
          taskId,
          type: 'export',
          status: 'error',
          progress: 100,
          message: err?.message || 'Export failed',
        });
      });

      return {
        ok: true,
        message: `Started exporting clean video to "${path.basename(outputPath)}".`,
        data: { inputPath, outputPath, regionCount: enabledRegions.length, started: true },
      };
    }

    // ── Settings, Backups & App Updates ────────────────────────────────────────
    case 'get_settings': {
      const settings = ctx.store.getAll().settings;
      const backups = ctx.store.getBackupPaths();
      const gpu = await detectBestGpuProfile().catch(() => ({
        label: 'CPU',
        encoder: 'libx264',
        isGpu: false,
      }));
      return {
        ok: true,
        message: `Current theme is ${settings.theme}, GPU encoder is ${gpu.label}.`,
        data: {
          settings,
          backups,
          gpu: { label: gpu.label, encoder: gpu.encoder, isGpu: gpu.isGpu },
        },
      };
    }

    case 'update_settings': {
      const partial: Partial<AppSettings> = {};
      const validThemes = new Set<ThemePreset>(['ember', 'gold', 'crimson', 'cyan', 'oled']);
      const validSkip = new Set(['auto', 'button', 'off']);
      const validWmModes = new Set<WatermarkMode>(['inpaint', 'blur', 'patch']);
      const validAudio = new Set<AudioPreset>(['flat', 'cinema', 'vocal', 'bass', 'night']);
      const validVideo = new Set<VideoPreset>([
        'original',
        'anime-vivid',
        'cinema',
        'oled',
        'night',
        'hdr',
      ]);

      if (typeof args.theme === 'string' && validThemes.has(args.theme as ThemePreset)) {
        partial.theme = args.theme as ThemePreset;
      }
      if (typeof args.introSkipMode === 'string' && validSkip.has(args.introSkipMode)) {
        partial.introSkipMode = args.introSkipMode as 'auto' | 'button' | 'off';
      }
      if (typeof args.outroSkipMode === 'string' && validSkip.has(args.outroSkipMode)) {
        partial.outroSkipMode = args.outroSkipMode as 'auto' | 'button' | 'off';
      }
      if (typeof args.autoPlayNext === 'boolean') partial.autoPlayNext = args.autoPlayNext;
      if (typeof args.ambilightEnabled === 'boolean') partial.ambilightEnabled = args.ambilightEnabled;
      if (typeof args.showHoverThumbnails === 'boolean') {
        partial.showHoverThumbnails = args.showHoverThumbnails;
      }
      if (
        typeof args.seekSeconds === 'number' &&
        Number.isFinite(args.seekSeconds) &&
        args.seekSeconds >= 1 &&
        args.seekSeconds <= 120
      ) {
        partial.seekSeconds = Math.round(args.seekSeconds);
      }
      if (
        typeof args.upNextCountdownSeconds === 'number' &&
        Number.isFinite(args.upNextCountdownSeconds) &&
        args.upNextCountdownSeconds >= 3 &&
        args.upNextCountdownSeconds <= 30
      ) {
        partial.upNextCountdownSeconds = Math.round(args.upNextCountdownSeconds);
      }
      if (typeof args.defaultVolume === 'number' && Number.isFinite(args.defaultVolume)) {
        const norm = args.defaultVolume > 2 ? args.defaultVolume / 100 : args.defaultVolume;
        partial.defaultVolume = Math.max(0, Math.min(2, norm));
      }
      if (
        typeof args.watermarkDefaultMode === 'string' &&
        validWmModes.has(args.watermarkDefaultMode as WatermarkMode)
      ) {
        partial.watermarkDefaultMode = args.watermarkDefaultMode as WatermarkMode;
      }
      if (
        typeof args.introScanMaxMinutes === 'number' &&
        Number.isFinite(args.introScanMaxMinutes) &&
        args.introScanMaxMinutes >= 2 &&
        args.introScanMaxMinutes <= 15
      ) {
        partial.introScanMaxMinutes = Math.round(args.introScanMaxMinutes);
      }
      if (typeof args.audioPreset === 'string' && validAudio.has(args.audioPreset as AudioPreset)) {
        partial.audioPreset = args.audioPreset as AudioPreset;
      }
      if (Array.isArray(args.audioEq) && args.audioEq.length === 6) {
        partial.audioEq = args.audioEq.map((v) =>
          Math.max(-12, Math.min(12, Number(v) || 0))
        );
      }
      if (typeof args.videoPreset === 'string' && validVideo.has(args.videoPreset as VideoPreset)) {
        partial.videoPreset = args.videoPreset as VideoPreset;
      }
      if (args.subtitleStyle && typeof args.subtitleStyle === 'object' && !Array.isArray(args.subtitleStyle)) {
        const cur = ctx.store.getAll().settings.subtitleStyle;
        const patchSub = args.subtitleStyle as Record<string, unknown>;
        partial.subtitleStyle = {
          fontSize: typeof patchSub.fontSize === 'number' ? patchSub.fontSize : cur.fontSize,
          color: typeof patchSub.color === 'string' ? patchSub.color : cur.color,
          bgOpacity: typeof patchSub.bgOpacity === 'number' ? patchSub.bgOpacity : cur.bgOpacity,
          fontFamily:
            patchSub.fontFamily === 'sans' ||
            patchSub.fontFamily === 'bold' ||
            patchSub.fontFamily === 'serif' ||
            patchSub.fontFamily === 'mono'
              ? patchSub.fontFamily
              : cur.fontFamily,
          bottomOffset:
            typeof patchSub.bottomOffset === 'number' ? patchSub.bottomOffset : cur.bottomOffset,
        };
      }
      if (args.videoFilters && typeof args.videoFilters === 'object' && !Array.isArray(args.videoFilters)) {
        const cur = ctx.store.getAll().settings.videoFilters;
        const vf = args.videoFilters as Record<string, unknown>;
        partial.videoFilters = {
          brightness: typeof vf.brightness === 'number' ? vf.brightness : cur.brightness,
          contrast: typeof vf.contrast === 'number' ? vf.contrast : cur.contrast,
          saturate: typeof vf.saturate === 'number' ? vf.saturate : cur.saturate,
          hue: typeof vf.hue === 'number' ? vf.hue : cur.hue,
          warmth: typeof vf.warmth === 'number' ? vf.warmth : cur.warmth,
          sharpen: typeof vf.sharpen === 'number' ? vf.sharpen : cur.sharpen,
        };
      }

      if (Object.keys(partial).length === 0) {
        return { ok: false, statusCode: 400, error: 'No valid settings fields provided.' };
      }

      const updated = ctx.store.updateSettings(partial);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Updated Ember Player settings (${Object.keys(partial).join(', ')}).`,
        data: { settings: updated },
      };
    }

    case 'export_library_backup': {
      const destPath =
        typeof args.destPath === 'string' && args.destPath.trim()
          ? args.destPath.trim()
          : path.join(
              ctx.documentsDir || os.homedir(),
              `ember-player-library-backup-${new Date().toISOString().slice(0, 10)}.json`
            );
      const dir = path.dirname(destPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      ctx.store.exportBackupToFile(destPath);
      return {
        ok: true,
        message: `Exported library backup to "${path.basename(destPath)}".`,
        data: { filePath: destPath },
      };
    }

    case 'import_library_backup': {
      const srcPath = String(args.srcPath || '').trim();
      if (!srcPath || !fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
        return { ok: false, statusCode: 404, error: `Backup file not found: "${srcPath}".` };
      }
      const restored = ctx.store.importBackupFromFile(srcPath);
      ctx.notifyLibraryChanged();
      return {
        ok: true,
        message: `Restored backup (${restored.series.length} series now in library).`,
        data: { seriesCount: restored.series.length },
      };
    }

    case 'check_for_updates': {
      const info = await checkForUpdates();
      return {
        ok: true,
        message: info.hasUpdate
          ? `Update available: Ember Player v${info.latestVersion} (current v${info.currentVersion}).`
          : `Ember Player v${info.currentVersion} is up to date.`,
        data: { ...info },
      };
    }

    case 'install_update': {
      if (ctx.isUpdateBusy()) {
        return {
          ok: false,
          statusCode: 409,
          error: 'An update download is already in progress.',
        };
      }
      const info = await checkForUpdates();
      if (!info.hasUpdate || !info.downloadUrl) {
        return {
          ok: true,
          message: `Ember Player v${info.currentVersion} is already up to date.`,
          data: { hasUpdate: false, currentVersion: info.currentVersion },
        };
      }

      ctx.setUpdateBusy(true);
      const taskId = crypto.randomUUID();
      downloadAndInstallUpdate(info.downloadUrl, info.assetName, (progress, message) => {
        ctx.sendProgress({
          taskId,
          type: 'update-download',
          status: progress >= 100 ? 'done' : 'running',
          progress,
          message,
        });
      }).catch((err: any) => {
        ctx.setUpdateBusy(false);
        ctx.sendProgress({
          taskId,
          type: 'update-download',
          status: 'error',
          progress: 100,
          message: err?.message || 'Update download failed',
        });
      });

      return {
        ok: true,
        message: `Downloading Ember Player v${info.latestVersion} update installer.`,
        data: {
          started: true,
          latestVersion: info.latestVersion,
          assetName: info.assetName || null,
        },
      };
    }

    default:
      return {
        ok: false,
        statusCode: 404,
        error: `Command "${command}" is not implemented.`,
      };
  }
}
