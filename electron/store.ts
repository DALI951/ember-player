import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { AppSettings, Episode, LibraryData, Series, WatermarkMode, WatermarkRegion } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  seekSeconds: 10,
  introSkipMode: 'auto',
  autoPlayNext: true,
  defaultVolume: 0.9,
  watermarkDefaultMode: 'inpaint',
  introScanMaxMinutes: 6,
};

export class LibraryStore {
  private filePath: string;
  private backupFilePath: string;
  private mirrorFilePath: string;
  private data: LibraryData;

  constructor(userDataDir: string) {
    if (!fs.existsSync(userDataDir)) {
      fs.mkdirSync(userDataDir, { recursive: true });
    }
    this.filePath = path.join(userDataDir, 'library.json');
    this.backupFilePath = path.join(userDataDir, 'library.json.bak');

    const mirrorDir = path.join(os.homedir(), '.ember-player');
    try {
      if (!fs.existsSync(mirrorDir)) {
        fs.mkdirSync(mirrorDir, { recursive: true });
      }
    } catch {
      // ignore if homedir is somehow restricted
    }
    this.mirrorFilePath = path.join(mirrorDir, 'library.json');

    this.data = this.load();
    // Ensure mirror is synced right after load so future updates always have a copy
    if (this.data.series.length > 0 && !fs.existsSync(this.mirrorFilePath)) {
      this.writeMirror();
    }
  }

  private tryReadLibrary(candidatePath: string): LibraryData | null {
    try {
      if (!fs.existsSync(candidatePath)) return null;
      const raw = fs.readFileSync(candidatePath, 'utf-8');
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw) as Partial<LibraryData>;
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        series: Array.isArray(parsed.series) ? parsed.series : [],
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      };
    } catch (err) {
      console.warn(`Could not read library candidate ${candidatePath}:`, err);
      return null;
    }
  }

  private load(): LibraryData {
    // 1) Try primary userData/library.json
    const primary = this.tryReadLibrary(this.filePath);
    if (primary && primary.series.length > 0) {
      return primary;
    }

    // 2) Auto-recover from persistent backups if primary is missing or empty (e.g., after an update)
    const legacyAppData = path.join(path.dirname(path.dirname(this.filePath)), 'ember-player', 'library.json');
    const fallbacks = [this.mirrorFilePath, this.backupFilePath, legacyAppData];

    for (const candidate of fallbacks) {
      if (path.resolve(candidate) === path.resolve(this.filePath)) continue;
      const recovered = this.tryReadLibrary(candidate);
      if (recovered && recovered.series.length > 0) {
        console.log(`Recovered library metadata (${recovered.series.length} series) from ${candidate}`);
        // Persist recovered data back to primary immediately
        this.data = recovered;
        this.save();
        return recovered;
      }
    }

    if (primary) return primary;

    return {
      series: [],
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  private writeMirror(): void {
    try {
      const mirrorDir = path.dirname(this.mirrorFilePath);
      if (!fs.existsSync(mirrorDir)) {
        fs.mkdirSync(mirrorDir, { recursive: true });
      }
      const tmp = `${this.mirrorFilePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmp, this.mirrorFilePath);
    } catch (err) {
      console.warn('Failed to write persistent mirror library backup:', err);
    }
  }

  private save(): void {
    const serialized = JSON.stringify(this.data, null, 2);
    try {
      if (fs.existsSync(this.filePath)) {
        try {
          fs.copyFileSync(this.filePath, this.backupFilePath);
        } catch {
          // ignore backup copy failure
        }
      }
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, serialized, 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('Failed to save library.json:', err);
    }
    // Always mirror to ~/.ember-player/library.json so updates never wipe user metadata
    this.writeMirror();
  }

  public getBackupPaths(): { primaryPath: string; mirrorPath: string } {
    return {
      primaryPath: this.filePath,
      mirrorPath: this.mirrorFilePath,
    };
  }

  public exportBackupToFile(destPath: string): void {
    fs.writeFileSync(destPath, JSON.stringify(this.data, null, 2), 'utf-8');
  }

  public importBackupFromFile(srcPath: string): LibraryData {
    const imported = this.tryReadLibrary(srcPath);
    if (!imported) {
      throw new Error('Selected file is not a valid Ember Player library backup.');
    }
    // Merge by series ID so we don't lose anything currently in the library
    const byId = new Map<string, Series>();
    for (const s of this.data.series) {
      byId.set(s.id, s);
    }
    for (const s of imported.series) {
      byId.set(s.id, s);
    }
    this.data = {
      series: Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      settings: { ...DEFAULT_SETTINGS, ...this.data.settings, ...imported.settings },
    };
    this.save();
    return this.data;
  }

  public getAll(): LibraryData {
    return this.data;
  }

  public getSeries(seriesId: string): Series | undefined {
    return this.data.series.find((s) => s.id === seriesId);
  }

  public createSeries(
    title: string,
    type: 'anime' | 'series',
    episodes: Episode[],
    rootFolder?: string
  ): Series {
    const now = Date.now();
    const sorted = sortEpisodesNaturally(episodes);
    const series: Series = {
      id: crypto.randomUUID(),
      title: title.trim() || 'Untitled Series',
      type,
      rootFolder,
      coverPath: sorted[0]?.thumbnailPath,
      createdAt: now,
      updatedAt: now,
      episodes: sorted,
      watermarks: [],
      watermarkRemovalEnabled: true,
      watermarkMode: this.data.settings.watermarkDefaultMode,
    };
    this.data.series.unshift(series);
    this.save();
    return series;
  }

  public addEpisodesToSeries(
    seriesId: string,
    newEpisodes: Episode[],
    rootFolder?: string
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const existingPaths = new Set(series.episodes.map((e) => e.filePath.toLowerCase()));
    const filtered = newEpisodes.filter((e) => !existingPaths.has(e.filePath.toLowerCase()));
    series.episodes = sortEpisodesNaturally([...series.episodes, ...filtered]);
    if (rootFolder && !series.rootFolder) {
      series.rootFolder = rootFolder;
    }
    if (!series.coverPath && series.episodes[0]?.thumbnailPath) {
      series.coverPath = series.episodes[0].thumbnailPath;
    }
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public deleteSeries(seriesId: string): boolean {
    const idx = this.data.series.findIndex((s) => s.id === seriesId);
    if (idx === -1) return false;
    this.data.series.splice(idx, 1);
    this.save();
    return true;
  }

  public renameSeries(seriesId: string, title: string, type?: 'anime' | 'series'): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    if (title.trim()) series.title = title.trim();
    if (type) series.type = type;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public removeEpisode(seriesId: string, episodeId: string): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    series.episodes = sortEpisodesNaturally(series.episodes.filter((e) => e.id !== episodeId));
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public removeEpisodes(seriesId: string, episodeIds: string[]): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const removeSet = new Set(episodeIds);
    series.episodes = sortEpisodesNaturally(series.episodes.filter((e) => !removeSet.has(e.id)));
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public applySeriesRelocation(
    seriesId: string,
    newRootFolder: string,
    updatedPathsByEpId: Map<string, { filePath: string; relativePath?: string; season?: string }>,
    extraNewEpisodes: Episode[] = []
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;

    series.rootFolder = newRootFolder;
    for (const ep of series.episodes) {
      const hit = updatedPathsByEpId.get(ep.id);
      if (hit) {
        ep.filePath = hit.filePath;
        if (hit.relativePath !== undefined) ep.relativePath = hit.relativePath;
        if (hit.season !== undefined) ep.season = hit.season;
      }
    }

    if (extraNewEpisodes.length > 0) {
      const existingLower = new Set(series.episodes.map((e) => e.filePath.toLowerCase()));
      const additions = extraNewEpisodes.filter((e) => !existingLower.has(e.filePath.toLowerCase()));
      series.episodes = sortEpisodesNaturally([...series.episodes, ...additions]);
    }

    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateEpisodeProgress(
    seriesId: string,
    episodeId: string,
    position: number,
    duration?: number
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.lastPosition = Math.max(0, position);
    series.lastWatchedEpisodeId = episodeId;
    if (duration && duration > 0) {
      ep.duration = duration;
      ep.watched = position / duration >= 0.92;
    }
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateSeriesWatermarks(
    seriesId: string,
    watermarks: WatermarkRegion[],
    enabled?: boolean,
    mode?: WatermarkMode,
    clearEpisodeId?: string
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    series.watermarks = watermarks;
    if (typeof enabled === 'boolean') {
      series.watermarkRemovalEnabled = enabled;
    }
    if (mode) {
      series.watermarkMode = mode;
    }
    if (clearEpisodeId) {
      const ep = series.episodes.find((e) => e.id === clearEpisodeId);
      if (ep) {
        ep.watermarkOverride = undefined;
      }
    }
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateEpisodeWatermarks(
    seriesId: string,
    episodeId: string,
    watermarks: WatermarkRegion[] | undefined
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.watermarkOverride = watermarks;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public markEpisodeCleaned(
    seriesId: string,
    episodeId: string,
    newFilePath: string,
    originalFilePath?: string
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    if (originalFilePath && !ep.originalFilePath) {
      ep.originalFilePath = originalFilePath;
    }
    ep.filePath = newFilePath;
    ep.watermarkCleaned = true;
    // Clear live override since video itself is now permanently clean
    ep.watermarkOverride = [];
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateEpisodeIntro(
    seriesId: string,
    episodeId: string,
    intro: Episode['intro']
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.intro = intro;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateSeriesIntros(
    seriesId: string,
    introsByEpisodeId: Record<string, Episode['intro']>
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    for (const ep of series.episodes) {
      if (Object.prototype.hasOwnProperty.call(introsByEpisodeId, ep.id)) {
        ep.intro = introsByEpisodeId[ep.id];
      }
    }
    series.introScannedAt = Date.now();
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.data.settings = { ...this.data.settings, ...partial };
    this.save();
    return this.data.settings;
  }
}

export function sortEpisodesNaturally(episodes: Episode[]): Episode[] {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const sorted = [...episodes].sort((a, b) => {
    const sa = a.season || '';
    const sb = b.season || '';
    if (sa !== sb) {
      // Put empty season last if mixed, otherwise natural sort (Season 1, Season 2, ..., Season 10)
      if (!sa) return 1;
      if (!sb) return -1;
      return collator.compare(sa, sb);
    }
    return collator.compare(a.title, b.title);
  });

  // Number episodes sequentially within each season (or overall if no seasons)
  const hasMultipleSeasons = new Set(sorted.map((e) => e.season || '')).size > 1;
  if (hasMultipleSeasons) {
    const seasonCounters = new Map<string, number>();
    return sorted.map((ep) => {
      const key = ep.season || '__root__';
      const next = (seasonCounters.get(key) || 0) + 1;
      seasonCounters.set(key, next);
      return { ...ep, episodeNumber: next };
    });
  }

  return sorted.map((ep, idx) => ({
    ...ep,
    episodeNumber: idx + 1,
  }));
}
