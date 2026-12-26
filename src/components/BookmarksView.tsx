import React, { useMemo, useState } from 'react';
import { Bookmark, Play, Trash2, Search, Clock, Film } from 'lucide-react';
import { Episode, SceneBookmark, Series } from '../types';
import { formatRelativeDate, formatTime, getThumbUrl } from '../utils/format';

interface BookmarksViewProps {
  seriesList: Series[];
  serverPort: number;
  onJumpToBookmark: (series: Series, episode: Episode, time: number) => void;
  onDeleteBookmark: (seriesId: string, episodeId: string, bookmarkId: string) => void;
}

interface FlatBookmark {
  series: Series;
  episode: Episode;
  bookmark: SceneBookmark;
}

export const BookmarksView: React.FC<BookmarksViewProps> = ({
  seriesList,
  serverPort,
  onJumpToBookmark,
  onDeleteBookmark,
}) => {
  const [search, setSearch] = useState('');

  const allBookmarks = useMemo<FlatBookmark[]>(() => {
    const out: FlatBookmark[] = [];
    for (const series of seriesList) {
      for (const episode of series.episodes) {
        for (const bookmark of episode.bookmarks || []) {
          out.push({ series, episode, bookmark });
        }
      }
    }
    return out.sort((a, b) => b.bookmark.createdAt - a.bookmark.createdAt);
  }, [seriesList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allBookmarks;
    return allBookmarks.filter((item) =>
      `${item.bookmark.label} ${item.series.title} ${item.episode.title}`
        .toLowerCase()
        .includes(q)
    );
  }, [allBookmarks, search]);

  return (
    <div className="flex-1 overflow-y-auto px-8 py-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ember-400 mb-1">
            Scene Collection
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            Bookmarked Moments
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Press <kbd className="font-mono px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">B</kbd> while watching any episode to pin iconic scenes and jump straight back to them.
          </p>
        </div>

        {allBookmarks.length > 0 && (
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter moments..."
              className="pl-9 pr-3.5 py-2 w-60 rounded-xl bg-surface-900 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500 transition-colors"
            />
          </div>
        )}
      </div>

      {allBookmarks.length === 0 ? (
        <div className="mt-14 max-w-md mx-auto text-center p-10 rounded-3xl cinema-glass">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-ember-500/15 border border-ember-500/30 flex items-center justify-center mb-4">
            <Bookmark className="w-7 h-7 text-ember-400" />
          </div>
          <h2 className="font-display text-lg font-bold text-white">No Saved Moments Yet</h2>
          <p className="text-xs text-zinc-400 mt-2 leading-relaxed">
            Pin sakuga fight scenes, unforgettable quotes, or timestamp notes while playing any episode by clicking the Bookmark button or pressing <span className="font-mono text-zinc-200">B</span>.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center text-xs text-zinc-500">
          No moments match "{search}".
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filtered.map(({ series, episode, bookmark }) => {
            const thumb =
              bookmark.thumbDataUrl ||
              getThumbUrl(serverPort, episode.thumbnailPath || series.coverPath);

            return (
              <div
                key={bookmark.id}
                onClick={() => onJumpToBookmark(series, episode, bookmark.time)}
                className="cinema-card group rounded-2xl overflow-hidden cursor-pointer"
              >
                <div className="relative aspect-video bg-surface-850 overflow-hidden">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={bookmark.label}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-expo"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Film className="w-8 h-8 text-zinc-700" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-surface-950 via-black/20 to-transparent" />

                  <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-ember-500/35 text-[11px] font-mono tabular-nums text-ember-300 font-semibold">
                    <Clock className="w-3 h-3" />
                    {formatTime(bookmark.time)}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteBookmark(series.id, episode.id, bookmark.id);
                    }}
                    className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-black/70 text-zinc-400 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all"
                    title="Delete bookmark"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>

                  <div className="absolute bottom-2.5 right-2.5 w-9 h-9 rounded-full bg-ember-500 text-white flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all">
                    <Play className="w-4 h-4 fill-white ml-0.5" />
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-sm font-semibold text-white truncate group-hover:text-ember-300 transition-colors">
                    {bookmark.label}
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-zinc-400">
                    <span className="truncate">
                      {series.title} • Ep {episode.episodeNumber}
                    </span>
                    <span className="text-zinc-500 shrink-0">
                      {formatRelativeDate(bookmark.createdAt)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
