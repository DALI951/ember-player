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
} from 'lucide-react';
import { Series } from '../types';
import { getThumbUrl } from '../utils/format';

interface LibraryViewProps {
  seriesList: Series[];
  serverPort: number;
  onOpenAddModal: () => void;
  onSelectSeries: (series: Series) => void;
  onQuickPlay: (series: Series) => void;
  onDeleteSeries: (seriesId: string) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  seriesList,
  serverPort,
  onOpenAddModal,
  onSelectSeries,
  onQuickPlay,
  onDeleteSeries,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'anime' | 'series'>('all');

  const filtered = useMemo(() => {
    return seriesList.filter((s) => {
      if (filter !== 'all' && s.type !== filter) return false;
      if (search.trim() && !s.title.toLowerCase().includes(search.trim().toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [seriesList, search, filter]);

  return (
    <div className="flex-1 overflow-y-auto px-7 py-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-7">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Your Library
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            {seriesList.length === 0
              ? 'Add your anime or series to watch with AI watermark removal and auto intro skip.'
              : `${seriesList.length} ${seriesList.length === 1 ? 'title' : 'titles'} ready to watch`}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {seriesList.length > 0 && (
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search library..."
                className="pl-9 pr-3.5 py-2 w-52 rounded-xl bg-surface-850 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500 transition-colors"
              />
            </div>
          )}

          <button
            onClick={onOpenAddModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-sm font-medium shadow-lg shadow-ember-600/25 transition-all active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            Add Anime / Series
          </button>
        </div>
      </div>

      {/* Filter pills */}
      {seriesList.length > 0 && (
        <div className="flex items-center gap-2 mb-6">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'anime', label: 'Anime' },
              { id: 'series', label: 'Series' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                filter === tab.id
                  ? 'bg-ember-500 text-white shadow-md shadow-ember-600/30'
                  : 'bg-surface-850 text-zinc-400 hover:text-white hover:bg-surface-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Empty State */}
      {seriesList.length === 0 ? (
        <div className="mt-12 max-w-lg mx-auto text-center p-10 rounded-3xl bg-surface-900/80 border border-white/[0.06] shadow-2xl">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-ember-500/20 to-ember-600/10 border border-ember-500/30 flex items-center justify-center mb-5">
            <FolderPlus className="w-8 h-8 text-ember-400" />
          </div>
          <h2 className="text-xl font-semibold text-white">
            Start Your Anime & Series Library
          </h2>
          <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
            Pick video files from your PC to import them instantly. Ember Player
            removes watermarks live with AI or manual selection, and scans episodes
            to skip repeated intros automatically.
          </p>
          <button
            onClick={onOpenAddModal}
            className="mt-6 inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-sm font-semibold shadow-lg shadow-ember-600/30 transition-all"
          >
            <Plus className="w-4 h-4" />
            Add Your First Series
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-zinc-500 text-sm">
          No series match "{search}".
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filtered.map((series) => {
            const thumb = getThumbUrl(serverPort, series.coverPath || series.episodes[0]?.thumbnailPath);
            const watchedCount = series.episodes.filter((e) => e.watched).length;
            const introCount = series.episodes.filter((e) => e.intro).length;
            const activeWatermarks = series.watermarks.filter((w) => w.enabled).length;
            const progressPct =
              series.episodes.length > 0
                ? Math.round((watchedCount / series.episodes.length) * 100)
                : 0;

            return (
              <div
                key={series.id}
                onClick={() => onSelectSeries(series)}
                className="group relative rounded-2xl bg-surface-900 border border-white/[0.07] hover:border-ember-500/50 overflow-hidden cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-ember-900/20"
              >
                {/* Cover Thumbnail */}
                <div className="relative aspect-video bg-surface-850 overflow-hidden">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={series.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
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

                  {/* Gradient overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-surface-900 via-black/20 to-transparent" />

                  {/* Type badge */}
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-sm text-[10px] font-semibold uppercase tracking-wider text-ember-300 border border-ember-500/30">
                    {series.type}
                  </span>

                  {/* Delete button */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Remove "${series.title}" from library? (Your video files on PC will NOT be deleted)`)) {
                        onDeleteSeries(series.id);
                      }
                    }}
                    className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-black/60 text-zinc-400 hover:text-red-400 hover:bg-black/80 opacity-0 group-hover:opacity-100 transition-all"
                    title="Remove from library"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>

                  {/* Quick Play button */}
                  {series.episodes.length > 0 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onQuickPlay(series);
                      }}
                      className="absolute bottom-3 right-3 w-10 h-10 rounded-full bg-ember-500 hover:bg-ember-400 text-white flex items-center justify-center shadow-lg shadow-ember-600/40 opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
                      title="Play"
                    >
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    </button>
                  )}

                  {/* Episode count */}
                  <span className="absolute bottom-2.5 left-2.5 text-[11px] font-medium text-zinc-200 bg-black/60 backdrop-blur-sm px-2 py-0.5 rounded-md">
                    {series.episodes.length}{' '}
                    {series.episodes.length === 1 ? 'Episode' : 'Episodes'}
                  </span>
                </div>

                {/* Card Body */}
                <div className="p-3.5">
                  <h3 className="font-semibold text-sm text-zinc-100 truncate group-hover:text-ember-300 transition-colors">
                    {series.title}
                  </h3>

                  {/* Feature status badges */}
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    {activeWatermarks > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ember-500/15 text-ember-300 text-[10px] font-medium border border-ember-500/20">
                        <Eraser className="w-2.5 h-2.5" />
                        Watermark Clean
                      </span>
                    )}
                    {introCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-medium border border-amber-500/20">
                        <Sparkles className="w-2.5 h-2.5" />
                        Intro Skip ({introCount})
                      </span>
                    )}
                    {activeWatermarks === 0 && introCount === 0 && (
                      <span className="text-[11px] text-zinc-500">
                        Click to manage episodes
                      </span>
                    )}
                  </div>

                  {/* Progress bar */}
                  <div className="mt-3 h-1 w-full rounded-full bg-surface-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-ember-500 to-amber-400 transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}

          {/* Add New Card */}
          <button
            onClick={onOpenAddModal}
            className="min-h-[210px] rounded-2xl border-2 border-dashed border-white/10 hover:border-ember-500/60 bg-surface-900/40 hover:bg-ember-500/5 flex flex-col items-center justify-center gap-2.5 text-zinc-400 hover:text-ember-300 transition-all"
          >
            <div className="w-11 h-11 rounded-full bg-surface-850 border border-white/10 flex items-center justify-center">
              <Plus className="w-5 h-5 text-ember-400" />
            </div>
            <span className="text-sm font-medium">Add New Series</span>
          </button>
        </div>
      )}
    </div>
  );
};
