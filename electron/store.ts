import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { AppSettings, Episode, LibraryData, Series, WatermarkRegion } from './types';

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
  private data: LibraryData;

  constructor(userDataDir: string) {
    if (!fs.existsSync(userDataDir)) {
      fs.mkdirSync(userDataDir, { recursive: true });
    }
    this.filePath = path.join(userDataDir, 'library.json');
    this.data = this.load();
  }

  private load(): LibraryData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<LibraryData>;
        return {
          series: Array.isArray(parsed.series) ? parsed.series : [],
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        };
      }
    } catch (err) {
      console.error('Failed to load library.json, starting fresh:', err);
    }
    return {
      series: [],
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  private save(): void {
    try {
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('Failed to save library.json:', err);
    }
  }

  public getAll(): LibraryData {
    return this.data;
  }

  public getSeries(seriesId: string): Series | undefined {
    return this.data.series.find((s) => s.id === seriesId);
  }

  public createSeries(title: string, type: 'anime' | 'series', episodes: Episode[]): Series {
    const now = Date.now();
    const sorted = sortEpisodesNaturally(episodes);
    const series: Series = {
      id: crypto.randomUUID(),
      title: title.trim() || 'Untitled Series',
      type,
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

  public addEpisodesToSeries(seriesId: string, newEpisodes: Episode[]): Series | undefined {
    const series = this.getSeries(seriesId);
    if (!series) return undefined;
    const existingPaths = new Set(series.episodes.map((e) => e.filePath.toLowerCase()));
    const filtered = newEpisodes.filter((e) => !existingPaths.has(e.filePath.toLowerCase()));
    series.episodes = sortEpisodesNaturally([...series.episodes, ...filtered]);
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
    series.episodes = series.episodes.filter((e) => e.id !== episodeId);
    series.episodes.forEach((e, i) => {
      e.episodeNumber = i + 1;
    });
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
      if (position / duration >= 0.92) {
        ep.watched = true;
      } else {
        ep.watched = false;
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
    mode?: 'inpaint' | 'blur' | 'patch'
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
  const sorted = [...episodes].sort((a, b) => collator.compare(a.title, b.title));
  return sorted.map((ep, idx) => ({
    ...ep,
    episodeNumber: idx + 1,
  }));
}
