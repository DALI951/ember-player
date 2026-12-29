import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Sparkles,
  CheckCircle2,
  Circle,
  Loader2,
  AlertTriangle,
  Lock,
  Radio,
  Square as StopIcon,
  DownloadCloud,
  Flame,
  ShieldCheck,
  Rocket,
  MinusCircle,
  Play,
  BookOpen,
} from 'lucide-react';
import { IntroEpisodeScanStatus, TaskProgress } from '../types';
import { formatBytes, formatTime } from '../utils/format';

interface TaskDetailsModalProps {
  task: TaskProgress;
  onClose: () => void;
  onCancelTask: () => void;
  onPlayEpisode?: (seriesId: string, episodeId: string, startAt?: number) => void;
}

type EpFilter = 'all' | 'matched' | 'no-intro' | 'pending' | 'error';

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `~${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `~${m}m ${s}s`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps < 1024) return '—';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function methodBadgeLabel(method?: IntroEpisodeScanStatus['method']): string {
  switch (method) {
    case 'blueprint':
      return 'Blueprint';
    case 'discovery':
      return 'Seed Match';
    case 'chapter':
      return 'Chapter';
    case 'manual':
      return 'Manual';
    default:
      return '';
  }
}

export const TaskDetailsModal: React.FC<TaskDetailsModalProps> = ({
  task,
  onClose,
  onCancelTask,
  onPlayEpisode,
}) => {
  const [epFilter, setEpFilter] = useState<EpFilter>('all');
  const [nowTick, setNowTick] = useState(() => Date.now());

  const isRunning = task.status === 'running';

  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  const intro = task.introDetails;
  const upd = task.updateDetails;

  const filteredEpisodes = useMemo(() => {
    if (!intro) return [];
    return intro.episodes.filter((ep) => {
      if (epFilter === 'all') return true;
      if (epFilter === 'matched') return ep.status === 'matched' || ep.status === 'manual';
      if (epFilter === 'no-intro') return ep.status === 'no-intro';
      if (epFilter === 'error') return ep.status === 'error';
      if (epFilter === 'pending') {
        return ep.status === 'queued' || ep.status === 'fingerprinting' || ep.status === 'matching';
      }
      return true;
    });
  }, [intro, epFilter]);

  const pendingCount = useMemo(() => {
    if (!intro) return 0;
    return intro.episodes.filter(
      (e) => e.status === 'queued' || e.status === 'fingerprinting' || e.status === 'matching'
    ).length;
  }, [intro]);

  // =========================================================================
  // 1) UPDATE DOWNLOAD DETAILS VIEW (Hot-Delta Instant Patch OR Full Installer)
  // =========================================================================
  if (task.type === 'update-download') {
    const isHotDelta = upd?.updateMode === 'hot-delta';
    const stage = upd?.stage || (task.status === 'done' ? 'launching' : 'downloading');
    const stepIdx =
      stage === 'connecting'
        ? 0
        : stage === 'downloading'
        ? 1
        : stage === 'verifying' || stage === 'applying'
        ? 2
        : stage === 'launching'
        ? 3
        : 1;

    return (
      <div
        onClick={onClose}
        className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-modal-in rounded-3xl w-full max-w-lg overflow-hidden flex flex-col max-h-[86vh]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-ember-400 via-ember-500 to-ember-700 flex items-center justify-center shadow-[0_0_24px_rgb(var(--accent-500)/0.45)] shrink-0">
                <Flame className="w-5 h-5 text-white fill-white/25" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold text-white flex items-center gap-2 flex-wrap">
                  {isHotDelta ? 'Instant Feature Patch' : 'Ember Player Update'}
                  {upd && (
                    <span className="px-2 py-0.5 rounded-full bg-ember-500/20 border border-ember-500/35 text-[11px] font-mono text-ember-200">
                      v{upd.currentVersion} → v{upd.latestVersion}
                    </span>
                  )}
                </h2>
                <p className="text-xs text-zinc-400 truncate mt-0.5">
                  {isHotDelta
                    ? 'Updating changed files only • Zero reinstall • Zero UAC'
                    : upd?.assetName || 'EmberPlayer-setup.exe'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
              title="Minimize to title bar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="p-6 space-y-5 overflow-y-auto">
            {/* Stepper */}
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: isHotDelta ? 'Fetch Patch' : 'Download', icon: DownloadCloud, doneAt: 2, activeAt: 1 },
                { label: isHotDelta ? 'Patch Files' : 'Verify', icon: ShieldCheck, doneAt: 3, activeAt: 2 },
                { label: isHotDelta ? 'Relaunch' : 'Install', icon: Rocket, doneAt: 4, activeAt: 3 },
              ].map((st) => {
                const Icon = st.icon;
                const done = stepIdx >= st.doneAt;
                const active = stepIdx === st.activeAt || (st.activeAt === 1 && stepIdx === 0);
                return (
                  <div
                    key={st.label}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium ${
                      done
                        ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200'
                        : active && isRunning
                        ? 'bg-ember-500/15 border-ember-500/40 text-ember-100'
                        : 'bg-surface-900/70 border-white/[0.06] text-zinc-500'
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : active && isRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400 shrink-0" />
                    ) : (
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{st.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Progress bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-200 font-medium truncate pr-3">{task.message}</span>
                <span className="font-mono tabular-nums font-bold text-ember-300 shrink-0">
                  {task.progress}%
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-surface-900 border border-white/[0.06] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    task.status === 'error'
                      ? 'bg-red-500'
                      : task.status === 'done' && stage !== 'cancelled'
                      ? 'bg-emerald-500'
                      : 'bg-gradient-to-r from-ember-600 via-ember-500 to-amber-400'
                  }`}
                  style={{ width: `${Math.max(2, task.progress)}%` }}
                />
              </div>
            </div>

            {/* Live Download Telemetry */}
            {upd && (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-2xl bg-surface-900/80 border border-white/[0.06]">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Downloaded
                  </div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-zinc-100 mt-1">
                    {upd.bytesDone > 0 ? formatBytes(upd.bytesDone) : '0 MB'}
                    {upd.totalBytes > 0 ? ` / ${formatBytes(upd.totalBytes)}` : ''}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-surface-900/80 border border-white/[0.06]">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Speed</div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-ember-300 mt-1">
                    {formatSpeed(upd.speedBytesPerSec)}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-surface-900/80 border border-white/[0.06]">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Remaining
                  </div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-zinc-100 mt-1">
                    {stage === 'launching' ? 'Launching…' : formatEta(upd.etaSeconds)}
                  </div>
                </div>
              </div>
            )}

            {/* Release Notes */}
            {upd?.releaseNotes && upd.releaseNotes.trim() && (
              <div className="p-3.5 rounded-2xl bg-surface-900/70 border border-white/[0.06] space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Release Notes
                </div>
                <div className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap max-h-36 overflow-y-auto pr-1">
                  {upd.releaseNotes.trim()}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 px-6 py-4 border-t border-white/[0.07] bg-surface-950/50">
            <span className="text-[11px] text-zinc-500">
              {isRunning
                ? 'Your library & watch progress are automatically preserved.'
                : stage === 'cancelled'
                ? 'Download cancelled safely.'
                : 'Ready'}
            </span>
            <div className="flex items-center gap-2">
              {isRunning ? (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="tactile px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                  >
                    Run in Background
                  </button>
                  <button
                    type="button"
                    onClick={onCancelTask}
                    className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/45 text-red-200 text-xs font-semibold"
                  >
                    <StopIcon className="w-3 h-3 fill-current" />
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="cinema-btn-primary px-4 py-2 rounded-xl text-white text-xs font-semibold"
                >
                  Close
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2) INTRO / OUTRO SCAN LIVE DETAILS VIEW (Blueprints + Episode-by-Episode Table)
  // =========================================================================
  if ((task.type === 'intro-scan' || task.type === 'outro-scan') && intro) {
    const isOutroScan = task.type === 'outro-scan' || intro.scanKind === 'outro';
    const scanTitle = isOutroScan ? 'Outro / ED Scan' : 'Intro Scan';
    const bpHeading = isOutroScan ? 'Outro / ED Blueprint Status' : 'Intro Blueprint Status';
    const defaultTag = isOutroScan ? 'ED' : 'OP';
    const elapsedMs = Math.max(0, nowTick - intro.startedAt);
    const hasLockedBlueprint = intro.blueprints.some((b) => b.locked);
    const phaseLabel =
      intro.phase === 'fingerprinting'
        ? 'Reading Seed Audio'
        : intro.phase === 'discovering'
        ? 'Searching for Blueprint'
        : intro.phase === 'blueprint-matching'
        ? hasLockedBlueprint
          ? 'Fast Blueprint Matching'
          : 'Matching Blueprints'
        : intro.phase === 'chapters'
        ? 'Checking Chapter Markers'
        : intro.phase === 'cancelled'
        ? 'Stopped (Saved Partial)'
        : 'Scan Complete';

    return (
      <div
        onClick={onClose}
        className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-modal-in rounded-3xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[88vh]"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-white/[0.07]">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Sparkles className="w-4 h-4 text-ember-400 shrink-0" />
                <h2 className="font-display text-base font-bold text-white truncate">
                  {scanTitle} — {intro.seriesTitle}
                </h2>
                {intro.scopeSeason ? (
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10.5px] font-medium text-amber-200">
                    {intro.scopeSeason}
                  </span>
                ) : intro.totalSeasons > 1 ? (
                  <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-[10.5px] text-zinc-300 tabular-nums">
                    {intro.activeSeason
                      ? `${intro.activeSeason} (${intro.seasonIndex}/${intro.totalSeasons})`
                      : `${intro.totalSeasons} Seasons`}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2.5 mt-1 text-xs text-zinc-400 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 font-medium ${
                    isRunning
                      ? 'text-ember-300'
                      : intro.phase === 'cancelled'
                      ? 'text-amber-300'
                      : task.status === 'error'
                      ? 'text-red-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {isRunning ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : intro.phase === 'cancelled' ? (
                    <AlertTriangle className="w-3 h-3" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3" />
                  )}
                  {phaseLabel}
                </span>
                <span className="text-zinc-600">•</span>
                <span className="font-mono tabular-nums text-zinc-400">
                  {formatElapsed(elapsedMs)}
                </span>
                <span className="text-zinc-600">•</span>
                <span className="tabular-nums text-zinc-300">
                  {intro.scannedCount}/{intro.totalCount} checked
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 shrink-0"
              title="Close details"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Progress bar + live status */}
          <div className="px-6 pt-4 pb-3 border-b border-white/[0.06] space-y-2 bg-surface-950/35">
            <div className="flex items-center justify-between text-xs gap-3">
              <span className="text-zinc-200 truncate">{task.message}</span>
              <span className="font-mono tabular-nums font-bold text-ember-300 shrink-0">
                {task.progress}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-surface-900 border border-white/[0.06] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  task.status === 'error'
                    ? 'bg-red-500'
                    : !isRunning && intro.phase !== 'cancelled'
                    ? 'bg-emerald-500'
                    : 'bg-gradient-to-r from-ember-600 via-ember-500 to-amber-400'
                }`}
                style={{ width: `${Math.max(2, task.progress)}%` }}
              />
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="p-6 space-y-5 overflow-y-auto flex-1">
            {/* Blueprints Section */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-zinc-400">
                  {bpHeading}
                </h3>
                <span className="text-[11px] text-zinc-500">
                  Locks at 5+ matching episodes for instant Fast Mode
                </span>
              </div>

              {intro.blueprints.length === 0 ? (
                <div className="p-4 rounded-2xl bg-surface-900/75 border border-white/[0.07] flex items-center gap-3">
                  {isRunning ? (
                    <Radio className="w-5 h-5 text-amber-400 animate-pulse shrink-0" />
                  ) : (
                    <MinusCircle className="w-5 h-5 text-zinc-500 shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">
                      {isRunning
                        ? 'Searching for a repeating intro blueprint...'
                        : 'No repeating intro blueprint found'}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                      {isRunning
                        ? 'Comparing initial episodes to discover the opening song. Once found, Ember uses that blueprint to fast-scan the rest of the season and detect any mid-season OP changes.'
                        : 'No shared opening audio was confirmed across episodes (embedded chapter markers are still applied if present).'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {intro.blueprints.map((bp) => (
                    <div
                      key={bp.id}
                      className={`p-3.5 rounded-2xl border space-y-2 ${
                        bp.locked
                          ? 'bg-emerald-500/[0.08] border-emerald-500/30'
                          : 'bg-amber-500/[0.08] border-amber-500/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-display font-bold text-sm text-white">
                            {bp.label}
                          </span>
                          {bp.season && intro.totalSeasons > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-black/30 text-[10px] text-zinc-300 truncate">
                              {bp.season}
                            </span>
                          )}
                        </div>
                        {bp.locked ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-[10px] font-semibold shrink-0">
                            <Lock className="w-2.5 h-2.5" />
                            Locked • Fast Mode
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/35 text-amber-200 text-[10px] font-semibold shrink-0 tabular-nums">
                            Building ({bp.matchCount}/5)
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-zinc-300 font-mono tabular-nums flex-wrap">
                        <span>Length {formatTime(bp.duration)}</span>
                        <span className="text-zinc-600">•</span>
                        <span>
                          {bp.matchCount} ep{bp.matchCount === 1 ? '' : 's'}
                        </span>
                        <span className="text-zinc-600">•</span>
                        <span>{Math.round(bp.avgConfidence * 100)}% match</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Episodes Live Table */}
            <div className="space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-zinc-400">
                  Episodes ({intro.totalCount})
                </h3>
                <div className="flex items-center gap-1 flex-wrap">
                  {(
                    [
                      { id: 'all', label: `All (${intro.totalCount})` },
                      { id: 'matched', label: `Found (${intro.detectedCount})` },
                      { id: 'no-intro', label: `No Intro (${intro.noIntroCount})` },
                      ...(pendingCount > 0
                        ? [{ id: 'pending' as const, label: `Pending (${pendingCount})` }]
                        : []),
                      ...(intro.errorCount > 0
                        ? [{ id: 'error' as const, label: `Skipped (${intro.errorCount})` }]
                        : []),
                    ] as Array<{ id: EpFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setEpFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium tabular-nums transition-colors ${
                        epFilter === f.id
                          ? 'bg-ember-500 text-white'
                          : 'bg-surface-900 text-zinc-400 hover:text-white border border-white/[0.06]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl bg-surface-900/75 border border-white/[0.07] divide-y divide-white/[0.05] max-h-72 overflow-y-auto">
                {filteredEpisodes.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500">
                    No episodes in this filter yet.
                  </div>
                ) : (
                  filteredEpisodes.map((ep) => {
                    const isMatched = ep.status === 'matched' || ep.status === 'manual';
                    const isActive =
                      ep.status === 'fingerprinting' || ep.status === 'matching';
                    const badgeText = methodBadgeLabel(ep.method);

                    return (
                      <div
                        key={ep.episodeId}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                          isActive ? 'bg-ember-500/[0.07]' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isMatched ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : isActive ? (
                            <Loader2 className="w-4 h-4 text-ember-400 animate-spin shrink-0" />
                          ) : ep.status === 'error' ? (
                            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                          ) : ep.status === 'no-intro' ? (
                            <MinusCircle className="w-4 h-4 text-zinc-500 shrink-0" />
                          ) : (
                            <Circle className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
                          )}

                          {ep.season && intro.totalSeasons > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-surface-800 text-[10px] text-zinc-300 shrink-0">
                              {ep.season}
                            </span>
                          )}

                          <span className="font-mono text-[11px] font-bold text-ember-400 shrink-0 tabular-nums">
                            EP {String(ep.episodeNumber).padStart(2, '0')}
                          </span>
                          <span className="text-zinc-200 truncate" title={ep.title}>
                            {ep.title}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isMatched && ep.intro ? (
                            <>
                              {badgeText && (
                                <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                                  {ep.method === 'chapter' && <BookOpen className="w-2.5 h-2.5" />}
                                  {badgeText}
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={!onPlayEpisode || !intro.seriesId}
                                onClick={() => {
                                  if (onPlayEpisode && intro.seriesId && ep.intro) {
                                    onPlayEpisode(intro.seriesId, ep.episodeId, ep.intro.start);
                                    onClose();
                                  }
                                }}
                                title="Click to preview this episode at the detected intro start"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 font-mono tabular-nums text-[11px] transition-colors"
                              >
                                <Play className="w-2.5 h-2.5 fill-current" />
                                {ep.blueprintLabel || ep.intro.label || defaultTag}{' '}
                                {formatTime(ep.intro.start)}–{formatTime(ep.intro.end)}
                              </button>
                            </>
                          ) : ep.status === 'fingerprinting' ? (
                            <span className="text-[11px] text-ember-300">Reading audio…</span>
                          ) : ep.status === 'matching' ? (
                            <span className="text-[11px] text-amber-300">
                              Matching blueprint…
                            </span>
                          ) : ep.status === 'error' ? (
                            <span
                              className="text-[11px] text-red-300 max-w-[190px] truncate"
                              title={ep.note}
                            >
                              {ep.note || 'Unreadable audio'}
                            </span>
                          ) : ep.status === 'no-intro' ? (
                            <span className="text-[11px] text-zinc-500">No intro</span>
                          ) : (
                            <span className="text-[11px] text-zinc-600">Queued</span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 px-6 py-4 border-t border-white/[0.07] bg-surface-950/50">
            <div className="text-[11px] text-zinc-400 tabular-nums">
              <span className="text-emerald-300 font-semibold">{intro.detectedCount}</span> found
              {' • '}
              <span>{intro.blueprints.length}</span> blueprint
              {intro.blueprints.length === 1 ? '' : 's'}
              {intro.noIntroCount > 0 ? ` • ${intro.noIntroCount} no intro` : ''}
            </div>
            <div className="flex items-center gap-2">
              {isRunning ? (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="tactile px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                  >
                    Run in Background
                  </button>
                  <button
                    type="button"
                    onClick={onCancelTask}
                    className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/45 text-red-200 text-xs font-semibold"
                  >
                    <StopIcon className="w-3 h-3 fill-current" />
                    Stop & Save Found
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="cinema-btn-primary px-5 py-2 rounded-xl text-white text-xs font-semibold"
                >
                  Done
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3) GENERIC BACKGROUND TASK VIEW (Export / Clean)
  // =========================================================================
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in rounded-3xl w-full max-w-md overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <h2 className="font-display text-base font-bold text-white">Task Progress</h2>
          <button
            type="button"
            onClick={onClose}
            className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-200 truncate pr-3">{task.message}</span>
            <span className="font-mono tabular-nums text-ember-300 font-bold">
              {task.progress}%
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-surface-900 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-ember-600 to-amber-400 transition-all duration-300"
              style={{ width: `${Math.max(2, task.progress)}%` }}
            />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-white/[0.07] bg-surface-950/50">
          <button
            type="button"
            onClick={onClose}
            className="tactile px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
          >
            {isRunning ? 'Run in Background' : 'Close'}
          </button>
          {isRunning && task.type === 'batch-clean' && (
            <button
              type="button"
              onClick={onCancelTask}
              className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/45 text-red-200 text-xs font-semibold"
            >
              <StopIcon className="w-3 h-3 fill-current" />
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
