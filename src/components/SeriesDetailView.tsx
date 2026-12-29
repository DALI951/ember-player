import React, { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Plus,
  Sparkles,
  CheckCircle2,
  Circle,
  Clock,
  Trash2,
  Loader2,
  Settings,
  AlertTriangle,
  FolderSync,
  FolderInput,
  Layers,
  Wand2,
  Square,
  ChevronLeft,
  Minimize,
  Heart,
  Star,
  Bookmark,
  FolderOpen,
  Search,
  LayoutGrid,
  List,
  Image as ImageIcon,
  CheckCheck,
  RefreshCw,
  FastForward,
  BookOpen,
  Eye,
  EyeOff,
  Shield,
  Link2,
  Filter,
} from 'lucide-react';
import { Episode, Series, SeriesFileHealth } from '../types';
import { MetadataFetcherModal } from './MetadataFetcherModal';
import {
  formatBytes,
  formatDurationHuman,
  formatResolutionBadge,
  formatTime,
  getThumbUrl,
} from '../utils/format';

interface SeriesDetailViewProps {
  series: Series;
  health?: SeriesFileHealth;
  serverPort: number;
  isFullscreen?: boolean;
  onBack: () => void;
  onExitFullscreen?: () => void;
  onPlayEpisode: (series: Series, episode: Episode, startAt?: number) => void;
  onAddEpisodes: (seriesId: string) => Promise<void>;
  onAddFolder: (seriesId: string) => Promise<void>;
  onRemoveEpisode: (seriesId: string, episodeId: string) => Promise<void>;
  onRemoveMissing: (seriesId: string, episodeIds: string[]) => Promise<void>;
  onRelocateSeries: (seriesId: string, includeNewFiles: boolean) => Promise<void>;
  onDeleteSeries: (seriesId: string) => Promise<void>;
  onOpenSeriesSettings: (series: Series) => void;
  onUpdateSeriesMeta: (
    seriesId: string,
    patch: {
      favorite?: boolean;
      rating?: number;
      customCoverPath?: string | null;
      skipFillers?: boolean;
      spoilerShield?: boolean;
    }
  ) => Promise<void>;
  onSetEpisodeWatched: (seriesId: string, episodeId: string, watched: boolean) => Promise<void>;
  onSetSeriesWatched: (seriesId: string, watched: boolean, season?: string) => Promise<void>;
  onScanIntros: (seriesId: string, season?: string) => Promise<void>;
  onScanOutros: (seriesId: string, season?: string) => Promise<void>;
  isScanningIntros: boolean;
  onCancelIntroScan: () => Promise<void>;
  onOpenTaskDetails?: () => void;
  onRescanFolder?: (seriesId: string) => Promise<void>;
  onSeriesUpdated?: (updated: Series) => void;
  onGhostEraseSeries?: (seriesId: string) => Promise<void>;
  onSelectSeriesById?: (seriesId: string) => void;
  onNotify?: (msg: string) => void;
  onCinemaCleanAll: (seriesId: string) => Promise<void>;
  isCleaning: boolean;
  onCancelClean: () => Promise<void>;
}

export const SeriesDetailView: React.FC<SeriesDetailViewProps> = ({
  series,
  health,
  serverPort,
  isFullscreen = false,
  onBack,
  onExitFullscreen,
  onPlayEpisode,
  onAddEpisodes,
  onAddFolder,
  onRemoveEpisode,
  onRemoveMissing,
  onRelocateSeries,
  onDeleteSeries,
  onOpenSeriesSettings,
  onUpdateSeriesMeta,
  onSetEpisodeWatched,
  onSetSeriesWatched,
  onScanIntros,
  onScanOutros,
  isScanningIntros,
  onCancelIntroScan,
  onOpenTaskDetails,
  onRescanFolder,
  onSeriesUpdated,
  onGhostEraseSeries,
  onSelectSeriesById,
  onNotify,
  onCinemaCleanAll,
  isCleaning,
  onCancelClean,
}) => {
  const [relocating, setRelocating] = useState(false);
  const [syncingFolder, setSyncingFolder] = useState(false);
  const [fetchingGuide, setFetchingGuide] = useState(false);
  const [peekedEpIds, setPeekedEpIds] = useState<Record<string, boolean>>({});
  const [showMetaFetcher, setShowMetaFetcher] = useState(false);
  const [epSearch, setEpSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unwatched' | 'watched'>('all');
  const [epLayout, setEpLayout] = useState<'list' | 'grid'>('list');

  const missingSet = useMemo(() => new Set(health?.missingEpisodeIds || []), [health]);
  const missingCount = health?.missingCount || 0;
  const spoilerShield = series.spoilerShield ?? Boolean(series.guideFetchedAt);
  const hasGhostMatte = series.watermarks.some((w) => w.enabled && Boolean(w.matte?.mattePath));
  const fillerCount = useMemo(
    () =>
      series.episodes.filter((e) => e.canonStatus === 'filler' || e.canonStatus === 'recap')
        .length,
    [series.episodes]
  );

  const seasons = useMemo(() => {
    const list: string[] = [];
    for (const ep of series.episodes) {
      if (ep.season && !list.includes(ep.season)) {
        list.push(ep.season);
      }
    }
    return list;
  }, [series.episodes]);

  const isSkippedFiller = (ep: Episode) =>
    Boolean(series.skipFillers) && (ep.canonStatus === 'filler' || ep.canonStatus === 'recap');

  const lastWatchedEp = series.lastWatchedEpisodeId
    ? series.episodes.find((e) => e.id === series.lastWatchedEpisodeId)
    : undefined;
  const nextToWatch =
    (lastWatchedEp &&
    !lastWatchedEp.watched &&
    !missingSet.has(lastWatchedEp.id) &&
    !isSkippedFiller(lastWatchedEp)
      ? lastWatchedEp
      : undefined) ||
    series.episodes.find((e) => !e.watched && !missingSet.has(e.id) && !isSkippedFiller(e)) ||
    series.episodes.find((e) => !e.watched && !missingSet.has(e.id)) ||
    series.episodes.find((e) => !missingSet.has(e.id)) ||
    series.episodes[0];

  const [selectedSeason, setSelectedSeason] = useState<string>(
    () => nextToWatch?.season || seasons[0] || '__all__'
  );

  useEffect(() => {
    if (seasons.length <= 1) {
      setSelectedSeason('__all__');
    } else if (selectedSeason !== '__all__' && !seasons.includes(selectedSeason)) {
      setSelectedSeason(nextToWatch?.season || seasons[0]);
    }
  }, [series.id, seasons.join('|')]);

  const visibleEpisodes = useMemo(() => {
    let list =
      seasons.length <= 1 || selectedSeason === '__all__'
        ? series.episodes
        : series.episodes.filter((e) => e.season === selectedSeason);

    if (statusFilter === 'watched') list = list.filter((e) => e.watched);
    if (statusFilter === 'unwatched') list = list.filter((e) => !e.watched);

    const q = epSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((e) =>
        `${e.title} ${e.officialTitle || ''} ${e.arcName || ''} ep ${e.episodeNumber} ${e.season || ''}`
          .toLowerCase()
          .includes(q)
      );
    }
    return list;
  }, [series.episodes, seasons.length, selectedSeason, statusFilter, epSearch]);

  const handleFetchEpisodeGuide = async () => {
    if (fetchingGuide) return;
    setFetchingGuide(true);
    try {
      const res = await window.emberAPI.fetchSeriesEpisodeGuide(series.id);
      if (res?.series) {
        onSeriesUpdated?.(res.series);
        const parts: string[] = [];
        if (res.enrichedCount > 0) parts.push(`${res.enrichedCount} episodes enriched`);
        if (res.fillerCount > 0) parts.push(`${res.fillerCount} fillers tagged`);
        if (res.relationsCount > 0) parts.push(`${res.relationsCount} franchise links`);
        onNotify?.(
          parts.length > 0
            ? `Episode Guide loaded: ${parts.join(' • ')}`
            : 'No additional online episode guide data found for this title.'
        );
      } else {
        onNotify?.('Could not match this series online — try Fetch Art & Info first.');
      }
    } catch (err: any) {
      onNotify?.(`Episode Guide error: ${err?.message || 'Network unavailable'}`);
    } finally {
      setFetchingGuide(false);
    }
  };

  const handleCycleCanonStatus = async (ep: Episode) => {
    const order: Array<Episode['canonStatus']> = ['canon', 'mixed', 'filler', 'recap', undefined];
    const curIdx = order.indexOf(ep.canonStatus);
    const nextStatus = order[(curIdx + 1) % order.length];
    const updated = await window.emberAPI.setEpisodeCanonStatus(series.id, ep.id, nextStatus);
    if (updated) onSeriesUpdated?.(updated);
  };

  const coverUrl = getThumbUrl(
    serverPort,
    series.customCoverPath || series.coverPath || series.episodes[0]?.thumbnailPath
  );
  const bannerUrl = getThumbUrl(
    serverPort,
    series.bannerPath || series.customCoverPath || series.coverPath || series.episodes[0]?.thumbnailPath
  );
  const introDetectedCount = series.episodes.filter((e) => e.intro).length;
  const outroDetectedCount = series.episodes.filter((e) => e.outro).length;
  const cleanedCount = series.episodes.filter((e) => e.watermarkCleaned).length;
  const watchedCount = series.episodes.filter((e) => e.watched).length;
  const activeWatermarks = series.watermarks.filter((w) => w.enabled).length;
  const totalDuration = series.episodes.reduce((a, e) => a + (e.duration || 0), 0);
  const totalBookmarks = series.episodes.reduce(
    (a, e) => a + (e.bookmarks?.length || 0),
    0
  );
  const progressPct =
    series.episodes.length > 0
      ? Math.round((watchedCount / series.episodes.length) * 100)
      : 0;
  const resBadge = formatResolutionBadge(
    series.episodes[0]?.width,
    series.episodes[0]?.height
  );

  const handleCinemaCleanAll = async () => {
    if (isCleaning) return;
    if (
      activeWatermarks === 0 &&
      !series.episodes.some((e) => (e.watermarkOverride || []).some((w) => w.enabled))
    ) {
      alert(
        'No watermark box saved for this anime yet. Open an episode, click Watermark → Select Area, and draw a box around the watermark first.'
      );
      return;
    }
    if (
      !confirm(
        `Clean watermarks from all episodes in "${series.title}"?\n\nYour saved watermark box(es) will be permanently removed from every episode.`
      )
    ) {
      return;
    }
    await onCinemaCleanAll(series.id);
  };

  const handleRelocate = async () => {
    setRelocating(true);
    try {
      await onRelocateSeries(series.id, true);
    } finally {
      setRelocating(false);
    }
  };

  const handlePickCustomCover = async () => {
    const imgPath = await window.emberAPI.pickImageFile();
    if (imgPath) {
      await onUpdateSeriesMeta(series.id, { customCoverPath: imgPath });
    }
  };

  const handleEpisodeClick = (ep: Episode) => {
    if (missingSet.has(ep.id)) {
      onOpenSeriesSettings(series);
      return;
    }
    onPlayEpisode(series, ep);
  };

  const allVisibleWatched =
    visibleEpisodes.length > 0 && visibleEpisodes.every((e) => e.watched);

  return (
    <div className="flex-1 overflow-y-auto pb-12">
      {/* Dislocated Files Alert Banner */}
      {missingCount > 0 && (
        <div className="mx-8 mt-5 p-4 rounded-2xl bg-red-500/10 border border-red-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-red-200">
                {missingCount === series.episodes.length
                  ? 'All video files for this series are dislocated'
                  : `${missingCount} of ${series.episodes.length} video files are dislocated`}
              </h3>
              <p className="text-xs text-red-200/75 mt-0.5">
                Relocate the new folder to preserve all watch progress, intros, bookmarks, and
                watermark settings.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={handleRelocate}
              disabled={relocating}
              className="cinema-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-white text-xs font-semibold"
            >
              {relocating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderSync className="w-3.5 h-3.5" />
              )}
              Relocate Folder
            </button>
            {missingCount < series.episodes.length && health?.missingEpisodeIds && (
              <button
                type="button"
                onClick={() => onRemoveMissing(series.id, health.missingEpisodeIds)}
                className="tactile px-3 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-200 text-xs font-medium"
              >
                Remove Missing
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (confirm(`Delete "${series.title}" from your Ember Player library?`)) {
                  onDeleteSeries(series.id);
                }
              }}
              className="tactile inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Series
            </button>
          </div>
        </div>
      )}

      {/* Atmospheric Hero Banner */}
      <div className="relative px-8 py-7 border-b border-white/[0.06] overflow-hidden">
        {bannerUrl && (
          <div
            className="absolute inset-0 bg-cover bg-center opacity-28 blur-xl scale-105 pointer-events-none"
            style={{ backgroundImage: `url(${bannerUrl})` }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-surface-950 via-surface-950/88 to-surface-950/55 pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-t from-surface-950 via-transparent to-transparent pointer-events-none" />

        {/* Top Navigation Row */}
        <div className="relative flex items-center justify-between gap-3 mb-6">
          <button
            type="button"
            onClick={onBack}
            className="tactile inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl cinema-glass text-zinc-200 hover:text-white text-xs font-medium"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to Library
          </button>

          <div className="flex items-center gap-2">
            {series.rootFolder && (
              <button
                type="button"
                onClick={() => window.emberAPI.revealPath(series.rootFolder!)}
                className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl cinema-glass text-zinc-300 hover:text-white text-xs font-medium"
                title={series.rootFolder}
              >
                <FolderOpen className="w-3.5 h-3.5 text-ember-400" />
                Open Folder
              </button>
            )}
            {isFullscreen && onExitFullscreen && (
              <button
                type="button"
                onClick={onExitFullscreen}
                className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl cinema-glass text-zinc-300 hover:text-white text-xs font-medium"
              >
                <Minimize className="w-3.5 h-3.5" />
                Exit Fullscreen
              </button>
            )}
          </div>
        </div>

        {/* Hero Main Content */}
        <div className="relative flex flex-col md:flex-row gap-7 items-start">
          {/* Cover Card with hover "Change Cover" */}
          <div className="group relative w-64 aspect-video rounded-2xl overflow-hidden bg-surface-850 border border-white/15 shadow-[0_24px_48px_-14px_rgba(0,0,0,0.8)] shrink-0">
            {coverUrl ? (
              <img src={coverUrl} alt={series.title} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
                No Cover
              </div>
            )}
            <button
              type="button"
              onClick={handlePickCustomCover}
              className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1.5 text-xs font-medium text-white"
            >
              <ImageIcon className="w-5 h-5 text-ember-400" />
              Change Cover Art
            </button>
            {progressPct > 0 && (
              <div className="absolute bottom-0 inset-x-0 h-1.5 bg-black/70">
                <div
                  className="h-full bg-gradient-to-r from-ember-600 to-ember-400"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            {/* Eyebrow Metadata Row */}
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full bg-ember-500/20 text-ember-300 text-[10.5px] font-bold uppercase tracking-[0.12em] border border-ember-500/35">
                {series.type}
              </span>
              {resBadge && (
                <span className="px-2 py-0.5 rounded-md bg-white/[0.08] border border-white/10 text-[10.5px] font-mono font-semibold text-zinc-200">
                  {resBadge}
                </span>
              )}
              {seasons.length > 1 && (
                <span className="inline-flex items-center gap-1 text-xs text-zinc-300">
                  <Layers className="w-3.5 h-3.5 text-ember-400" />
                  {seasons.length} Seasons
                </span>
              )}
              <span className="text-xs text-zinc-400 tabular-nums">
                • {watchedCount}/{series.episodes.length} Watched ({progressPct}%)
              </span>
              {totalDuration > 0 && (
                <span className="text-xs text-zinc-500 tabular-nums">
                  • {formatDurationHuman(totalDuration)}
                </span>
              )}
              {hasGhostMatte && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-300 font-medium">
                  • Ghost Erase Active
                </span>
              )}
              {cleanedCount > 0 && (
                <span className="text-xs text-emerald-400 tabular-nums">
                  • {cleanedCount} Cinema Cleaned
                </span>
              )}
              {introDetectedCount > 0 && (
                <span className="text-xs text-amber-400 tabular-nums">
                  • {introDetectedCount} Intros
                </span>
              )}
              {outroDetectedCount > 0 && (
                <span className="text-xs text-violet-400 tabular-nums">
                  • {outroDetectedCount} Outros
                </span>
              )}
              {series.year && (
                <span className="text-xs text-zinc-400 font-mono tabular-nums">
                  • {series.year}
                </span>
              )}
              {series.studio && (
                <span className="text-xs text-zinc-400">• {series.studio}</span>
              )}
              {totalBookmarks > 0 && (
                <span className="inline-flex items-center gap-1 text-xs text-ember-300 tabular-nums">
                  • <Bookmark className="w-3 h-3" /> {totalBookmarks}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="font-display text-3xl font-extrabold tracking-tight text-white">
                {series.title}
              </h1>
              {/* Inline Star Rating */}
              <div className="flex items-center gap-0.5" title="Rate this title">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      onUpdateSeriesMeta(series.id, {
                        rating: series.rating === n ? 0 : n,
                      })
                    }
                    className="p-0.5 text-zinc-700 hover:text-amber-300 transition-colors"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        n <= (series.rating || 0) ? 'fill-amber-400 text-amber-400' : ''
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            {/* Tags, Synopsis & Notes */}
            {(series.tags?.length || series.synopsis || series.notes) && (
              <div className="mt-2.5 space-y-2">
                {series.tags && series.tags.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {series.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[11px] text-zinc-300"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {series.synopsis && (
                  <p className="text-xs text-zinc-300/85 max-w-2xl leading-relaxed line-clamp-3">
                    {series.synopsis}
                  </p>
                )}
                {series.notes && (
                  <p className="text-xs text-zinc-400 max-w-2xl leading-relaxed">
                    {series.notes}
                  </p>
                )}
              </div>
            )}

            {/* Primary & Secondary Action Cluster */}
            <div className="flex flex-wrap items-center gap-2.5 mt-5">
              {nextToWatch && !missingSet.has(nextToWatch.id) && (
                <button
                  type="button"
                  onClick={() => onPlayEpisode(series, nextToWatch)}
                  className="cinema-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-sm font-semibold"
                >
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                  {nextToWatch.lastPosition > 3 && !nextToWatch.watched
                    ? `Resume ${nextToWatch.season ? `${nextToWatch.season} ` : ''}Ep ${
                        nextToWatch.episodeNumber
                      } (${formatTime(nextToWatch.lastPosition)})`
                    : `Play ${nextToWatch.season ? `${nextToWatch.season} ` : ''}Episode ${
                        nextToWatch.episodeNumber
                      }`}
                </button>
              )}

              <button
                type="button"
                onClick={() => onUpdateSeriesMeta(series.id, { favorite: !series.favorite })}
                className={`tactile p-2.5 rounded-xl border ${
                  series.favorite
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                    : 'bg-surface-850 hover:bg-surface-800 border-white/10 text-zinc-300'
                }`}
                title={series.favorite ? 'Remove Favorite' : 'Add to Favorites'}
              >
                <Heart
                  className={`w-4 h-4 ${series.favorite ? 'fill-rose-400 text-rose-400' : ''}`}
                />
              </button>

              {onGhostEraseSeries &&
                (isCleaning ? (
                  <button
                    type="button"
                    onClick={onCancelClean}
                    className="tactile inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/50 text-red-200 text-xs font-semibold"
                  >
                    <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                    Stop Watermark Job
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onGhostEraseSeries(series.id)}
                    disabled={isCleaning || missingCount === series.episodes.length}
                    title="Mathematically reverse translucent & opaque corner watermarks across the entire anime in under 5 seconds (auto-detects corners if no box is drawn)"
                    className={`tactile inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none ${
                      hasGhostMatte
                        ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/50 text-emerald-200'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-200'
                    }`}
                  >
                    <Wand2 className="w-3.5 h-3.5 text-emerald-400" />
                    {hasGhostMatte ? 'Ghost Erase Active (Recalibrate)' : 'Ghost Erase (<5s)'}
                  </button>
                ))}

              {(activeWatermarks > 0 ||
                series.episodes.some((e) =>
                  (e.watermarkOverride || []).some((w) => w.enabled)
                )) &&
                !isCleaning && (
                  <button
                    type="button"
                    onClick={handleCinemaCleanAll}
                    disabled={isCleaning || missingCount === series.episodes.length}
                    title="Re-encode & permanently bake watermark removal into video files on disk"
                    className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/40 text-zinc-300 hover:text-white text-xs font-medium disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-ember-400" />
                    Bake Clean Files
                  </button>
                )}

              {isScanningIntros ? (
                <div className="inline-flex items-center gap-1.5">
                  {onOpenTaskDetails && (
                    <button
                      type="button"
                      onClick={onOpenTaskDetails}
                      className="tactile inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-ember-500/15 hover:bg-ember-500/25 border border-ember-500/35 text-ember-200 text-xs font-semibold"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                      Scan Details
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onCancelIntroScan}
                    className="tactile inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/50 text-red-200 text-xs font-semibold"
                  >
                    <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                    Stop Intro Scan
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onScanIntros(series.id)}
                  disabled={series.episodes.length === 0 || isScanningIntros}
                  title={
                    seasons.length > 1
                      ? 'Scans each season independently and automatically detects mid-season OP changes'
                      : 'Smart intro scan — detects repeated intros and mid-season OP changes'
                  }
                  className="tactile inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/40 text-zinc-200 text-xs font-medium disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Sparkles className="w-3.5 h-3.5 text-ember-400" />
                  {seasons.length > 1 ? 'Scan All Intros' : 'Scan Intros'}
                </button>
              )}

              {!isScanningIntros && (
                <button
                  type="button"
                  onClick={() => onScanOutros(series.id)}
                  disabled={series.episodes.length === 0 || isScanningIntros}
                  title="Auto-detect repeating end credits / EDs across seasons (protects post-credit scenes)"
                  className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-violet-500/40 text-zinc-200 text-xs font-medium disabled:opacity-40 disabled:pointer-events-none"
                >
                  <FastForward className="w-3.5 h-3.5 text-violet-400" />
                  Scan Outros
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowMetaFetcher(true)}
                title="Fetch official cover poster, banner, synopsis & genres from AniList / TVMaze"
                className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/40 text-zinc-200 text-xs font-medium"
              >
                <ImageIcon className="w-3.5 h-3.5 text-ember-400" />
                Fetch Art &amp; Info
              </button>

              <button
                type="button"
                onClick={handleFetchEpisodeGuide}
                disabled={fetchingGuide}
                title="Load Story Arcs, Canon/Filler tags, Episode Synopses & Franchise Timeline from Jikan/AniList/TVMaze"
                className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-amber-500/40 text-zinc-200 text-xs font-medium disabled:opacity-50"
              >
                {fetchingGuide ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                ) : (
                  <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                )}
                {fetchingGuide ? 'Loading Guide…' : 'Episode Guide & Arcs'}
              </button>

              {series.rootFolder && onRescanFolder && (
                <button
                  type="button"
                  disabled={syncingFolder}
                  onClick={async () => {
                    setSyncingFolder(true);
                    try {
                      await onRescanFolder(series.id);
                    } finally {
                      setSyncingFolder(false);
                    }
                  }}
                  title="Check folder for newly added episodes and auto-detect their intros"
                  className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${syncingFolder ? 'animate-spin' : ''}`} />
                  Sync Folder
                </button>
              )}

              <button
                type="button"
                onClick={() => onAddFolder(series.id)}
                className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium"
              >
                <FolderInput className="w-3.5 h-3.5" />
                Add Folder
              </button>

              <button
                type="button"
                onClick={() => onAddEpisodes(series.id)}
                className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Files
              </button>

              <button
                type="button"
                onClick={() => onOpenSeriesSettings(series)}
                className="tactile inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/40 text-zinc-300 hover:text-white text-xs font-medium"
              >
                <Settings className="w-3.5 h-3.5 text-ember-400" />
                Settings
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Franchise Timeline Rail (#12) */}
      {series.franchiseRelations && series.franchiseRelations.length > 0 && (
        <div className="px-8 pt-5 pb-1">
          <div className="flex items-center gap-2 mb-2.5">
            <Link2 className="w-3.5 h-3.5 text-ember-400" />
            <h2 className="font-display text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">
              Franchise Timeline &amp; Related Titles
            </h2>
          </div>
          <div className="flex items-stretch gap-3 overflow-x-auto pb-2">
            {series.franchiseRelations.map((rel) => {
              const linked = Boolean(rel.matchedSeriesId && onSelectSeriesById);
              return (
                <div
                  key={rel.id}
                  onClick={() => {
                    if (rel.matchedSeriesId && onSelectSeriesById) {
                      onSelectSeriesById(rel.matchedSeriesId);
                    }
                  }}
                  className={`flex items-center gap-3 p-2.5 rounded-2xl border min-w-[230px] max-w-[265px] shrink-0 transition-all ${
                    linked
                      ? 'bg-surface-900/95 border-emerald-500/35 hover:border-emerald-400/70 cursor-pointer hover:bg-surface-850'
                      : 'bg-surface-900/60 border-white/[0.06] opacity-85'
                  }`}
                >
                  <div className="w-11 h-16 rounded-lg overflow-hidden bg-surface-850 shrink-0 border border-white/10">
                    {rel.coverUrl ? (
                      <img
                        src={rel.coverUrl}
                        alt={rel.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[9px] text-zinc-600 font-mono">
                        {rel.format || 'TV'}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-ember-500/18 text-ember-300 text-[9.5px] font-bold uppercase tracking-wider">
                        {rel.relationType.replace(/_/g, ' ')}
                      </span>
                      {rel.year && (
                        <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
                          {rel.year}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold text-zinc-100 line-clamp-2 mt-1 leading-snug">
                      {rel.title}
                    </div>
                    {linked ? (
                      <div className="text-[10px] font-semibold text-emerald-400 mt-1">
                        In Library → Open
                      </div>
                    ) : (
                      <div className="text-[10px] text-zinc-500 mt-1">
                        {rel.format || 'Related'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Season Selector Bar */}
      {seasons.length > 1 && (
        <div className="px-8 pt-5 pb-1 flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500 mr-2">
            <Layers className="w-3.5 h-3.5 text-ember-400" />
            Seasons
          </div>
          {seasons.map((seasonName) => {
            const count = series.episodes.filter((e) => e.season === seasonName).length;
            const active = selectedSeason === seasonName;
            return (
              <button
                key={seasonName}
                type="button"
                onClick={() => setSelectedSeason(seasonName)}
                className={`tactile px-3.5 py-1.5 rounded-xl text-xs font-medium border tabular-nums ${
                  active
                    ? 'bg-ember-500 text-white border-ember-400 shadow-md shadow-ember-600/30'
                    : 'bg-surface-900 text-zinc-300 border-white/[0.08] hover:text-white hover:border-ember-500/40'
                }`}
              >
                {seasonName}{' '}
                <span className={active ? 'text-white/75' : 'text-zinc-500'}>({count})</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setSelectedSeason('__all__')}
            className={`tactile px-3 py-1.5 rounded-xl text-xs font-medium border tabular-nums ${
              selectedSeason === '__all__'
                ? 'bg-ember-500/20 text-ember-200 border-ember-500'
                : 'bg-surface-900 text-zinc-400 border-white/[0.08] hover:text-white'
            }`}
          >
            All ({series.episodes.length})
          </button>

          {selectedSeason !== '__all__' && (
            <div className="ml-auto flex items-center gap-1.5">
              {isScanningIntros ? (
                <button
                  type="button"
                  onClick={onCancelIntroScan}
                  className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/50 text-red-200 text-xs font-semibold"
                >
                  <Square className="w-3 h-3 fill-red-400 text-red-400" />
                  Stop Scan
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onScanIntros(series.id, selectedSeason)}
                    disabled={isScanningIntros}
                    title={`Scan only "${selectedSeason}" intros independently`}
                    className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/30 text-amber-200 text-xs font-medium disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    Scan {selectedSeason} Intros
                  </button>
                  <button
                    type="button"
                    onClick={() => onScanOutros(series.id, selectedSeason)}
                    disabled={isScanningIntros}
                    title={`Scan only "${selectedSeason}" outros / end credits independently`}
                    className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/12 hover:bg-violet-500/22 border border-violet-500/30 text-violet-200 text-xs font-medium disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <FastForward className="w-3.5 h-3.5 text-violet-400" />
                    Scan {selectedSeason} Outros
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Episodes Toolbar + List/Grid */}
      <div className="px-8 py-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <h2 className="font-display text-sm font-bold uppercase tracking-[0.12em] text-zinc-400 tabular-nums">
            {seasons.length > 1 && selectedSeason !== '__all__'
              ? `${selectedSeason} — Episodes (${visibleEpisodes.length})`
              : `Episodes (${visibleEpisodes.length})`}
          </h2>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={epSearch}
                onChange={(e) => setEpSearch(e.target.value)}
                placeholder="Filter episodes..."
                className="pl-8 pr-3 py-1.5 w-44 rounded-xl bg-surface-900 border border-white/[0.08] text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
              />
            </div>

            <div className="flex items-center p-0.5 rounded-xl bg-surface-900 border border-white/[0.07]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'unwatched', label: 'Unwatched' },
                  { id: 'watched', label: 'Watched' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-2.5 py-1 rounded-[10px] text-[11px] font-medium transition-colors ${
                    statusFilter === st.id
                      ? 'bg-ember-500 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                onUpdateSeriesMeta(series.id, { skipFillers: !series.skipFillers })
              }
              className={`tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium ${
                series.skipFillers
                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-200'
                  : 'bg-surface-900 hover:bg-surface-850 border-white/[0.08] text-zinc-300 hover:text-white'
              }`}
              title="Automatically jump past Filler and Recap episodes on Next, Previous & Auto-Play"
            >
              <Filter className="w-3.5 h-3.5 text-rose-400" />
              Skip Fillers{fillerCount > 0 ? ` (${fillerCount})` : ''}
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateSeriesMeta(series.id, { spoilerShield: !spoilerShield })
              }
              className={`tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium ${
                spoilerShield
                  ? 'bg-amber-500/20 border-amber-500/45 text-amber-200'
                  : 'bg-surface-900 hover:bg-surface-850 border-white/[0.08] text-zinc-300 hover:text-white'
              }`}
              title="Blur unwatched episode thumbnails and synopses until watched or peeked"
            >
              <Shield className="w-3.5 h-3.5 text-amber-400" />
              Spoiler Shield
            </button>

            <button
              type="button"
              onClick={() =>
                onSetSeriesWatched(
                  series.id,
                  !allVisibleWatched,
                  selectedSeason !== '__all__' ? selectedSeason : undefined
                )
              }
              className="tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-900 hover:bg-surface-850 border border-white/[0.08] text-[11px] text-zinc-300 hover:text-white"
              title={
                allVisibleWatched
                  ? 'Mark displayed episodes unwatched'
                  : 'Mark displayed episodes watched'
              }
            >
              <CheckCheck className="w-3.5 h-3.5 text-ember-400" />
              {allVisibleWatched ? 'Mark Unwatched' : 'Mark All Watched'}
            </button>

            <div className="flex items-center p-0.5 rounded-xl bg-surface-900 border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setEpLayout('list')}
                className={`p-1.5 rounded-[10px] ${
                  epLayout === 'list' ? 'bg-ember-500/20 text-ember-300' : 'text-zinc-500'
                }`}
                title="List View"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setEpLayout('grid')}
                className={`p-1.5 rounded-[10px] ${
                  epLayout === 'grid' ? 'bg-ember-500/20 text-ember-300' : 'text-zinc-500'
                }`}
                title="Grid View"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {visibleEpisodes.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-500 rounded-2xl bg-surface-900/50 border border-white/[0.05]">
            No episodes match this filter.
          </div>
        ) : epLayout === 'grid' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {visibleEpisodes.map((ep) => {
              const thumb = getThumbUrl(serverPort, ep.thumbnailPath);
              const isMissing = missingSet.has(ep.id);
              const isFiller = ep.canonStatus === 'filler' || ep.canonStatus === 'recap';
              const isBlurred = spoilerShield && !ep.watched && !peekedEpIds[ep.id];
              const pct =
                ep.duration > 0
                  ? Math.min(100, Math.round((ep.lastPosition / ep.duration) * 100))
                  : 0;
              return (
                <div
                  key={ep.id}
                  onClick={() => handleEpisodeClick(ep)}
                  className={`cinema-card group rounded-2xl overflow-hidden cursor-pointer ${
                    isMissing ? '!border-red-500/40' : ''
                  } ${series.skipFillers && isFiller ? 'opacity-55' : ''}`}
                >
                  <div className="relative aspect-video bg-surface-850 overflow-hidden">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={ep.officialTitle || ep.title}
                        className={`w-full h-full object-cover transition-all duration-300 ease-expo ${
                          isMissing
                            ? 'opacity-40 grayscale'
                            : isBlurred
                            ? 'blur-[7px] scale-110'
                            : 'group-hover:scale-105'
                        }`}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
                        Ep {ep.episodeNumber}
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-surface-900 via-black/10 to-transparent" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 font-mono text-[10.5px] font-bold text-ember-300">
                      EP {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    {ep.canonStatus && (
                      <span
                        className={`absolute top-2 right-2 px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-wider border ${
                          ep.canonStatus === 'filler'
                            ? 'bg-rose-500/80 border-rose-300/40 text-white'
                            : ep.canonStatus === 'recap'
                            ? 'bg-zinc-700/90 border-zinc-400/30 text-zinc-200'
                            : ep.canonStatus === 'mixed'
                            ? 'bg-amber-500/80 border-amber-300/40 text-white'
                            : 'bg-emerald-500/80 border-emerald-300/40 text-white'
                        }`}
                      >
                        {ep.canonStatus}
                      </span>
                    )}
                    {isBlurred && !isMissing && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPeekedEpIds((prev) => ({ ...prev, [ep.id]: true }));
                        }}
                        className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/35"
                        title="Peek at unwatched episode"
                      >
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/75 border border-white/15 text-[10.5px] font-medium text-zinc-200">
                          <Eye className="w-3 h-3 text-amber-400" />
                          Peek
                        </span>
                      </button>
                    )}
                    {ep.duration > 0 && (
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 font-mono tabular-nums text-[10px] text-zinc-200">
                        {formatTime(ep.duration)}
                      </span>
                    )}
                    {pct > 0 && !isMissing && (
                      <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
                        <div className="h-full bg-ember-500" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="p-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-zinc-100 truncate group-hover:text-ember-300">
                        {ep.officialTitle || ep.title}
                      </h3>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetEpisodeWatched(series.id, ep.id, !ep.watched);
                        }}
                        className="shrink-0 text-zinc-500 hover:text-emerald-400"
                        title={ep.watched ? 'Mark unwatched' : 'Mark watched'}
                      >
                        {ep.watched ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Circle className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {ep.arcName && (
                      <div className="text-[10px] text-ember-300/80 truncate mt-0.5">
                        {ep.arcName}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleEpisodes.map((ep, idx) => {
              const thumb = getThumbUrl(serverPort, ep.thumbnailPath);
              const isMissing = missingSet.has(ep.id);
              const isFiller = ep.canonStatus === 'filler' || ep.canonStatus === 'recap';
              const isBlurred = spoilerShield && !ep.watched && !peekedEpIds[ep.id];
              const prevArc = idx > 0 ? visibleEpisodes[idx - 1].arcName : undefined;
              const showArcHeader = Boolean(ep.arcName && ep.arcName !== prevArc);
              const arcEpCount = showArcHeader
                ? visibleEpisodes.filter((e) => e.arcName === ep.arcName).length
                : 0;
              const pct =
                ep.duration > 0
                  ? Math.min(100, Math.round((ep.lastPosition / ep.duration) * 100))
                  : 0;
              const epRes = formatResolutionBadge(ep.width, ep.height);

              return (
                <React.Fragment key={ep.id}>
                  {showArcHeader && (
                    <div className="pt-3 pb-1 flex items-center gap-2.5">
                      <span className="px-2.5 py-0.5 rounded-full bg-ember-500/18 border border-ember-500/35 text-[10.5px] font-bold uppercase tracking-[0.12em] text-ember-300">
                        Story Arc
                      </span>
                      <span className="font-display text-sm font-bold text-white">
                        {ep.arcName}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                        ({arcEpCount} ep{arcEpCount === 1 ? '' : 's'})
                      </span>
                      <div className="flex-1 h-px bg-white/[0.07]" />
                    </div>
                  )}
                  <div
                    onClick={() => handleEpisodeClick(ep)}
                    className={`group flex items-center gap-4 p-3 rounded-2xl border cursor-pointer transition-all duration-200 ${
                      isMissing
                        ? 'bg-red-500/5 border-red-500/30 hover:bg-red-500/10'
                        : 'bg-surface-900/85 hover:bg-surface-850 border-white/[0.06] hover:border-ember-500/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                    } ${series.skipFillers && isFiller ? 'opacity-55' : ''}`}
                  >
                    <div className="relative w-36 aspect-video rounded-xl overflow-hidden bg-surface-800 shrink-0">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={ep.officialTitle || ep.title}
                          className={`w-full h-full object-cover transition-all duration-300 ease-expo ${
                            isMissing
                              ? 'opacity-40 grayscale'
                              : isBlurred
                              ? 'blur-[6px] scale-110'
                              : 'group-hover:scale-105'
                          }`}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
                          Ep {ep.episodeNumber}
                        </div>
                      )}
                      {isMissing ? (
                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                          <AlertTriangle className="w-6 h-6 text-red-400" />
                        </div>
                      ) : isBlurred ? (
                        <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                          <EyeOff className="w-4 h-4 text-amber-300/90" />
                        </div>
                      ) : (
                        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <div className="w-9 h-9 rounded-full bg-ember-500 text-white flex items-center justify-center shadow-lg">
                            <Play className="w-4 h-4 fill-white ml-0.5" />
                          </div>
                        </div>
                      )}
                      {pct > 0 && !isMissing && (
                        <div className="absolute bottom-0 inset-x-0 h-1 bg-black/60">
                          <div className="h-full bg-ember-500" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {ep.season && selectedSeason === '__all__' && seasons.length > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-surface-800 text-[10px] font-medium text-zinc-300 shrink-0">
                            {ep.season}
                          </span>
                        )}
                        <span className="font-mono text-xs font-bold text-ember-400 shrink-0 tabular-nums">
                          EP {String(ep.episodeNumber).padStart(2, '0')}
                        </span>
                        <h3 className="text-sm font-semibold text-zinc-100 truncate group-hover:text-white">
                          {ep.officialTitle || ep.title}
                        </h3>
                        {ep.canonStatus && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCycleCanonStatus(ep);
                            }}
                            title="Click to cycle Canon / Mixed / Filler / Recap tag"
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-wider border shrink-0 transition-opacity hover:opacity-85 ${
                              ep.canonStatus === 'filler'
                                ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                                : ep.canonStatus === 'recap'
                                ? 'bg-zinc-600/30 border-zinc-500/40 text-zinc-300'
                                : ep.canonStatus === 'mixed'
                                ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
                                : 'bg-emerald-500/18 border-emerald-500/35 text-emerald-300'
                            }`}
                          >
                            {ep.canonStatus}
                            {series.skipFillers && isFiller ? ' • Skipping' : ''}
                          </button>
                        )}
                        {ep.communityScore && ep.communityScore > 0 && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-[10px] font-mono text-amber-300 shrink-0 tabular-nums">
                            <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                            {ep.communityScore.toFixed(1)}
                          </span>
                        )}
                        {ep.addedAt && !ep.watched && Date.now() - ep.addedAt < 7 * 86400_000 && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[9.5px] font-bold uppercase tracking-wider shrink-0">
                            New
                          </span>
                        )}
                      </div>

                      {ep.synopsis && (
                        <div className="mt-1 flex items-center gap-2">
                          <p
                            className={`text-xs text-zinc-400 leading-relaxed line-clamp-2 flex-1 ${
                              isBlurred ? 'blur-[4px] select-none opacity-65' : ''
                            }`}
                          >
                            {ep.synopsis}
                          </p>
                          {isBlurred && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPeekedEpIds((prev) => ({ ...prev, [ep.id]: true }));
                              }}
                              className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[10.5px] font-medium text-amber-200"
                            >
                              <Eye className="w-3 h-3" />
                              Peek
                            </button>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-2.5 mt-1.5 text-xs text-zinc-400 flex-wrap">
                        {isMissing ? (
                          <span className="inline-flex items-center gap-1 text-red-400 font-medium">
                            <AlertTriangle className="w-3 h-3" />
                            File missing — click to relocate
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[11px]">
                              <Clock className="w-3 h-3 text-zinc-500" />
                              {ep.duration > 0 ? formatTime(ep.duration) : '--:--'}
                            </span>
                            {epRes && (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[10px] text-zinc-300">
                                {epRes}
                              </span>
                            )}
                            {ep.fileSize && (
                              <span className="text-[11px] text-zinc-500 font-mono tabular-nums">
                                {formatBytes(ep.fileSize)}
                              </span>
                            )}
                            {ep.airDate && (
                              <span className="text-[11px] text-zinc-500 font-mono tabular-nums">
                                {ep.airDate}
                              </span>
                            )}
                            {ep.watermarkCleaned && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10.5px] border border-emerald-500/25">
                                <Wand2 className="w-2.5 h-2.5" />
                                Cinema Clean
                              </span>
                            )}
                            {ep.intro && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10.5px] border border-amber-500/25 font-mono tabular-nums">
                                <Sparkles className="w-2.5 h-2.5" />
                                {ep.intro.label || 'OP'} {formatTime(ep.intro.start)}–{formatTime(ep.intro.end)}
                              </span>
                            )}
                            {ep.outro && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-300 text-[10.5px] border border-violet-500/25 font-mono tabular-nums">
                                {ep.outro.label || 'ED'} {formatTime(ep.outro.start)}
                                {ep.outro.end > ep.outro.start ? `–${formatTime(ep.outro.end)}` : ''}
                              </span>
                            )}
                            {ep.bookmarks && ep.bookmarks.length > 0 && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ember-500/15 text-ember-300 text-[10.5px] border border-ember-500/25 tabular-nums">
                                <Bookmark className="w-2.5 h-2.5" />
                                {ep.bookmarks.length}
                              </span>
                            )}
                            {(ep.scrobbledAnilist || ep.scrobbledMal) && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[10px] font-medium">
                                Synced
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Episode actions */}
                    <div className="flex items-center gap-1 shrink-0">
                      {!isMissing && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetEpisodeWatched(series.id, ep.id, !ep.watched);
                          }}
                          className={`p-2 rounded-lg transition-colors ${
                            ep.watched
                              ? 'text-emerald-400 hover:bg-emerald-500/10'
                              : 'text-zinc-600 hover:text-emerald-300 hover:bg-white/[0.05] opacity-0 group-hover:opacity-100'
                          }`}
                          title={ep.watched ? 'Mark as unwatched' : 'Mark as watched'}
                        >
                          {ep.watched ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : (
                            <Circle className="w-4 h-4" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveEpisode(series.id, ep.id);
                        }}
                        className="p-2 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-white/[0.05] opacity-0 group-hover:opacity-100 transition-all"
                        title="Remove episode from series"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>

      {showMetaFetcher && (
        <MetadataFetcherModal
          series={series}
          onClose={() => setShowMetaFetcher(false)}
          onApplied={(updated) => onSeriesUpdated?.(updated)}
        />
      )}
    </div>
  );
};
