import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import {
  AppSettings,
  Episode,
  FranchiseRelation,
  LibraryData,
  SceneBookmark,
  Series,
  WatchHistoryDay,
  WatermarkMode,
  WatermarkRegion,
} from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  seekSeconds: 10,
  introSkipMode: 'auto',
  outroSkipMode: 'button',
  autoPlayNext: true,
  upNextCountdownSeconds: 10,
  defaultVolume: 0.9,
  watermarkDefaultMode: 'ghost',
  introScanMaxMinutes: 6,
  theme: 'ember',
  ambilightEnabled: true,
  showHoverThumbnails: true,
  subtitleStyle: {
    fontSize: 105,
    color: '#ffffff',
    bgOpacity: 0.72,
    fontFamily: 'sans',
    bottomOffset: 7,
  },
  audioPreset: 'flat',
  audioEq: [0, 0, 0, 0, 0, 0],
  dialogueBoost: false,
  videoPreset: 'original',
  videoFilters: {
    brightness: 100,
    contrast: 100,
    saturate: 100,
    hue: 0,
    warmth: 0,
    sharpen: 0,
  },
  anime4kMode: 'off',
  anime4kSplitCompare: false,
  nativeAssEnabled: true,
  tracker: { autoScrobble: true },
  remoteEnabled: false,
  gamepadModeEnabled: true,
};

function mergeSettings(raw?: Partial<AppSettings>): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw || {}),
    subtitleStyle: {
      ...DEFAULT_SETTINGS.subtitleStyle,
      ...(raw?.subtitleStyle || {}),
    },
    videoFilters: {
      ...DEFAULT_SETTINGS.videoFilters,
      ...(raw?.videoFilters || {}),
    },
    tracker: {
      ...(DEFAULT_SETTINGS.tracker || {}),
      ...(raw?.tracker || {}),
    },
    audioEq:
      Array.isArray(raw?.audioEq) && raw.audioEq.length === 6
        ? raw.audioEq
        : [...DEFAULT_SETTINGS.audioEq],
  };
}

function getTodayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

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
        settings: mergeSettings(parsed.settings),
        watchHistory: Array.isArray(parsed.watchHistory) ? parsed.watchHistory : [],
      };
    } catch (err) {
      console.warn(`Could not read library candidate ${candidatePath}:`, err);
      return null;
    }
  }

  private load(): LibraryData {
    const primary = this.tryReadLibrary(this.filePath);
    if (primary && primary.series.length > 0) {
      return primary;
    }

    const legacyAppData = path.join(
      path.dirname(path.dirname(this.filePath)),
      'ember-player',
      'library.json'
    );
    const fallbacks = [this.mirrorFilePath, this.backupFilePath, legacyAppData];

    for (const candidate of fallbacks) {
      if (path.resolve(candidate) === path.resolve(this.filePath)) continue;
      const recovered = this.tryReadLibrary(candidate);
      if (recovered && recovered.series.length > 0) {
        console.log(
          `Recovered library metadata (${recovered.series.length} series) from ${candidate}`
        );
        this.data = recovered;
        this.save();
        return recovered;
      }
    }

    if (primary) return primary;

    return {
      series: [],
      settings: mergeSettings(),
      watchHistory: [],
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
          // ignore
        }
      }
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, serialized, 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('Failed to save library.json:', err);
    }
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
    const byId = new Map<string, Series>();
    for (const s of this.data.series) {
      byId.set(s.id, s);
    }
    for (const s of imported.series) {
      byId.set(s.id, s);
    }
    const historyByDate = new Map<string, WatchHistoryDay>();
    for (const h of this.data.watchHistory || []) {
      historyByDate.set(h.date, { ...h });
    }
    for (const h of imported.watchHistory || []) {
      const prev = historyByDate.get(h.date);
      if (prev) {
        prev.seconds = Math.max(prev.seconds, h.seconds);
        prev.episodesCompleted = Math.max(prev.episodesCompleted, h.episodesCompleted);
      } else {
        historyByDate.set(h.date, { ...h });
      }
    }

    this.data = {
      series: Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      settings: mergeSettings({ ...this.data.settings, ...imported.settings }),
      watchHistory: Array.from(historyByDate.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      ),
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

  public renameSeries(
    seriesId: string,
    title: string,
    type?: 'anime' | 'series'
  ): Series | undefined {
    return this.updateSeriesMetadata(seriesId, { title, type });
  }

  public updateSeriesMetadata(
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
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    if (typeof patch.title === 'string' && patch.title.trim()) {
      series.title = patch.title.trim();
    }
    if (patch.type) series.type = patch.type;
    if (typeof patch.favorite === 'boolean') series.favorite = patch.favorite;
    if (typeof patch.rating === 'number') {
      series.rating = patch.rating <= 0 ? undefined : Math.min(5, Math.max(1, Math.round(patch.rating)));
    }
    if (Array.isArray(patch.tags)) {
      series.tags = Array.from(
        new Set(patch.tags.map((t) => t.trim()).filter(Boolean))
      ).slice(0, 12);
    }
    if (typeof patch.notes === 'string') {
      series.notes = patch.notes;
    }
    if (typeof patch.synopsis === 'string') {
      series.synopsis = patch.synopsis.trim() || undefined;
    }
    if (patch.year === null) {
      series.year = undefined;
    } else if (typeof patch.year === 'number' && Number.isFinite(patch.year)) {
      series.year = patch.year;
    }
    if (typeof patch.studio === 'string') {
      series.studio = patch.studio.trim() || undefined;
    }
    if (patch.customCoverPath === null) {
      series.customCoverPath = undefined;
    } else if (typeof patch.customCoverPath === 'string' && patch.customCoverPath) {
      series.customCoverPath = patch.customCoverPath;
    }
    if (patch.bannerPath === null) {
      series.bannerPath = undefined;
    } else if (typeof patch.bannerPath === 'string' && patch.bannerPath) {
      series.bannerPath = patch.bannerPath;
    }
    if (patch.preferredAudioLang === null) {
      series.preferredAudioLang = undefined;
    } else if (typeof patch.preferredAudioLang === 'string') {
      series.preferredAudioLang = patch.preferredAudioLang;
    }
    if (patch.preferredAudioTitle === null) {
      series.preferredAudioTitle = undefined;
    } else if (typeof patch.preferredAudioTitle === 'string') {
      series.preferredAudioTitle = patch.preferredAudioTitle;
    }
    if (patch.preferredSubLang === null) {
      series.preferredSubLang = undefined;
    } else if (typeof patch.preferredSubLang === 'string') {
      series.preferredSubLang = patch.preferredSubLang;
    }
    if (patch.preferredSubTitle === null) {
      series.preferredSubTitle = undefined;
    } else if (typeof patch.preferredSubTitle === 'string') {
      series.preferredSubTitle = patch.preferredSubTitle;
    }
    if (patch.anilistId === null) series.anilistId = undefined;
    else if (typeof patch.anilistId === 'number') series.anilistId = patch.anilistId;
    if (patch.malId === null) series.malId = undefined;
    else if (typeof patch.malId === 'number') series.malId = patch.malId;
    if (patch.tvmazeId === null) series.tvmazeId = undefined;
    else if (typeof patch.tvmazeId === 'number') series.tvmazeId = patch.tvmazeId;
    if (typeof patch.skipFillers === 'boolean') series.skipFillers = patch.skipFillers;
    if (typeof patch.spoilerShield === 'boolean') series.spoilerShield = patch.spoilerShield;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public applySeriesGuide(
    seriesId: string,
    payload: {
      anilistId?: number;
      malId?: number;
      tvmazeId?: number;
      franchiseRelations?: FranchiseRelation[];
      episodePatches: Record<
        string,
        Partial<
          Pick<
            Episode,
            'officialTitle' | 'synopsis' | 'airDate' | 'communityScore' | 'canonStatus' | 'arcName'
          >
        >
      >;
    }
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    if (payload.anilistId) series.anilistId = payload.anilistId;
    if (payload.malId) series.malId = payload.malId;
    if (payload.tvmazeId) series.tvmazeId = payload.tvmazeId;
    if (payload.franchiseRelations && payload.franchiseRelations.length > 0) {
      series.franchiseRelations = payload.franchiseRelations;
    }
    for (const ep of series.episodes) {
      const p = payload.episodePatches[ep.id];
      if (!p) continue;
      if (p.officialTitle) ep.officialTitle = p.officialTitle;
      if (p.synopsis) ep.synopsis = p.synopsis;
      if (p.airDate) ep.airDate = p.airDate;
      if (typeof p.communityScore === 'number') ep.communityScore = p.communityScore;
      if (p.canonStatus) ep.canonStatus = p.canonStatus;
      if (p.arcName) ep.arcName = p.arcName;
    }
    if (series.spoilerShield === undefined) {
      series.spoilerShield = true;
    }
    series.guideFetchedAt = Date.now();
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateEpisodeCanonStatus(
    seriesId: string,
    episodeId: string,
    canonStatus: Episode['canonStatus']
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.canonStatus = canonStatus;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public markEpisodeScrobbled(
    seriesId: string,
    episodeId: string,
    flags: {
      anilist?: boolean;
      mal?: boolean;
      anilistId?: number;
      malId?: number;
    }
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    if (flags.anilistId) series.anilistId = flags.anilistId;
    if (flags.malId) series.malId = flags.malId;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (ep) {
      if (typeof flags.anilist === 'boolean') ep.scrobbledAnilist = flags.anilist;
      if (typeof flags.mal === 'boolean') ep.scrobbledMal = flags.mal;
    }
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public setEpisodeWatched(
    seriesId: string,
    episodeId: string,
    watched: boolean
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.watched = watched;
    ep.watchedAt = watched ? Date.now() : undefined;
    if (!watched) {
      ep.lastPosition = 0;
    } else if (ep.duration > 0) {
      ep.lastPosition = ep.duration;
    }
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public setSeriesWatched(
    seriesId: string,
    watched: boolean,
    season?: string
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const now = Date.now();
    for (const ep of series.episodes) {
      if (season && season !== '__all__' && ep.season !== season) continue;
      ep.watched = watched;
      ep.watchedAt = watched ? now : undefined;
      if (!watched) {
        ep.lastPosition = 0;
      } else if (ep.duration > 0) {
        ep.lastPosition = ep.duration;
      }
    }
    series.updatedAt = now;
    this.save();
    return series;
  }

  public addEpisodeBookmark(
    seriesId: string,
    episodeId: string,
    bookmark: { time: number; label: string; thumbDataUrl?: string }
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    const entry: SceneBookmark = {
      id: crypto.randomUUID(),
      time: Math.max(0, Math.round(bookmark.time * 10) / 10),
      label: bookmark.label.trim() || `Moment`,
      createdAt: Date.now(),
      thumbDataUrl: bookmark.thumbDataUrl,
    };
    const next = [...(ep.bookmarks || []), entry].sort((a, b) => a.time - b.time);
    ep.bookmarks = next;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public removeEpisodeBookmark(
    seriesId: string,
    episodeId: string,
    bookmarkId: string
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.bookmarks = (ep.bookmarks || []).filter((b) => b.id !== bookmarkId);
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public recordWatchTime(
    seriesId: string,
    deltaSeconds: number,
    episodeCompleted = false
  ): WatchHistoryDay[] {
    const safeDelta = Math.max(0, Math.min(3600, Math.round(deltaSeconds)));
    const series = this.getSeries(seriesId);
    if (series && safeDelta > 0) {
      series.totalWatchSeconds = (series.totalWatchSeconds || 0) + safeDelta;
      series.lastWatchedAt = Date.now();
    }

    if (!this.data.watchHistory) this.data.watchHistory = [];
    const today = getTodayDateKey();
    let day = this.data.watchHistory.find((d) => d.date === today);
    if (!day) {
      day = { date: today, seconds: 0, episodesCompleted: 0 };
      this.data.watchHistory.push(day);
    }
    day.seconds += safeDelta;
    if (episodeCompleted) day.episodesCompleted += 1;

    // Keep up to 400 days so the 365-Day Cinema Watch Heatmap stays complete
    if (this.data.watchHistory.length > 400) {
      this.data.watchHistory = this.data.watchHistory.slice(-400);
    }
    this.save();
    return this.data.watchHistory;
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
    const wasWatched = ep.watched;
    ep.lastPosition = Math.max(0, position);
    series.lastWatchedEpisodeId = episodeId;
    series.lastWatchedAt = Date.now();
    if (duration && duration > 0) {
      ep.duration = duration;
      ep.watched = position / duration >= 0.92;
      if (ep.watched && !wasWatched) {
        ep.watchedAt = Date.now();
      }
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

  public updateEpisodeOutro(
    seriesId: string,
    episodeId: string,
    outro: Episode['outro']
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const ep = series.episodes.find((e) => e.id === episodeId);
    if (!ep) return undefined;
    ep.outro = outro;
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateSeriesIntros(
    seriesId: string,
    introsByEpisodeId: Record<string, Episode['intro']>,
    preserveManual = true
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    for (const ep of series.episodes) {
      if (Object.prototype.hasOwnProperty.call(introsByEpisodeId, ep.id)) {
        // Never wipe a user's manually set intro marker during an automatic scan
        if (preserveManual && ep.intro?.source === 'manual') continue;
        ep.intro = introsByEpisodeId[ep.id];
      }
    }
    series.introScannedAt = Date.now();
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateSeriesOutros(
    seriesId: string,
    outrosByEpisodeId: Record<string, Episode['outro']>,
    preserveManual = true
  ): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    for (const ep of series.episodes) {
      if (Object.prototype.hasOwnProperty.call(outrosByEpisodeId, ep.id)) {
        if (preserveManual && ep.outro?.source === 'manual') continue;
        ep.outro = outrosByEpisodeId[ep.id];
      }
    }
    series.outroScannedAt = Date.now();
    series.updatedAt = Date.now();
    this.save();
    return series;
  }

  public updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.data.settings = mergeSettings({
      ...this.data.settings,
      ...partial,
      subtitleStyle: partial.subtitleStyle
        ? { ...this.data.settings.subtitleStyle, ...partial.subtitleStyle }
        : this.data.settings.subtitleStyle,
      videoFilters: partial.videoFilters
        ? { ...this.data.settings.videoFilters, ...partial.videoFilters }
        : this.data.settings.videoFilters,
      tracker: partial.tracker
        ? { ...(this.data.settings.tracker || {}), ...partial.tracker }
        : this.data.settings.tracker,
    });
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
      if (!sa) return 1;
      if (!sb) return -1;
      return collator.compare(sa, sb);
    }
    return collator.compare(a.title, b.title);
  });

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
