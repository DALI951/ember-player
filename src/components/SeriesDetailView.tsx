import React, { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Plus,
  Sparkles,
  CheckCircle2,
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
} from 'lucide-react';
import { Episode, Series, SeriesFileHealth } from '../types';
import { formatTime, getThumbUrl } from '../utils/format';

interface SeriesDetailViewProps {
  series: Series;
  health?: SeriesFileHealth;
  serverPort: number;
  isFullscreen?: boolean;
  onBack: () => void;
  onExitFullscreen?: () => void;
  onPlayEpisode: (series: Series, episode: Episode) => void;
  onAddEpisodes: (seriesId: string) => Promise<void>;
  onAddFolder: (seriesId: string) => Promise<void>;
  onRemoveEpisode: (seriesId: string, episodeId: string) => Promise<void>;
  onRemoveMissing: (seriesId: string, episodeIds: string[]) => Promise<void>;
  onRelocateSeries: (seriesId: string, includeNewFiles: boolean) => Promise<void>;
  onDeleteSeries: (seriesId: string) => Promise<void>;
  onOpenSeriesSettings: (series: Series) => void;
  onScanIntros: (seriesId: string) => Promise<void>;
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
  onScanIntros,
  onCinemaCleanAll,
  isCleaning,
  onCancelClean,
}) => {
  const [scanningIntros, setScanningIntros] = useState(false);
  const [relocating, setRelocating] = useState(false);

  const missingSet = useMemo(
    () => new Set(health?.missingEpisodeIds || []),
    [health]
  );
  const missingCount = health?.missingCount || 0;

  // Compute unique seasons in natural order
  const seasons = useMemo(() => {
    const list: string[] = [];
    for (const ep of series.episodes) {
      if (ep.season && !list.includes(ep.season)) {
        list.push(ep.season);
      }
    }
    return list;
  }, [series.episodes]);

  const lastWatchedEp = series.lastWatchedEpisodeId
    ? series.episodes.find((e) => e.id === series.lastWatchedEpisodeId)
    : undefined;
  const nextToWatch =
    (lastWatchedEp && !lastWatchedEp.watched && !missingSet.has(lastWatchedEp.id)
      ? lastWatchedEp
      : undefined) ||
    series.episodes.find((e) => !e.watched && !missingSet.has(e.id)) ||
    series.episodes.find((e) => !missingSet.has(e.id)) ||
    series.episodes[0];

  const [selectedSeason, setSelectedSeason] = useState<string>(
    () => nextToWatch?.season || seasons[0] || '__all__'
  );

  // Keep selectedSeason valid if series changes or seasons update
  useEffect(() => {
    if (seasons.length <= 1) {
      setSelectedSeason('__all__');
    } else if (selectedSeason !== '__all__' && !seasons.includes(selectedSeason)) {
      setSelectedSeason(nextToWatch?.season || seasons[0]);
    }
  }, [series.id, seasons.join('|')]);

  const visibleEpisodes = useMemo(() => {
    if (seasons.length <= 1 || selectedSeason === '__all__') {
      return series.episodes;
    }
    return series.episodes.filter((e) => e.season === selectedSeason);
  }, [series.episodes, seasons.length, selectedSeason]);

  const coverUrl = getThumbUrl(
    serverPort,
    series.coverPath || series.episodes[0]?.thumbnailPath
  );
  const introDetectedCount = series.episodes.filter((e) => e.intro).length;
  const cleanedCount = series.episodes.filter((e) => e.watermarkCleaned).length;
  const activeWatermarks = series.watermarks.filter((w) => w.enabled).length;

  const handleScanIntros = async () => {
    setScanningIntros(true);
    try {
      await onScanIntros(series.id);
    } finally {
      setScanningIntros(false);
    }
  };

  const handleCinemaCleanAll = async () => {
    if (isCleaning) return;
    if (activeWatermarks === 0 && !series.episodes.some((e) => (e.watermarkOverride || []).some((w) => w.enabled))) {
      alert('No watermark box saved for this anime yet. Open an episode, click Watermark → Select Area, and draw a box around the watermark first.');
      return;
    }
    if (
      !confirm(
        `Cinema Clean all episodes in "${series.title}"?\n\nYour saved watermark box(es) will be permanently removed from every episode using GPU acceleration.`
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

  const handleEpisodeClick = (ep: Episode) => {
    if (missingSet.has(ep.id)) {
      onOpenSeriesSettings(series);
      return;
    }
    onPlayEpisode(series, ep);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      {/* Dislocated Files Alert Banner */}
      {missingCount > 0 && (
        <div className="mx-7 mt-5 p-4 rounded-2xl bg-red-500/10 border border-red-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-red-200">
                {missingCount === series.episodes.length
                  ? 'All video files for this series are dislocated!'
                  : `${missingCount} of ${series.episodes.length} video files are dislocated`}
              </h3>
              <p className="text-xs text-red-200/75 mt-0.5">
                The files were moved, renamed, or deleted on your PC. Relocate the new folder
                to keep all your watch progress & metadata, or delete this entry.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              onClick={handleRelocate}
              disabled={relocating}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-xs font-semibold shadow-md"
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
                onClick={() => onRemoveMissing(series.id, health.missingEpisodeIds)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-200 text-xs font-medium"
              >
                Remove Missing
              </button>
            )}
            <button
              onClick={() => {
                if (
                  confirm(
                    `Delete "${series.title}" from your Ember Player library?`
                  )
                ) {
                  onDeleteSeries(series.id);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Series
            </button>
          </div>
        </div>
      )}

      {/* Hero Banner */}
      <div className="relative px-7 py-7 border-b border-white/[0.06] overflow-hidden">
        {coverUrl && (
          <div
            className="absolute inset-0 bg-cover bg-center opacity-15 blur-2xl scale-110 pointer-events-none"
            style={{ backgroundImage: `url(${coverUrl})` }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-surface-950 via-surface-950/85 to-surface-950/60 pointer-events-none" />

        {/* Top Back / Fullscreen Navigation Row */}
        <div className="relative flex items-center justify-between gap-3 mb-5">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-900/90 hover:bg-white/10 text-zinc-200 hover:text-white border border-white/10 text-xs font-medium transition-colors"
            title="Back to Library"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to Library
          </button>

          {isFullscreen && onExitFullscreen && (
            <button
              onClick={onExitFullscreen}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-900/90 hover:bg-white/10 text-zinc-300 hover:text-white border border-white/10 text-xs font-medium transition-colors"
              title="Exit Fullscreen"
            >
              <Minimize className="w-3.5 h-3.5" />
              Exit Fullscreen
            </button>
          )}
        </div>

        <div className="relative flex flex-col md:flex-row gap-6 items-start md:items-center">
          <div className="w-56 aspect-video rounded-xl overflow-hidden bg-surface-850 border border-white/10 shadow-2xl shrink-0">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={series.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
                No Preview
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              <span className="px-2 py-0.5 rounded-md bg-ember-500/20 text-ember-300 text-[10px] font-semibold uppercase tracking-wider border border-ember-500/30">
                {series.type}
              </span>
              {seasons.length > 1 && (
                <span className="inline-flex items-center gap-1 text-xs text-zinc-300">
                  <Layers className="w-3 h-3 text-ember-400" />
                  {seasons.length} Seasons
                </span>
              )}
              <span className="text-xs text-zinc-400">
                • {series.episodes.length}{' '}
                {series.episodes.length === 1 ? 'Episode' : 'Episodes'}
              </span>
              {cleanedCount > 0 && (
                <span className="text-xs text-emerald-400">
                  • {cleanedCount} Cinema Cleaned
                </span>
              )}
              {activeWatermarks > 0 && (
                <span className="text-xs text-ember-400">
                  • {activeWatermarks} Watermark Box{activeWatermarks > 1 ? 'es' : ''} Active
                </span>
              )}
              {introDetectedCount > 0 && (
                <span className="text-xs text-amber-400">
                  • {introDetectedCount} Intros Ready
                </span>
              )}
            </div>

            <h1 className="text-2xl font-bold text-white truncate">
              {series.title}
            </h1>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-2.5 mt-4">
              {nextToWatch && !missingSet.has(nextToWatch.id) && (
                <button
                  onClick={() => onPlayEpisode(series, nextToWatch)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-sm font-semibold shadow-lg shadow-ember-600/30 transition-all"
                >
                  <Play className="w-4 h-4 fill-white" />
                  {nextToWatch.lastPosition > 3 && !nextToWatch.watched
                    ? `Resume ${nextToWatch.season ? `${nextToWatch.season} ` : ''}Ep ${
                        nextToWatch.episodeNumber
                      } (${formatTime(nextToWatch.lastPosition)})`
                    : `Play ${nextToWatch.season ? `${nextToWatch.season} ` : ''}Episode ${
                        nextToWatch.episodeNumber
                      }`}
                </button>
              )}

              {isCleaning ? (
                <button
                  onClick={onCancelClean}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/50 text-red-200 text-xs font-semibold transition-all"
                >
                  <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                  Stop Cinema Clean
                </button>
              ) : (
                <button
                  onClick={handleCinemaCleanAll}
                  disabled={isCleaning || missingCount === series.episodes.length}
                  title="Permanently remove the saved watermark box(es) from all episodes using GPU acceleration"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-ember-500/15 hover:bg-ember-500/25 border border-ember-500/40 text-ember-200 text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none transition-all"
                >
                  <Wand2 className="w-3.5 h-3.5 text-ember-400" />
                  Cinema Clean All Videos (GPU)
                </button>
              )}

              <button
                onClick={handleScanIntros}
                disabled={scanningIntros || series.episodes.length < 2}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/50 text-zinc-200 text-xs font-medium disabled:opacity-40 transition-all"
              >
                {scanningIntros ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-ember-400" />
                )}
                {scanningIntros ? 'Scanning Intros...' : 'Scan Intros'}
              </button>

              <button
                onClick={() => onAddFolder(series.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium transition-all"
              >
                <FolderInput className="w-3.5 h-3.5" />
                Add Folder
              </button>

              <button
                onClick={() => onAddEpisodes(series.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Files
              </button>

              <button
                onClick={() => onOpenSeriesSettings(series)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/40 text-zinc-300 hover:text-white text-xs font-medium transition-all"
                title="Series Settings & Relocate Folder"
              >
                <Settings className="w-3.5 h-3.5 text-ember-400" />
                Settings
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Season Selector Bar (when series has multiple season folders) */}
      {seasons.length > 1 && (
        <div className="px-7 pt-5 pb-1 flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500 mr-2">
            <Layers className="w-3.5 h-3.5 text-ember-400" />
            Seasons:
          </div>
          {seasons.map((seasonName) => {
            const count = series.episodes.filter((e) => e.season === seasonName).length;
            const active = selectedSeason === seasonName;
            return (
              <button
                key={seasonName}
                onClick={() => setSelectedSeason(seasonName)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                  active
                    ? 'bg-ember-500 text-white border-ember-400 shadow-md shadow-ember-600/30'
                    : 'bg-surface-850 text-zinc-300 border-white/10 hover:text-white hover:border-ember-500/40'
                }`}
              >
                {seasonName}{' '}
                <span className={active ? 'text-ember-100/80' : 'text-zinc-500'}>
                  ({count})
                </span>
              </button>
            );
          })}
          <button
            onClick={() => setSelectedSeason('__all__')}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
              selectedSeason === '__all__'
                ? 'bg-ember-500/20 text-ember-200 border-ember-500'
                : 'bg-surface-900 text-zinc-400 border-white/10 hover:text-white'
            }`}
          >
            All ({series.episodes.length})
          </button>
        </div>
      )}

      {/* Episodes List */}
      <div className="px-7 py-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400 mb-4">
          {seasons.length > 1 && selectedSeason !== '__all__'
            ? `${selectedSeason} — Episodes (${visibleEpisodes.length})`
            : `Episodes (${visibleEpisodes.length})`}
        </h2>

        <div className="space-y-2.5">
          {visibleEpisodes.map((ep) => {
            const thumb = getThumbUrl(serverPort, ep.thumbnailPath);
            const isMissing = missingSet.has(ep.id);
            const pct =
              ep.duration > 0
                ? Math.min(100, Math.round((ep.lastPosition / ep.duration) * 100))
                : 0;

            return (
              <div
                key={ep.id}
                onClick={() => handleEpisodeClick(ep)}
                className={`group flex items-center gap-4 p-3 rounded-2xl border cursor-pointer transition-all ${
                  isMissing
                    ? 'bg-red-500/5 border-red-500/30 hover:bg-red-500/10'
                    : 'bg-surface-900/90 hover:bg-surface-850 border-white/[0.06] hover:border-ember-500/40'
                }`}
              >
                <div className="relative w-36 aspect-video rounded-xl overflow-hidden bg-surface-800 shrink-0">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={ep.title}
                      className={`w-full h-full object-cover transition-transform duration-200 ${
                        isMissing ? 'opacity-40 grayscale' : 'group-hover:scale-105'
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
                  ) : (
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <div className="w-9 h-9 rounded-full bg-ember-500 text-white flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-white ml-0.5" />
                      </div>
                    </div>
                  )}
                  {pct > 0 && !isMissing && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-black/60">
                      <div
                        className="h-full bg-ember-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    {ep.season && selectedSeason === '__all__' && seasons.length > 1 && (
                      <span className="px-1.5 py-0.5 rounded bg-surface-800 text-[10px] font-medium text-zinc-300 shrink-0">
                        {ep.season}
                      </span>
                    )}
                    <span className="text-xs font-bold text-ember-400 shrink-0">
                      EP {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    <h3 className="text-sm font-medium text-zinc-100 truncate group-hover:text-white">
                      {ep.title}
                    </h3>
                    {ep.watched && !isMissing && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                  </div>

                  <div className="flex items-center gap-3 mt-1.5 text-xs text-zinc-400 flex-wrap">
                    {isMissing ? (
                      <span className="inline-flex items-center gap-1 text-red-400 font-medium">
                        <AlertTriangle className="w-3 h-3" />
                        File missing / dislocated — click to relocate
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-zinc-500" />
                          {ep.duration > 0 ? formatTime(ep.duration) : '--:--'}
                        </span>
                        {ep.width > 0 && (
                          <span className="text-zinc-500">
                            {ep.width}×{ep.height}
                          </span>
                        )}
                        {ep.watermarkCleaned && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[11px] border border-emerald-500/25">
                            <Wand2 className="w-2.5 h-2.5" />
                            Cinema Clean
                          </span>
                        )}
                        {ep.intro && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ember-500/15 text-ember-300 text-[11px] border border-ember-500/25">
                            <Sparkles className="w-2.5 h-2.5" />
                            Intro {formatTime(ep.intro.start)} – {formatTime(ep.intro.end)}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveEpisode(series.id, ep.id);
                  }}
                  className="p-2 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-white/5 opacity-0 group-hover:opacity-100 transition-all"
                  title="Remove episode from series"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
