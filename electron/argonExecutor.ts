import fs from 'fs';
import path from 'path';
import { LibraryStore } from './store';
import { buildEpisodeFromFile } from './probe';
import { checkAllLibraryHealth, scanVideoFolder } from './folderScanner';
import {
  AppSettings,
  AudioPreset,
  Episode,
  Series,
  TaskProgress,
  ThemePreset,
  VideoPreset,
} from './types';
import { ArgonExecuteResult, ArgonRendererState } from './argonBridge';

export interface ArgonExecutorContext {
  store: LibraryStore;
  userDataDir: string;
  focusWindow: () => void;
  getRendererState: () => ArgonRendererState;
  getActiveTask: () => TaskProgress | null;
  sendUiCommand: (
    action: string,
    payload?: Record<string, unknown>
  ) => Promise<ArgonExecuteResult>;
  notifyLibraryChanged: () => void;
  cancelActiveTasks: () => { cancelled: boolean; cancelledJobs: string[] };
  isCleanBusy: () => boolean;
  isIntroBusy: () => boolean;
  startCinemaCleanSeries: (
    seriesId: string,
    replaceOriginal: boolean,
    forceReclean: boolean
  ) => void;
  startIntroScanSeries: (seriesId: string) => void;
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
    rootFolder: s.rootFolder || null,
    lastWatchedAt: s.lastWatchedAt || null,
    lastWatchedEpisodeId: s.lastWatchedEpisodeId || null,
  };
}

export async function executeArgonCommand(
  ctx: ArgonExecutorContext,
  command: string,
  args: Record<string, unknown>
): Promise<ArgonExecuteResult> {
  switch (command) {
    case 'focus_window': {
      ctx.focusWindow();
      return {
        ok: true,
        message: 'Ember Player window brought to the foreground.',
        data: { focused: true },
      };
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
          activeTask: activeTask && activeTask.status === 'running' ? activeTask : null,
          busy: {
            cinemaClean: ctx.isCleanBusy(),
            introScan: ctx.isIntroBusy(),
          },
          library: {
            seriesCount: lib.series.length,
            totalEpisodes,
            watchedEpisodes,
            favoritesCount: lib.series.filter((s) => s.favorite).length,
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
        }
      }

      return {
        ok: true,
        message: `Found ${matchedSeries.length} matching series and ${matchedEpisodes.length} matching episodes for "${args.query}".`,
        data: {
          query: args.query,
          series: matchedSeries,
          episodes: matchedEpisodes.slice(0, 50),
        },
      };
    }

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
        error: 'Specify a valid "section" (home, library, favorites, bookmarks, stats) or "seriesId"/"seriesTitle".',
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
      if (typeof args.episodeId === 'string' && args.episodeId.trim()) {
        targetEp = series.episodes.find((e) => e.id === args.episodeId);
        if (!targetEp) {
          return {
            ok: false,
            statusCode: 404,
            error: `Episode ID "${args.episodeId}" not found in "${series.title}".`,
          };
        }
      } else if (typeof args.episodeNumber === 'number') {
        targetEp = series.episodes.find((e) => e.episodeNumber === args.episodeNumber);
        if (!targetEp) {
          return {
            ok: false,
            statusCode: 404,
            error: `Episode ${args.episodeNumber} not found in "${series.title}".`,
          };
        }
      } else {
        const lastEp = series.lastWatchedEpisodeId
          ? series.episodes.find((e) => e.id === series.lastWatchedEpisodeId)
          : undefined;
        targetEp =
          (lastEp && !lastEp.watched && !missingSet.has(lastEp.id) ? lastEp : undefined) ||
          series.episodes.find((e) => !e.watched && !missingSet.has(e.id)) ||
          series.episodes.find((e) => !missingSet.has(e.id)) ||
          series.episodes[0];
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
        'set_volume',
        'mute',
        'unmute',
        'toggle_mute',
        'set_speed',
        'toggle_fullscreen',
        'skip_intro',
      ]);
      if (!allowed.has(action)) {
        return {
          ok: false,
          statusCode: 400,
          error: `Unsupported playback action "${action}".`,
        };
      }
      return ctx.sendUiCommand('playback_control', {
        action,
        seconds: typeof args.seconds === 'number' ? args.seconds : undefined,
        volume: typeof args.volume === 'number' ? args.volume : undefined,
        speed: typeof args.speed === 'number' ? args.speed : undefined,
      });
    }

    case 'add_bookmark': {
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      const time =
        typeof args.time === 'number' && Number.isFinite(args.time) && args.time >= 0
          ? args.time
          : undefined;
      return ctx.sendUiCommand('add_bookmark', { label, time });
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

    case 'rescan_series_folder': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      if (!series.rootFolder || !fs.existsSync(series.rootFolder)) {
        return {
          ok: false,
          statusCode: 400,
          error: `Root folder for "${series.title}" is missing or not set.`,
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
      } = {};
      if (typeof args.title === 'string' && args.title.trim()) patch.title = args.title.trim();
      if (args.type === 'anime' || args.type === 'series') patch.type = args.type;
      if (typeof args.favorite === 'boolean') patch.favorite = args.favorite;
      if (typeof args.rating === 'number' && Number.isFinite(args.rating)) patch.rating = args.rating;
      if (Array.isArray(args.tags)) patch.tags = args.tags.map((t) => String(t));
      if (typeof args.notes === 'string') patch.notes = args.notes;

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

    case 'set_episode_watched': {
      const { series, error } = resolveSeries(ctx.store, args);
      if (!series) return { ok: false, statusCode: 404, error };
      if (typeof args.watched !== 'boolean') {
        return { ok: false, statusCode: 400, error: '"watched" must be a boolean.' };
      }

      let updated: Series | undefined;
      if (typeof args.episodeId === 'string' && args.episodeId.trim()) {
        updated = ctx.store.setEpisodeWatched(series.id, args.episodeId.trim(), args.watched);
        if (!updated) {
          return { ok: false, statusCode: 404, error: `Episode "${args.episodeId}" not found.` };
        }
      } else if (typeof args.episodeNumber === 'number') {
        const ep = series.episodes.find((e) => e.episodeNumber === args.episodeNumber);
        if (!ep) {
          return {
            ok: false,
            statusCode: 404,
            error: `Episode ${args.episodeNumber} not found in "${series.title}".`,
          };
        }
        updated = ctx.store.setEpisodeWatched(series.id, ep.id, args.watched);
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
      if (series.episodes.length < 2) {
        return {
          ok: false,
          statusCode: 400,
          error: `Intro scanning requires at least 2 episodes ("${series.title}" has ${series.episodes.length}).`,
        };
      }

      ctx.startIntroScanSeries(series.id);
      return {
        ok: true,
        message: `Started background intro scan for "${series.title}".`,
        data: { seriesId: series.id, seriesTitle: series.title, started: true },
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

    case 'update_settings': {
      const partial: Partial<AppSettings> = {};
      const validThemes = new Set<ThemePreset>(['ember', 'gold', 'crimson', 'cyan', 'oled']);
      const validSkip = new Set(['auto', 'button', 'off']);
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
      if (typeof args.autoPlayNext === 'boolean') {
        partial.autoPlayNext = args.autoPlayNext;
      }
      if (typeof args.ambilightEnabled === 'boolean') {
        partial.ambilightEnabled = args.ambilightEnabled;
      }
      if (
        typeof args.seekSeconds === 'number' &&
        Number.isFinite(args.seekSeconds) &&
        args.seekSeconds >= 1 &&
        args.seekSeconds <= 120
      ) {
        partial.seekSeconds = Math.round(args.seekSeconds);
      }
      if (typeof args.audioPreset === 'string' && validAudio.has(args.audioPreset as AudioPreset)) {
        partial.audioPreset = args.audioPreset as AudioPreset;
      }
      if (typeof args.videoPreset === 'string' && validVideo.has(args.videoPreset as VideoPreset)) {
        partial.videoPreset = args.videoPreset as VideoPreset;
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

    default:
      return {
        ok: false,
        statusCode: 404,
        error: `Command "${command}" is not implemented.`,
      };
  }
}
