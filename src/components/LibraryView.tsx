import React, { useMemo, useState } from 'react';
import {
  Plus,
  Play,
  Search,
  Tv,
  Film,
  Sparkles,
  Eraser,
  Trash2,
  FolderPlus,
  Settings,
  AlertTriangle,
  Layers,
  Minimize,
  Heart,
  Star,
  LayoutGrid,
  Grid3X3,
  List,
  ChevronLeft,
  ChevronRight,
  Clock,
  PlayCircle,
  Wand2,
  Upload,
} from 'lucide-react';
import { Episode, Series, SeriesFileHealth } from '../types';
import {
  formatDurationHuman,
  formatResolutionBadge,
  formatTime,
  getThumbUrl,
} from '../utils/format';

export type LibraryMode = 'home' | 'library' | 'favorites';
type SortKey = 'recent' | 'title' | 'episodes' | 'progress' | 'rating';
type ViewDensity = 'cinema' | 'compact' | 'list';

interface LibraryViewProps {
  mode: LibraryMode;
  seriesList: Series[];
  fileHealth: Record<string, SeriesFileHealth>;
  serverPort: number;
  isFullscreen?: boolean;
  onExitFullscreen?: () => void;
  onOpenAddModal: () => void;
  onQuickPlayFile: () => void;
  onSelectSeries: (series: Series) => void;
  onQuickPlay: (series: Series) => void;
  onPlayEpisode: (series: Series, episode: Episode) => void;
  onToggleFavorite: (series: Series) => void;
  onOpenSeriesSettings: (series: Series) => void;
  onDeleteSeries: (seriesId: string) => void;
}

function getSeriesCover(serverPort: number, s: Series): string | undefined {
  return getThumbUrl(
    serverPort,
    s.customCoverPath || s.coverPath || s.episodes[0]?.thumbnailPath
  );
}

function getResumeEpisode(
  series: Series,
  missingSet: Set<string>
): Episode | undefined {
  const lastEp = series.lastWatchedEpisodeId
    ? series.episodes.find((e) => e.id === series.lastWatchedEpisodeId)
    : undefined;
  return (
    (lastEp && !lastEp.watched && !missingSet.has(lastEp.id) ? lastEp : undefined) ||
    series.episodes.find((e) => !e.watched && !missingSet.has(e.id)) ||
    series.episodes.find((e) => !missingSet.has(e.id)) ||
    series.episodes[0]
  );
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  mode,
  seriesList,
  fileHealth,
  serverPort,
  isFullscreen = false,
  onExitFullscreen,
  onOpenAddModal,
  onQuickPlayFile,
  onSelectSeries,
  onQuickPlay,
  onPlayEpisode,
  onToggleFavorite,
  onOpenSeriesSettings,
  onDeleteSeries,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'anime' | 'series'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [density, setDensity] = useState<ViewDensity>('cinema');
  const [heroIndex, setHeroIndex] = useState(0);

  const baseList = useMemo(() => {
    if (mode === 'favorites') {
      return seriesList.filter((s) => s.favorite);
    }
    return seriesList;
  }, [seriesList, mode]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = baseList.filter((s) => {
      if (typeFilter !== 'all' && s.type !== typeFilter) return false;
      if (q) {
        const hay = `${s.title} ${(s.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'title':
          return a.title.localeCompare(b.title);
        case 'episodes':
          return b.episodes.length - a.episodes.length;
        case 'rating':
          return (b.rating || 0) - (a.rating || 0) || b.updatedAt - a.updatedAt;
        case 'progress': {
          const pa =
            a.episodes.length > 0
              ? a.episodes.filter((e) => e.watched).length / a.episodes.length
              : 0;
          const pb =
            b.episodes.length > 0
              ? b.episodes.filter((e) => e.watched).length / b.episodes.length
              : 0;
          return pb - pa;
        }
        case 'recent':
        default:
          return (b.lastWatchedAt || b.updatedAt) - (a.lastWatchedAt || a.updatedAt);
      }
    });
  }, [baseList, typeFilter, search, sortBy]);

  // Continue Watching items (series with in-progress playback or recent watch)
  const continueWatching = useMemo(() => {
    const items: Array<{ series: Series; episode: Episode; pct: number; remaining: number }> = [];
    for (const s of seriesList) {
      const missingSet = new Set(fileHealth[s.id]?.missingEpisodeIds || []);
      const inProgressEp =
        (s.lastWatchedEpisodeId
          ? s.episodes.find(
              (e) =>
                e.id === s.lastWatchedEpisodeId &&
                !missingSet.has(e.id) &&
                (!e.watched || s.episodes.some((other) => !other.watched))
            )
          : undefined) ||
        s.episodes.find((e) => !e.watched && e.lastPosition > 5 && !missingSet.has(e.id));

      if (inProgressEp) {
        // If lastWatched was finished, point to next unwatched episode
        const target =
          inProgressEp.watched
            ? s.episodes.find((e) => !e.watched && !missingSet.has(e.id))
            : inProgressEp;
        if (!target) continue;
        const pct =
          target.duration > 0
            ? Math.min(100, Math.round((target.lastPosition / target.duration) * 100))
            : 0;
        items.push({
          series: s,
          episode: target,
          pct,
          remaining: Math.max(0, (target.duration || 0) - (target.lastPosition || 0)),
        });
      }
    }
    return items
      .sort(
        (a, b) =>
          (b.series.lastWatchedAt || b.series.updatedAt) -
          (a.series.lastWatchedAt || a.series.updatedAt)
      )
      .slice(0, 8);
  }, [seriesList, fileHealth]);

  // Spotlight carousel items (top 5 most relevant titles)
  const heroCandidates = useMemo(() => {
    if (seriesList.length === 0) return [];
    const ordered = [...seriesList].sort((a, b) => {
      const scoreA = (a.lastWatchedAt || 0) + (a.favorite ? 1e12 : 0) + a.updatedAt * 0.1;
      const scoreB = (b.lastWatchedAt || 0) + (b.favorite ? 1e12 : 0) + b.updatedAt * 0.1;
      return scoreB - scoreA;
    });
    return ordered.slice(0, 5);
  }, [seriesList]);

  const activeHero =
    heroCandidates.length > 0 ? heroCandidates[heroIndex % heroCandidates.length] : null;

  const dislocatedSeriesCount = useMemo(
    () => seriesList.filter((s) => (fileHealth[s.id]?.missingCount || 0) > 0).length,
    [seriesList, fileHealth]
  );

  // Empty Library Onboarding Screen
  if (seriesList.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto px-8 py-10 flex items-center justify-center relative">
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[540px] h-[340px] rounded-full bg-ember-500/10 blur-[120px]" />
        </div>

        <div className="relative max-w-xl w-full text-center p-10 rounded-3xl cinema-glass-strong">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-ember-400/25 via-ember-500/15 to-ember-700/10 border border-ember-500/35 flex items-center justify-center mb-6 shadow-[0_0_32px_rgb(var(--accent-500)/0.25)]">
            <FolderPlus className="w-8 h-8 text-ember-400" />
          </div>

          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ember-400 mb-2">
            Welcome to Ember Player
          </div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white">
            Your Private Cinema Awaits
          </h1>
          <p className="text-sm text-zinc-400 mt-3 leading-relaxed max-w-md mx-auto">
            Import an anime or series folder to unlock smart per-season intro skipping, watermark
            removal, live Ambilight glow, 6-band Audio EQ, and cinema subtitle styling.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAddModal}
              className="cinema-btn-primary inline-flex items-center gap-2 px-6 py-3 rounded-xl text-white text-sm font-semibold"
            >
              <Plus className="w-4 h-4" />
              Import Folder or Series
            </button>
            <button
              type="button"
              onClick={onQuickPlayFile}
              className="tactile inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-200 hover:text-white text-sm font-medium"
            >
              <PlayCircle className="w-4 h-4 text-ember-400" />
              Quick Play Single File
            </button>
          </div>

          <div className="mt-7 pt-5 border-t border-white/[0.06] flex items-center justify-center gap-2 text-xs text-zinc-500">
            <Upload className="w-3.5 h-3.5 text-ember-400/70" />
            <span>Tip: Drag & drop any folder or video file directly onto this window</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto pb-12">
      {/* ============================================================
          CINEMATIC HERO SPOTLIGHT (Cinema Hub mode)
         ============================================================ */}
      {mode === 'home' && activeHero && (
        <section className="relative overflow-hidden border-b border-white/[0.06]">
          {/* Ambient Blurred Backdrop */}
          {(() => {
            const heroCover = getSeriesCover(serverPort, activeHero);
            const missingSet = new Set(fileHealth[activeHero.id]?.missingEpisodeIds || []);
            const resumeEp = getResumeEpisode(activeHero, missingSet);
            const watchedCount = activeHero.episodes.filter((e) => e.watched).length;
            const resBadge = formatResolutionBadge(
              resumeEp?.width || activeHero.episodes[0]?.width,
              resumeEp?.height || activeHero.episodes[0]?.height
            );
            const seasonCount = new Set(
              activeHero.episodes.map((e) => e.season).filter(Boolean)
            ).size;
            const totalDuration = activeHero.episodes.reduce((a, e) => a + (e.duration || 0), 0);

            return (
              <>
                {heroCover && (
                  <div
                    className="absolute inset-0 bg-cover bg-center scale-105 opacity-35 blur-2xl transition-all duration-700 pointer-events-none"
                    style={{ backgroundImage: `url(${heroCover})` }}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-r from-surface-950 via-surface-950/85 to-surface-950/35 pointer-events-none" />
                <div className="absolute inset-0 bg-gradient-to-t from-surface-950 via-transparent to-surface-950/40 pointer-events-none" />

                <div className="relative px-8 py-8 flex flex-col lg:flex-row lg:items-center justify-between gap-7">
                  {/* Left Metadata & CTAs */}
                  <div className="max-w-2xl min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-3">
                      <span className="px-2.5 py-0.5 rounded-full bg-ember-500/20 border border-ember-500/35 text-ember-300 text-[10.5px] font-bold uppercase tracking-[0.12em]">
                        {activeHero.lastWatchedAt ? 'Up Next' : 'Featured'} • {activeHero.type}
                      </span>
                      {resBadge && (
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.08] border border-white/10 text-[10.5px] font-mono font-semibold text-zinc-200">
                          {resBadge}
                        </span>
                      )}
                      {seasonCount > 1 && (
                        <span className="text-xs text-zinc-300 inline-flex items-center gap-1">
                          <Layers className="w-3 h-3 text-ember-400" />
                          {seasonCount} Seasons
                        </span>
                      )}
                      <span className="text-xs text-zinc-400 tabular-nums">
                        {watchedCount}/{activeHero.episodes.length} Episodes
                      </span>
                      {totalDuration > 0 && (
                        <span className="text-xs text-zinc-500 tabular-nums">
                          • {formatDurationHuman(totalDuration)}
                        </span>
                      )}
                      {activeHero.rating && (
                        <span className="inline-flex items-center gap-0.5 text-amber-400 text-xs font-semibold">
                          <Star className="w-3.5 h-3.5 fill-amber-400" />
                          {activeHero.rating}
                        </span>
                      )}
                    </div>

                    <h1 className="font-display text-3xl md:text-4xl font-extrabold tracking-tight text-white leading-[1.08] line-clamp-2">
                      {activeHero.title}
                    </h1>

                    {resumeEp && (
                      <p className="text-sm text-zinc-300 mt-2.5 truncate">
                        <span className="text-ember-400 font-semibold">
                          {resumeEp.season ? `${resumeEp.season} • ` : ''}Ep{' '}
                          {resumeEp.episodeNumber}
                        </span>{' '}
                        — {resumeEp.title}
                        {resumeEp.lastPosition > 5 && !resumeEp.watched && (
                          <span className="text-zinc-400 font-mono tabular-nums text-xs ml-2">
                            ({formatTime(resumeEp.lastPosition)} / {formatTime(resumeEp.duration)})
                          </span>
                        )}
                      </p>
                    )}

                    {/* Feature chips */}
                    {(activeHero.tags?.length ||
                      activeHero.episodes.some((e) => e.watermarkCleaned) ||
                      activeHero.episodes.some((e) => e.intro)) && (
                      <div className="flex items-center gap-2 flex-wrap mt-3">
                        {activeHero.episodes.some((e) => e.watermarkCleaned) && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 text-[11px] font-medium">
                            <Wand2 className="w-3 h-3" />
                            Cinema Clean
                          </span>
                        )}
                        {activeHero.episodes.some((e) => e.intro) && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/25 text-amber-300 text-[11px] font-medium">
                            <Sparkles className="w-3 h-3" />
                            Auto Intro Skip
                          </span>
                        )}
                        {(activeHero.tags || []).slice(0, 4).map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[11px] text-zinc-300"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* CTA Row */}
                    <div className="flex items-center gap-3 flex-wrap mt-6">
                      {resumeEp && !missingSet.has(resumeEp.id) && (
                        <button
                          type="button"
                          onClick={() => onPlayEpisode(activeHero, resumeEp)}
                          className="cinema-btn-primary inline-flex items-center gap-2.5 px-6 py-3 rounded-xl text-white text-sm font-semibold"
                        >
                          <Play className="w-4 h-4 fill-white ml-0.5" />
                          {resumeEp.lastPosition > 5 && !resumeEp.watched
                            ? `Resume Ep ${resumeEp.episodeNumber}`
                            : `Play Episode ${resumeEp.episodeNumber}`}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSelectSeries(activeHero)}
                        className="tactile px-5 py-3 rounded-xl cinema-glass hover:bg-white/[0.1] text-sm font-medium text-zinc-100"
                      >
                        Episodes & Details
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(activeHero)}
                        className={`tactile p-3 rounded-xl border ${
                          activeHero.favorite
                            ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                            : 'cinema-glass text-zinc-300 hover:text-white'
                        }`}
                        title={activeHero.favorite ? 'Remove from Favorites' : 'Add to Favorites'}
                      >
                        <Heart
                          className={`w-4 h-4 ${activeHero.favorite ? 'fill-rose-400 text-rose-400' : ''}`}
                        />
                      </button>

                      {isFullscreen && onExitFullscreen && (
                        <button
                          type="button"
                          onClick={onExitFullscreen}
                          className="tactile inline-flex items-center gap-1.5 px-3.5 py-3 rounded-xl cinema-glass text-zinc-300 hover:text-white text-xs font-medium"
                        >
                          <Minimize className="w-3.5 h-3.5" />
                          Exit Fullscreen
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right Floating Preview Frame + Carousel Controls */}
                  <div className="hidden lg:flex flex-col items-end gap-3 shrink-0">
                    <div
                      onClick={() =>
                        resumeEp && !missingSet.has(resumeEp.id)
                          ? onPlayEpisode(activeHero, resumeEp)
                          : onSelectSeries(activeHero)
                      }
                      className="group relative w-[340px] aspect-video rounded-2xl overflow-hidden border border-white/15 shadow-[0_24px_56px_-14px_rgba(0,0,0,0.85)] cursor-pointer"
                    >
                      {heroCover ? (
                        <img
                          src={heroCover}
                          alt={activeHero.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-expo"
                        />
                      ) : (
                        <div className="w-full h-full bg-surface-850 flex items-center justify-center">
                          <Tv className="w-10 h-10 text-zinc-700" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <div className="w-14 h-14 rounded-full bg-ember-500/95 text-white flex items-center justify-center shadow-[0_0_32px_rgb(var(--accent-500)/0.75)]">
                          <Play className="w-6 h-6 fill-white ml-0.5" />
                        </div>
                      </div>
                      {resumeEp && resumeEp.duration > 0 && resumeEp.lastPosition > 3 && (
                        <div className="absolute bottom-0 inset-x-0 h-1.5 bg-white/20">
                          <div
                            className="h-full bg-ember-400"
                            style={{
                              width: `${Math.min(
                                100,
                                (resumeEp.lastPosition / resumeEp.duration) * 100
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>

                    {heroCandidates.length > 1 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setHeroIndex(
                              (i) => (i - 1 + heroCandidates.length) % heroCandidates.length
                            )
                          }
                          className="tactile p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300"
                          title="Previous Spotlight"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <div className="flex items-center gap-1.5">
                          {heroCandidates.map((c, idx) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setHeroIndex(idx)}
                              className={`h-1.5 rounded-full transition-all ${
                                idx === heroIndex % heroCandidates.length
                                  ? 'w-5 bg-ember-400'
                                  : 'w-1.5 bg-white/25 hover:bg-white/45'
                              }`}
                              title={c.title}
                            />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setHeroIndex((i) => (i + 1) % heroCandidates.length)}
                          className="tactile p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300"
                          title="Next Spotlight"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            );
          })()}
        </section>
      )}

      <div className="px-8 pt-6 space-y-8">
        {/* Dislocated Files Alert */}
        {dislocatedSeriesCount > 0 && (
          <div className="px-4 py-3 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center gap-3 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>
              <strong>
                {dislocatedSeriesCount}{' '}
                {dislocatedSeriesCount === 1 ? 'series has' : 'series have'} dislocated files.
              </strong>{' '}
              Click the gear icon on a card or open the series to relocate the folder seamlessly.
            </span>
          </div>
        )}

        {/* ============================================================
            CONTINUE WATCHING RAIL (Home mode)
           ============================================================ */}
        {mode === 'home' && continueWatching.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-3.5">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-ember-400" />
                <h2 className="font-display text-lg font-bold tracking-tight text-white">
                  Continue Watching
                </h2>
              </div>
              <span className="text-xs text-zinc-500 tabular-nums">
                {continueWatching.length} active
              </span>
            </div>

            <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
              {continueWatching.map(({ series, episode, pct, remaining }) => {
                const thumb = getThumbUrl(
                  serverPort,
                  episode.thumbnailPath || series.customCoverPath || series.coverPath
                );
                return (
                  <div
                    key={`${series.id}-${episode.id}`}
                    onClick={() => onPlayEpisode(series, episode)}
                    className="cinema-card group shrink-0 w-72 rounded-2xl overflow-hidden cursor-pointer"
                  >
                    <div className="relative aspect-video bg-surface-850 overflow-hidden">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={episode.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-expo"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Film className="w-8 h-8 text-zinc-700" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-surface-950 via-black/15 to-transparent" />
                      {remaining > 10 && (
                        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md text-[10.5px] font-mono tabular-nums text-zinc-200">
                          {formatDurationHuman(remaining)} left
                        </span>
                      )}
                      <div className="absolute bottom-2.5 right-2.5 w-9 h-9 rounded-full bg-ember-500 text-white flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all">
                        <Play className="w-4 h-4 fill-white ml-0.5" />
                      </div>
                      <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
                        <div
                          className="h-full bg-gradient-to-r from-ember-600 to-ember-400"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] font-semibold text-ember-400 truncate">
                        {series.title}
                      </div>
                      <div className="text-xs font-medium text-zinc-100 truncate mt-0.5">
                        {episode.season ? `${episode.season} • ` : ''}Ep {episode.episodeNumber} —{' '}
                        {episode.title}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ============================================================
            LIBRARY HEADER + FILTER / SORT / DENSITY BAR
           ============================================================ */}
        <section>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                {mode === 'favorites'
                  ? 'Favorites'
                  : mode === 'library'
                  ? 'All Library'
                  : 'Your Collection'}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                {filtered.length} {filtered.length === 1 ? 'title' : 'titles'}
                {mode === 'favorites' ? ' starred in favorites' : ' ready to stream locally'}
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {/* Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search titles or tags..."
                  className="pl-8 pr-3 py-1.5 w-48 rounded-xl bg-surface-900 border border-white/[0.08] text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500 transition-colors"
                />
              </div>

              {/* Type pills */}
              <div className="flex items-center p-0.5 rounded-xl bg-surface-900 border border-white/[0.07]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'anime', label: 'Anime' },
                    { id: 'series', label: 'Series' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTypeFilter(tab.id)}
                    className={`px-3 py-1 rounded-[10px] text-xs font-medium transition-colors ${
                      typeFilter === tab.id
                        ? 'bg-ember-500 text-white shadow'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Sort dropdown */}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="px-3 py-1.5 rounded-xl bg-surface-900 border border-white/[0.08] text-xs text-zinc-200 focus:outline-none focus:border-ember-500 cursor-pointer"
                title="Sort library"
              >
                <option value="recent">Sort: Recent</option>
                <option value="title">Sort: A – Z</option>
                <option value="episodes">Sort: Episodes</option>
                <option value="progress">Sort: Progress</option>
                <option value="rating">Sort: Rating</option>
              </select>

              {/* View Density */}
              <div className="flex items-center p-0.5 rounded-xl bg-surface-900 border border-white/[0.07]">
                {(
                  [
                    { id: 'cinema', icon: LayoutGrid, label: 'Cinema Grid' },
                    { id: 'compact', icon: Grid3X3, label: 'Compact Grid' },
                    { id: 'list', icon: List, label: 'List View' },
                  ] as const
                ).map((v) => {
                  const Icon = v.icon;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setDensity(v.id)}
                      title={v.label}
                      className={`p-1.5 rounded-[10px] transition-colors ${
                        density === v.id
                          ? 'bg-ember-500/20 text-ember-300'
                          : 'text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>

              {mode !== 'home' && isFullscreen && onExitFullscreen && (
                <button
                  type="button"
                  onClick={onExitFullscreen}
                  className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-900 border border-white/10 text-zinc-300 hover:text-white text-xs"
                >
                  <Minimize className="w-3.5 h-3.5" />
                  Exit FS
                </button>
              )}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="py-16 text-center rounded-2xl bg-surface-900/50 border border-white/[0.05]">
              <p className="text-sm text-zinc-400">
                {mode === 'favorites'
                  ? 'No favorite titles yet. Click the heart icon on any anime or series to star it.'
                  : `No titles match "${search}".`}
              </p>
            </div>
          ) : density === 'list' ? (
            /* DETAILED LIST VIEW */
            <div className="space-y-2">
              {filtered.map((series) => {
                const thumb = getSeriesCover(serverPort, series);
                const watchedCount = series.episodes.filter((e) => e.watched).length;
                const missingCount = fileHealth[series.id]?.missingCount || 0;
                const progressPct =
                  series.episodes.length > 0
                    ? Math.round((watchedCount / series.episodes.length) * 100)
                    : 0;
                const resBadge = formatResolutionBadge(
                  series.episodes[0]?.width,
                  series.episodes[0]?.height
                );

                return (
                  <div
                    key={series.id}
                    onClick={() => onSelectSeries(series)}
                    className={`group flex items-center gap-4 p-3 rounded-2xl bg-surface-900/90 hover:bg-surface-850 border cursor-pointer transition-all ${
                      missingCount > 0
                        ? 'border-red-500/40'
                        : 'border-white/[0.06] hover:border-ember-500/40'
                    }`}
                  >
                    <div className="w-28 aspect-video rounded-xl overflow-hidden bg-surface-800 shrink-0 relative">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={series.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Tv className="w-5 h-5 text-zinc-700" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-ember-500/15 text-ember-300">
                          {series.type}
                        </span>
                        <h3 className="text-sm font-semibold text-white truncate group-hover:text-ember-300">
                          {series.title}
                        </h3>
                        {resBadge && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                            {resBadge}
                          </span>
                        )}
                        {series.rating && (
                          <span className="inline-flex items-center gap-0.5 text-amber-400 text-xs">
                            <Star className="w-3 h-3 fill-amber-400" />
                            {series.rating}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-xs text-zinc-400 tabular-nums">
                        <span>
                          {watchedCount}/{series.episodes.length} watched ({progressPct}%)
                        </span>
                        {missingCount > 0 && (
                          <span className="text-red-400 font-medium">
                            {missingCount} files moved
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(series);
                        }}
                        className="p-2 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-white/[0.06]"
                        title="Favorite"
                      >
                        <Heart
                          className={`w-4 h-4 ${
                            series.favorite ? 'fill-rose-400 text-rose-400' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickPlay(series);
                        }}
                        className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-ember-500/20 hover:bg-ember-500 text-ember-200 hover:text-white text-xs font-semibold"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Play
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSeriesSettings(series);
                        }}
                        className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                        title="Settings"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* CINEMA / COMPACT CARD GRID */
            <div
              className={
                density === 'compact'
                  ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4'
                  : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5'
              }
            >
              {filtered.map((series) => {
                const thumb = getSeriesCover(serverPort, series);
                const watchedCount = series.episodes.filter((e) => e.watched).length;
                const introCount = series.episodes.filter((e) => e.intro).length;
                const cleanedCount = series.episodes.filter((e) => e.watermarkCleaned).length;
                const activeWatermarks = series.watermarks.filter((w) => w.enabled).length;
                const seasonCount = new Set(
                  series.episodes.map((e) => e.season).filter(Boolean)
                ).size;
                const missingCount = fileHealth[series.id]?.missingCount || 0;
                const progressPct =
                  series.episodes.length > 0
                    ? Math.round((watchedCount / series.episodes.length) * 100)
                    : 0;
                const resBadge = formatResolutionBadge(
                  series.episodes[0]?.width,
                  series.episodes[0]?.height
                );

                return (
                  <div
                    key={series.id}
                    onClick={() => onSelectSeries(series)}
                    className={`cinema-card group relative rounded-2xl overflow-hidden cursor-pointer ${
                      missingCount > 0 ? '!border-red-500/45' : ''
                    }`}
                  >
                    {/* Cover */}
                    <div className="relative aspect-video bg-surface-850 overflow-hidden">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={series.title}
                          className="w-full h-full object-cover group-hover:scale-[1.06] transition-transform duration-500 ease-expo"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-surface-800 to-surface-900">
                          {series.type === 'anime' ? (
                            <Tv className="w-10 h-10 text-zinc-700" />
                          ) : (
                            <Film className="w-10 h-10 text-zinc-700" />
                          )}
                        </div>
                      )}

                      <div className="absolute inset-0 bg-gradient-to-t from-surface-900 via-black/15 to-transparent" />

                      {/* Top-left Badges */}
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[10px] font-bold uppercase tracking-wider text-ember-300 border border-ember-500/30">
                          {series.type}
                        </span>
                        {resBadge && (
                          <span className="px-1.5 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[10px] font-mono font-semibold text-zinc-200 border border-white/10">
                            {resBadge}
                          </span>
                        )}
                        {missingCount > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600/90 text-[10px] font-semibold text-white">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            Moved ({missingCount})
                          </span>
                        )}
                      </div>

                      {/* Top-right Action Buttons */}
                      <div
                        className={`absolute top-2.5 right-2.5 flex items-center gap-1 transition-opacity duration-150 ${
                          missingCount > 0 || series.favorite
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(series);
                          }}
                          className="p-1.5 rounded-lg bg-black/70 backdrop-blur-md text-zinc-300 hover:text-rose-400 transition-colors"
                          title={series.favorite ? 'Remove Favorite' : 'Add Favorite'}
                        >
                          <Heart
                            className={`w-3.5 h-3.5 ${
                              series.favorite ? 'fill-rose-400 text-rose-400' : ''
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSeriesSettings(series);
                          }}
                          className="p-1.5 rounded-lg bg-black/70 backdrop-blur-md text-zinc-300 hover:text-ember-300 opacity-0 group-hover:opacity-100 transition-all"
                          title="Series Settings"
                        >
                          <Settings className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              confirm(
                                `Remove "${series.title}" from library? (Your video files on PC will NOT be deleted)`
                              )
                            ) {
                              onDeleteSeries(series.id);
                            }
                          }}
                          className="p-1.5 rounded-lg bg-black/70 backdrop-blur-md text-zinc-300 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all"
                          title="Remove from library"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Quick Play */}
                      {series.episodes.length > 0 && missingCount < series.episodes.length && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickPlay(series);
                          }}
                          className="tactile absolute bottom-3 right-3 w-10 h-10 rounded-full bg-ember-500 hover:bg-ember-400 text-white flex items-center justify-center shadow-[0_0_24px_rgb(var(--accent-500)/0.65)] opacity-0 group-hover:opacity-100 translate-y-1.5 group-hover:translate-y-0 transition-all duration-200 ease-expo"
                          title="Play"
                        >
                          <Play className="w-4 h-4 fill-white ml-0.5" />
                        </button>
                      )}

                      {/* Episode / Season pill */}
                      <span className="absolute bottom-2.5 left-2.5 text-[10.5px] font-medium tabular-nums text-zinc-200 bg-black/70 backdrop-blur-md px-2 py-0.5 rounded-md inline-flex items-center gap-1 border border-white/[0.06]">
                        {seasonCount > 1 && (
                          <>
                            <Layers className="w-3 h-3 text-ember-400" />
                            <span>{seasonCount}S •</span>
                          </>
                        )}
                        {series.episodes.length} {series.episodes.length === 1 ? 'Ep' : 'Eps'}
                      </span>
                    </div>

                    {/* Body */}
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display font-semibold text-[14px] text-zinc-100 truncate group-hover:text-ember-300 transition-colors">
                          {series.title}
                        </h3>
                        {series.rating && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-400 shrink-0 tabular-nums">
                            <Star className="w-3 h-3 fill-amber-400" />
                            {series.rating}
                          </span>
                        )}
                      </div>

                      {density === 'cinema' && (
                        <div className="flex items-center gap-1.5 mt-2 flex-wrap min-h-[22px]">
                          {missingCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500/15 text-red-300 text-[10px] font-medium border border-red-500/25">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              Relocate
                            </span>
                          )}
                          {(cleanedCount > 0 || activeWatermarks > 0) && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-300 text-[10px] font-medium border border-emerald-500/20">
                              <Eraser className="w-2.5 h-2.5" />
                              {cleanedCount > 0 ? `Clean (${cleanedCount})` : 'WM Shield'}
                            </span>
                          )}
                          {introCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-300 text-[10px] font-medium border border-amber-500/20">
                              <Sparkles className="w-2.5 h-2.5" />
                              Intro ({introCount})
                            </span>
                          )}
                          {missingCount === 0 &&
                            cleanedCount === 0 &&
                            activeWatermarks === 0 &&
                            introCount === 0 && (
                              <span className="text-[11px] text-zinc-500 tabular-nums">
                                {watchedCount > 0
                                  ? `${watchedCount}/${series.episodes.length} watched`
                                  : 'Ready to watch'}
                              </span>
                            )}
                        </div>
                      )}

                      {/* Sleek Progress Track */}
                      <div className="mt-3 h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-ember-600 via-ember-500 to-ember-300 transition-all duration-300"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Add New Tile */}
              {mode !== 'favorites' && (
                <button
                  type="button"
                  onClick={onOpenAddModal}
                  className="tactile min-h-[200px] rounded-2xl border border-dashed border-white/[0.12] hover:border-ember-500/60 bg-surface-900/40 hover:bg-ember-500/[0.06] flex flex-col items-center justify-center gap-2.5 text-zinc-400 hover:text-ember-300"
                >
                  <div className="w-11 h-11 rounded-2xl bg-surface-850 border border-white/10 flex items-center justify-center">
                    <Plus className="w-5 h-5 text-ember-400" />
                  </div>
                  <span className="text-xs font-semibold">Add Anime or Series</span>
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
