import React, { useMemo, useState } from 'react';
import {
  Clock,
  CheckCircle2,
  Wand2,
  Flame,
  HardDrive,
  Sparkles,
  Play,
  Calendar,
  Award,
} from 'lucide-react';
import { Series, WatchHistoryDay } from '../types';
import {
  formatBytes,
  formatDurationHuman,
  formatResolutionBadge,
  getThumbUrl,
} from '../utils/format';

interface StatsViewProps {
  seriesList: Series[];
  watchHistory: WatchHistoryDay[];
  serverPort: number;
  onSelectSeries: (series: Series) => void;
}

function getLast14Days(): string[] {
  const days: string[] = [];
  const now = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    days.push(`${y}-${m}-${day}`);
  }
  return days;
}

function getLast365Days(): string[] {
  const days: string[] = [];
  const now = new Date();
  for (let i = 363; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    days.push(`${y}-${m}-${day}`);
  }
  return days;
}

export const StatsView: React.FC<StatsViewProps> = ({
  seriesList,
  watchHistory,
  serverPort,
  onSelectSeries,
}) => {
  const [hoveredDay, setHoveredDay] = useState<{
    date: string;
    seconds: number;
    episodes: number;
  } | null>(null);

  const metrics = useMemo(() => {
    let totalEpisodes = 0;
    let watchedEpisodes = 0;
    let cleanedEpisodes = 0;
    let introEpisodes = 0;
    let totalBytes = 0;
    let trackedSeconds = 0;
    let estimatedWatchedSeconds = 0;
    let completedSeries = 0;

    const resolutionBuckets: Record<string, number> = {
      '4K UHD': 0,
      '1440p': 0,
      '1080p': 0,
      '720p': 0,
      Other: 0,
    };

    for (const s of seriesList) {
      totalEpisodes += s.episodes.length;
      trackedSeconds += s.totalWatchSeconds || 0;
      let sWatched = 0;
      for (const ep of s.episodes) {
        if (ep.watched) {
          watchedEpisodes++;
          sWatched++;
          estimatedWatchedSeconds += ep.duration || 0;
        } else if (ep.lastPosition > 5) {
          estimatedWatchedSeconds += ep.lastPosition;
        }
        if (ep.watermarkCleaned) cleanedEpisodes++;
        if (ep.intro) introEpisodes++;
        if (ep.fileSize) totalBytes += ep.fileSize;
        const badge = formatResolutionBadge(ep.width, ep.height);
        if (badge && badge in resolutionBuckets) {
          resolutionBuckets[badge]++;
        } else {
          resolutionBuckets.Other++;
        }
      }
      if (s.episodes.length > 0 && sWatched === s.episodes.length) {
        completedSeries++;
      }
    }

    // Watch streak
    const activeDates = new Set(
      watchHistory.filter((d) => d.seconds >= 60).map((d) => d.date)
    );
    let streak = 0;
    const cursor = new Date();
    for (let i = 0; i < 90; i++) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, '0');
      const day = String(cursor.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${day}`;
      if (activeDates.has(key)) {
        streak++;
        cursor.setDate(cursor.getDate() - 1);
      } else if (i === 0) {
        // Allow today not started yet if yesterday was active
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }

    const totalWatchSeconds = Math.max(trackedSeconds, Math.round(estimatedWatchedSeconds));
    const completionPct =
      totalEpisodes > 0 ? Math.round((watchedEpisodes / totalEpisodes) * 100) : 0;

    return {
      totalEpisodes,
      watchedEpisodes,
      cleanedEpisodes,
      introEpisodes,
      totalBytes,
      totalWatchSeconds,
      completedSeries,
      completionPct,
      streak,
      resolutionBuckets,
    };
  }, [seriesList, watchHistory]);

  const dailyBars = useMemo(() => {
    const byDate = new Map(watchHistory.map((d) => [d.date, d]));
    const days = getLast14Days();
    const list = days.map((date) => {
      const entry = byDate.get(date);
      const dObj = new Date(`${date}T12:00:00`);
      return {
        date,
        shortLabel: dObj.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2),
        dayNum: dObj.getDate(),
        seconds: entry?.seconds || 0,
        episodes: entry?.episodesCompleted || 0,
      };
    });
    const maxSec = Math.max(600, ...list.map((d) => d.seconds));
    return { list, maxSec };
  }, [watchHistory]);

  // 365-Day Cinema Watch Heatmap (52 weeks × 7 days)
  const heatmapWeeks = useMemo(() => {
    const byDate = new Map(watchHistory.map((d) => [d.date, d]));
    const allDays = getLast365Days();
    const cells = allDays.map((date) => {
      const entry = byDate.get(date);
      const seconds = entry?.seconds || 0;
      const episodes = entry?.episodesCompleted || 0;
      const level =
        seconds >= 5400 ? 4 : seconds >= 2400 ? 3 : seconds >= 900 ? 2 : seconds >= 60 ? 1 : 0;
      return { date, seconds, episodes, level };
    });
    const weeks: Array<typeof cells> = [];
    for (let i = 0; i < cells.length; i += 7) {
      weeks.push(cells.slice(i, i + 7));
    }
    const activeDays = cells.filter((c) => c.seconds >= 60).length;
    const totalYearSec = cells.reduce((a, c) => a + c.seconds, 0);
    return { weeks, activeDays, totalYearSec };
  }, [watchHistory]);

  const topGenresAndStudios = useMemo(() => {
    const genreCounts = new Map<string, number>();
    const studioCounts = new Map<string, number>();
    for (const s of seriesList) {
      for (const g of s.tags || []) {
        genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
      }
      if (s.studio) {
        studioCounts.set(s.studio, (studioCounts.get(s.studio) || 0) + 1);
      }
    }
    return {
      genres: Array.from(genreCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6),
      studios: Array.from(studioCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4),
    };
  }, [seriesList]);

  const topSeries = useMemo(() => {
    return [...seriesList]
      .map((s) => {
        const watchedSec = s.episodes.reduce(
          (acc, ep) => acc + (ep.watched ? ep.duration : ep.lastPosition),
          0
        );
        const totalSec = Math.max(s.totalWatchSeconds || 0, watchedSec);
        const watchedCount = s.episodes.filter((e) => e.watched).length;
        const pct =
          s.episodes.length > 0 ? Math.round((watchedCount / s.episodes.length) * 100) : 0;
        return { series: s, totalSec, watchedCount, pct };
      })
      .sort((a, b) => b.totalSec - a.totalSec)
      .slice(0, 5);
  }, [seriesList]);

  return (
    <div className="flex-1 overflow-y-auto px-8 py-7 space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ember-400 mb-1">
            Cinema Telemetry
          </div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            Watch Statistics
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Your local library insights, watch velocity, and smart intro skip summary.
          </p>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-3">
            <span>Total Watch Time</span>
            <Clock className="w-4 h-4 text-ember-400" />
          </div>
          <div className="font-display text-3xl font-bold tabular-nums text-white">
            {formatDurationHuman(metrics.totalWatchSeconds)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            Across {seriesList.length} library titles
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-3">
            <span>Episodes Completed</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="font-display text-3xl font-bold tabular-nums text-white">
            {metrics.watchedEpisodes}
            <span className="text-base font-normal text-zinc-500">
              /{metrics.totalEpisodes}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5 tabular-nums">
            {metrics.completionPct}% library completion • {metrics.completedSeries} finished
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-3">
            <span>Watch Streak</span>
            <Flame className="w-4 h-4 text-ember-400" />
          </div>
          <div className="font-display text-3xl font-bold tabular-nums text-white">
            {metrics.streak}{' '}
            <span className="text-base font-normal text-zinc-400">
              {metrics.streak === 1 ? 'day' : 'days'}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            Active consecutive watching days
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-3">
            <span>Cinema AI Enhancements</span>
            <Wand2 className="w-4 h-4 text-amber-400" />
          </div>
          <div className="font-display text-3xl font-bold tabular-nums text-white">
            {metrics.cleanedEpisodes + metrics.introEpisodes}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5 tabular-nums">
            {metrics.cleanedEpisodes} cleaned • {metrics.introEpisodes} intros mapped
          </div>
        </div>
      </div>

      {/* 365-Day Cinema Watch Heatmap (#16) */}
      <div className="p-6 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-ember-400" />
              <h2 className="font-display text-base font-semibold text-white">
                365-Day Cinema Watch Heatmap
              </h2>
            </div>
            <p className="text-xs text-zinc-500 mt-0.5">
              {heatmapWeeks.activeDays} active days •{' '}
              {formatDurationHuman(heatmapWeeks.totalYearSec)} watched in the past year
            </p>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            {hoveredDay ? (
              <span className="px-2.5 py-1 rounded-lg bg-ember-500/15 border border-ember-500/35 text-ember-200">
                {hoveredDay.date}: {formatDurationHuman(hoveredDay.seconds)}
                {hoveredDay.episodes > 0 ? ` • ${hoveredDay.episodes} ep` : ''}
              </span>
            ) : (
              <div className="flex items-center gap-1.5 text-zinc-500">
                <span>Less</span>
                <span className="w-2.5 h-2.5 rounded-[3px] bg-white/[0.06]" />
                <span className="w-2.5 h-2.5 rounded-[3px] bg-ember-500/30" />
                <span className="w-2.5 h-2.5 rounded-[3px] bg-ember-500/55" />
                <span className="w-2.5 h-2.5 rounded-[3px] bg-ember-500/80" />
                <span className="w-2.5 h-2.5 rounded-[3px] bg-ember-400 shadow-[0_0_8px_rgb(var(--accent-400)/0.6)]" />
                <span>More</span>
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="flex gap-1 min-w-[680px]">
            {heatmapWeeks.weeks.map((week, wIdx) => (
              <div key={wIdx} className="flex flex-col gap-1 flex-1">
                {week.map((cell) => {
                  const bg =
                    cell.level === 4
                      ? 'bg-ember-400 shadow-[0_0_8px_rgb(var(--accent-400)/0.55)]'
                      : cell.level === 3
                      ? 'bg-ember-500/80'
                      : cell.level === 2
                      ? 'bg-ember-500/50'
                      : cell.level === 1
                      ? 'bg-ember-500/25'
                      : 'bg-white/[0.05]';
                  return (
                    <div
                      key={cell.date}
                      onMouseEnter={() => setHoveredDay(cell)}
                      onMouseLeave={() => setHoveredDay(null)}
                      title={`${cell.date}: ${formatDurationHuman(cell.seconds)}`}
                      className={`w-full aspect-square rounded-[3px] ${bg} transition-transform hover:scale-125`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {(topGenresAndStudios.genres.length > 0 || topGenresAndStudios.studios.length > 0) && (
          <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Award className="w-3.5 h-3.5 text-amber-400 mr-1" />
              <span className="text-zinc-400 text-[11px]">Top Genres:</span>
              {topGenresAndStudios.genres.map(([g, cnt]) => (
                <span
                  key={g}
                  className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[10.5px] text-zinc-200"
                >
                  {g} <span className="text-zinc-500 font-mono">{cnt}</span>
                </span>
              ))}
            </div>
            {topGenresAndStudios.studios.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-zinc-400 text-[11px]">Studios:</span>
                {topGenresAndStudios.studios.map(([st, cnt]) => (
                  <span
                    key={st}
                    className="px-2 py-0.5 rounded-md bg-ember-500/10 border border-ember-500/25 text-[10.5px] text-ember-200"
                  >
                    {st} <span className="text-ember-400/70 font-mono">{cnt}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Grid: 14-day Watch Chart + Resolution & Storage */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* 14-Day Activity Chart */}
        <div className="lg:col-span-2 p-6 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                14-Day Watch Activity
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Daily playback minutes tracked automatically inside Ember Player
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-ember-300 bg-ember-500/10 border border-ember-500/25 px-2.5 py-1 rounded-lg">
              {formatDurationHuman(
                dailyBars.list.reduce((acc, d) => acc + d.seconds, 0)
              )}{' '}
              / 14d
            </span>
          </div>

          <div className="h-48 flex items-end gap-2 pt-4">
            {dailyBars.list.map((d) => {
              const pct = Math.max(4, Math.round((d.seconds / dailyBars.maxSec) * 100));
              const hasTime = d.seconds > 0;
              return (
                <div
                  key={d.date}
                  className="flex-1 h-full flex flex-col items-center justify-end gap-2 group"
                  title={`${d.date}: ${formatDurationHuman(d.seconds)} (${d.episodes} ep completed)`}
                >
                  <div className="w-full flex-1 flex items-end justify-center relative">
                    <div
                      style={{ height: `${hasTime ? pct : 5}%` }}
                      className={`w-full max-w-[30px] rounded-t-lg transition-all duration-300 ease-expo ${
                        hasTime
                          ? 'bg-gradient-to-t from-ember-600/80 via-ember-500 to-ember-300 shadow-[0_0_16px_rgb(var(--accent-500)/0.35)] group-hover:brightness-115'
                          : 'bg-white/[0.05] group-hover:bg-white/[0.1]'
                      }`}
                    />
                  </div>
                  <div className="text-center leading-tight">
                    <div className="text-[10px] text-zinc-500">{d.shortLabel}</div>
                    <div className="text-[10px] font-mono tabular-nums text-zinc-400">
                      {d.dayNum}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Library Resolution & Storage Breakdown */}
        <div className="p-6 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-base font-semibold text-white">
                Library Quality
              </h2>
              <HardDrive className="w-4 h-4 text-zinc-400" />
            </div>

            <div className="space-y-3 mt-4">
              {Object.entries(metrics.resolutionBuckets)
                .filter(([, count]) => count > 0)
                .map(([label, count]) => {
                  const pct =
                    metrics.totalEpisodes > 0
                      ? Math.round((count / metrics.totalEpisodes) * 100)
                      : 0;
                  return (
                    <div key={label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-200">{label}</span>
                        <span className="font-mono tabular-nums text-zinc-400">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-surface-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-ember-600 to-ember-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              {metrics.totalEpisodes === 0 && (
                <div className="text-xs text-zinc-500 py-6 text-center">
                  Import videos to analyze resolution & library footprint.
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-white/[0.06] flex items-center justify-between text-xs">
            <span className="text-zinc-400">Indexed Media Footprint</span>
            <span className="font-mono tabular-nums text-zinc-200 font-semibold">
              {metrics.totalBytes > 0 ? formatBytes(metrics.totalBytes) : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Top Watched Series */}
      {topSeries.length > 0 && (
        <div className="p-6 rounded-2xl bg-surface-900 border border-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex items-center gap-2 mb-4">
            <Sparkles className="w-4 h-4 text-ember-400" />
            <h2 className="font-display text-base font-semibold text-white">
              Most Watched Titles
            </h2>
          </div>

          <div className="space-y-2.5">
            {topSeries.map(({ series, totalSec, watchedCount, pct }, idx) => {
              const thumb = getThumbUrl(
                serverPort,
                series.customCoverPath || series.coverPath || series.episodes[0]?.thumbnailPath
              );
              return (
                <button
                  key={series.id}
                  type="button"
                  onClick={() => onSelectSeries(series)}
                  className="w-full flex items-center gap-4 p-2.5 rounded-xl bg-surface-850/60 hover:bg-surface-850 border border-white/[0.05] hover:border-ember-500/35 text-left transition-all group"
                >
                  <span className="font-display font-bold text-lg tabular-nums text-zinc-600 group-hover:text-ember-400 w-6 text-center">
                    {idx + 1}
                  </span>
                  <div className="w-20 aspect-video rounded-lg overflow-hidden bg-surface-800 shrink-0">
                    {thumb ? (
                      <img src={thumb} alt={series.title} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Play className="w-4 h-4 text-zinc-600" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-white truncate group-hover:text-ember-300">
                      {series.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                      {watchedCount}/{series.episodes.length} episodes watched •{' '}
                      {formatDurationHuman(totalSec)}
                    </div>
                  </div>
                  <div className="w-24 hidden sm:block">
                    <div className="text-right text-[11px] font-mono tabular-nums text-zinc-400 mb-1">
                      {pct}%
                    </div>
                    <div className="h-1.5 rounded-full bg-surface-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-ember-600 to-ember-400"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
