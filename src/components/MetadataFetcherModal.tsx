import React, { useEffect, useState } from 'react';
import {
  X,
  Search,
  Sparkles,
  Loader2,
  Star,
  Calendar,
  Film,
  Tv,
  Check,
  Building2,
} from 'lucide-react';
import { MetadataSearchResult, Series } from '../types';

interface MetadataFetcherModalProps {
  series: Series;
  onClose: () => void;
  onApplied: (updated: Series) => void;
}

export const MetadataFetcherModal: React.FC<MetadataFetcherModalProps> = ({
  series,
  onClose,
  onApplied,
}) => {
  const [query, setQuery] = useState(series.title);
  const [searchType, setSearchType] = useState<'anime' | 'series'>(series.type);
  const [results, setResults] = useState<MetadataSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [overwriteTitle, setOverwriteTitle] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (q: string, t: 'anime' | 'series') => {
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const list = await window.emberAPI.searchSeriesMetadata(q.trim(), t);
      setResults(list);
      if (list.length === 0) {
        setError('No matches found. Try shortening or simplifying the title.');
      }
    } catch (err: any) {
      setError(err?.message || 'Could not reach metadata service.');
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch(series.title, series.type);
  }, [series.id]);

  const handleApply = async (item: MetadataSearchResult) => {
    if (applyingId) return;
    setApplyingId(item.id);
    try {
      const updated = await window.emberAPI.applySeriesMetadata({
        seriesId: series.id,
        item,
        overwriteTitle,
      });
      if (updated) {
        onApplied(updated);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to save artwork & metadata.');
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in rounded-3xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[86vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-ember-400" />
              Fetch Cover Art &amp; Metadata
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Pulls high-res posters, banners, synopsis &amp; genres (cached locally for offline use)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(query, searchType);
          }}
          className="px-6 py-3.5 border-b border-white/[0.06] space-y-2.5 bg-surface-950/35"
        >
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search anime or TV show title..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-900 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
              />
            </div>
            <div className="flex items-center p-0.5 rounded-xl bg-surface-900 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setSearchType('anime');
                  runSearch(query, 'anime');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] text-[11px] font-medium ${
                  searchType === 'anime' ? 'bg-ember-500 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Tv className="w-3 h-3" />
                AniList
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchType('series');
                  runSearch(query, 'series');
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] text-[11px] font-medium ${
                  searchType === 'series' ? 'bg-ember-500 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Film className="w-3 h-3" />
                TVMaze
              </button>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="cinema-btn-primary px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Search'}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer">
            <input
              type="checkbox"
              checked={overwriteTitle}
              onChange={(e) => setOverwriteTitle(e.target.checked)}
              className="accent-ember-500"
            />
            Also update series title to match the selected entry
          </label>
        </form>

        {/* Results */}
        <div className="p-6 overflow-y-auto flex-1 space-y-3">
          {loading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2.5 text-xs text-zinc-400">
              <Loader2 className="w-6 h-6 animate-spin text-ember-400" />
              Searching {searchType === 'anime' ? 'AniList' : 'TVMaze'}…
            </div>
          ) : error && results.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-400">{error}</div>
          ) : (
            results.map((item) => {
              const isApplying = applyingId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex gap-4 p-3.5 rounded-2xl bg-surface-900/80 hover:bg-surface-850 border border-white/[0.07] hover:border-ember-500/40 transition-colors"
                >
                  <div className="w-20 h-28 rounded-xl overflow-hidden bg-surface-800 shrink-0 border border-white/10">
                    {item.coverUrl ? (
                      <img
                        src={item.coverUrl}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500">
                        No Art
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-white truncate">{item.title}</h3>
                        {item.subtitle && (
                          <div className="text-[11px] text-zinc-400 truncate">{item.subtitle}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(applyingId)}
                        onClick={() => handleApply(item)}
                        className="cinema-btn-primary shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {isApplying ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        {isApplying ? 'Saving…' : 'Apply'}
                      </button>
                    </div>

                    <div className="flex items-center gap-2.5 mt-1.5 text-[11px] text-zinc-400 flex-wrap">
                      {item.year && (
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Calendar className="w-3 h-3 text-zinc-500" />
                          {item.year}
                        </span>
                      )}
                      {item.studio && (
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-zinc-500" />
                          {item.studio}
                        </span>
                      )}
                      {item.score && (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-mono tabular-nums">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {item.score}%
                        </span>
                      )}
                      {item.episodesCount && (
                        <span className="tabular-nums">{item.episodesCount} eps</span>
                      )}
                    </div>

                    {item.genres.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap mt-2">
                        {item.genres.map((g) => (
                          <span
                            key={g}
                            className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300"
                          >
                            {g}
                          </span>
                        ))}
                      </div>
                    )}

                    {item.synopsis && (
                      <p className="text-[11px] text-zinc-400 mt-2 line-clamp-2 leading-relaxed">
                        {item.synopsis}
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
