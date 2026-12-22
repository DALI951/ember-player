import React, { useState } from 'react';
import {
  Play,
  Plus,
  Sparkles,
  Eraser,
  CheckCircle2,
  Clock,
  Trash2,
  Loader2,
} from 'lucide-react';
import { Episode, Series } from '../types';
import { formatTime, getThumbUrl } from '../utils/format';

interface SeriesDetailViewProps {
  series: Series;
  serverPort: number;
  onPlayEpisode: (series: Series, episode: Episode) => void;
  onAddEpisodes: (seriesId: string) => Promise<void>;
  onRemoveEpisode: (seriesId: string, episodeId: string) => Promise<void>;
  onScanIntros: (seriesId: string) => Promise<void>;
  onDetectWatermarks: (series: Series) => Promise<void>;
}

export const SeriesDetailView: React.FC<SeriesDetailViewProps> = ({
  series,
  serverPort,
  onPlayEpisode,
  onAddEpisodes,
  onRemoveEpisode,
  onScanIntros,
  onDetectWatermarks,
}) => {
  const [scanningIntros, setScanningIntros] = useState(false);
  const [detectingWm, setDetectingWm] = useState(false);

  const lastWatchedEp = series.lastWatchedEpisodeId
    ? series.episodes.find((e) => e.id === series.lastWatchedEpisodeId)
    : undefined;
  const nextToWatch =
    (lastWatchedEp && !lastWatchedEp.watched ? lastWatchedEp : undefined) ||
    series.episodes.find((e) => !e.watched) ||
    lastWatchedEp ||
    series.episodes[0];
  const coverUrl = getThumbUrl(
    serverPort,
    series.coverPath || series.episodes[0]?.thumbnailPath
  );
  const introDetectedCount = series.episodes.filter((e) => e.intro).length;
  const activeWatermarks = series.watermarks.filter((w) => w.enabled).length;

  const handleScanIntros = async () => {
    setScanningIntros(true);
    try {
      await onScanIntros(series.id);
    } finally {
      setScanningIntros(false);
    }
  };

  const handleDetectWm = async () => {
    setDetectingWm(true);
    try {
      await onDetectWatermarks(series);
    } finally {
      setDetectingWm(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto">
      {/* Hero Banner */}
      <div className="relative px-7 py-7 border-b border-white/[0.06] overflow-hidden">
        {coverUrl && (
          <div
            className="absolute inset-0 bg-cover bg-center opacity-15 blur-2xl scale-110 pointer-events-none"
            style={{ backgroundImage: `url(${coverUrl})` }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-surface-950 via-surface-950/85 to-surface-950/60 pointer-events-none" />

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
            <div className="flex items-center gap-2 mb-1.5">
              <span className="px-2 py-0.5 rounded-md bg-ember-500/20 text-ember-300 text-[10px] font-semibold uppercase tracking-wider border border-ember-500/30">
                {series.type}
              </span>
              <span className="text-xs text-zinc-400">
                {series.episodes.length}{' '}
                {series.episodes.length === 1 ? 'Episode' : 'Episodes'}
              </span>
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
              {nextToWatch && (
                <button
                  onClick={() => onPlayEpisode(series, nextToWatch)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-sm font-semibold shadow-lg shadow-ember-600/30 transition-all"
                >
                  <Play className="w-4 h-4 fill-white" />
                  {nextToWatch.lastPosition > 3 && !nextToWatch.watched
                    ? `Resume Ep ${nextToWatch.episodeNumber} (${formatTime(nextToWatch.lastPosition)})`
                    : `Play Episode ${nextToWatch.episodeNumber}`}
                </button>
              )}

              <button
                onClick={handleScanIntros}
                disabled={scanningIntros || series.episodes.length < 2}
                title={
                  series.episodes.length < 2
                    ? 'Add at least 2 episodes to scan repeated intros'
                    : 'Scan episodes to detect repeated opening intros'
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/50 text-zinc-200 text-xs font-medium disabled:opacity-40 transition-all"
              >
                {scanningIntros ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-ember-400" />
                )}
                {scanningIntros ? 'Scanning Intros...' : 'Scan Intros Across Episodes'}
              </button>

              <button
                onClick={handleDetectWm}
                disabled={detectingWm || series.episodes.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/50 text-zinc-200 text-xs font-medium disabled:opacity-40 transition-all"
              >
                {detectingWm ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                ) : (
                  <Eraser className="w-3.5 h-3.5 text-ember-400" />
                )}
                {detectingWm ? 'Detecting Watermark...' : 'AI Detect Watermark'}
              </button>

              <button
                onClick={() => onAddEpisodes(series.id)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Episodes
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Episodes List */}
      <div className="px-7 py-6">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400 mb-4">
          Episodes
        </h2>

        <div className="space-y-2.5">
          {series.episodes.map((ep) => {
            const thumb = getThumbUrl(serverPort, ep.thumbnailPath);
            const pct =
              ep.duration > 0
                ? Math.min(100, Math.round((ep.lastPosition / ep.duration) * 100))
                : 0;

            return (
              <div
                key={ep.id}
                onClick={() => onPlayEpisode(series, ep)}
                className="group flex items-center gap-4 p-3 rounded-2xl bg-surface-900/90 hover:bg-surface-850 border border-white/[0.06] hover:border-ember-500/40 cursor-pointer transition-all"
              >
                <div className="relative w-36 aspect-video rounded-xl overflow-hidden bg-surface-800 shrink-0">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={ep.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">
                      Ep {ep.episodeNumber}
                    </div>
                  )}
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <div className="w-9 h-9 rounded-full bg-ember-500 text-white flex items-center justify-center shadow-lg">
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    </div>
                  </div>
                  {pct > 0 && (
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
                    <span className="text-xs font-bold text-ember-400">
                      EP {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    <h3 className="text-sm font-medium text-zinc-100 truncate group-hover:text-white">
                      {ep.title}
                    </h3>
                    {ep.watched && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                  </div>

                  <div className="flex items-center gap-3 mt-1.5 text-xs text-zinc-400 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-zinc-500" />
                      {ep.duration > 0 ? formatTime(ep.duration) : '--:--'}
                    </span>
                    {ep.width > 0 && (
                      <span className="text-zinc-500">
                        {ep.width}×{ep.height}
                      </span>
                    )}
                    {ep.intro && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ember-500/15 text-ember-300 text-[11px] border border-ember-500/25">
                        <Sparkles className="w-2.5 h-2.5" />
                        Intro {formatTime(ep.intro.start)} – {formatTime(ep.intro.end)}
                      </span>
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
