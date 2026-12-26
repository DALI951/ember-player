import React from 'react';
import {
  Activity,
  Keyboard,
  Play,
  X,
  Cpu,
  FolderOpen,
} from 'lucide-react';
import { Episode, MediaInfo } from '../types';
import { formatBytes, formatResolutionBadge, formatTime, getThumbUrl } from '../utils/format';

/* ============================================================================
   1) Technical Stats HUD ("Stats for Nerds" — Tab key)
   ============================================================================ */
interface StatsHudProps {
  episode: Episode;
  mediaInfo: MediaInfo | null;
  useStream: boolean;
  playbackRate: number;
  volumePercent: number;
  wmActive: boolean;
  ambilight: boolean;
  gpuLabel?: string;
  onClose: () => void;
}

export const StatsHud: React.FC<StatsHudProps> = ({
  episode,
  mediaInfo,
  useStream,
  playbackRate,
  volumePercent,
  wmActive,
  ambilight,
  gpuLabel,
  onClose,
}) => {
  const resBadge = formatResolutionBadge(
    mediaInfo?.width || episode.width,
    mediaInfo?.height || episode.height
  );

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="cinema-glass-strong animate-popover-in absolute top-16 left-5 z-40 w-80 rounded-2xl p-4 text-[11px] space-y-2.5"
    >
      <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-1.5 font-semibold text-xs text-white">
          <Activity className="w-3.5 h-3.5 text-ember-400" />
          Playback Telemetry
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-zinc-400 hover:text-white p-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-[100px_1fr] gap-y-1.5 gap-x-2 font-mono tabular-nums">
        <span className="text-zinc-500">Resolution</span>
        <span className="text-zinc-100">
          {mediaInfo?.width || episode.width}×{mediaInfo?.height || episode.height}{' '}
          {resBadge ? `(${resBadge})` : ''}
        </span>

        <span className="text-zinc-500">Video Codec</span>
        <span className="text-zinc-100 uppercase">
          {mediaInfo?.videoCodec || episode.videoCodec || 'auto'}
          {mediaInfo?.fps ? ` • ${mediaInfo.fps} fps` : ''}
        </span>

        <span className="text-zinc-500">Pipeline</span>
        <span className={useStream ? 'text-amber-300' : 'text-emerald-300'}>
          {useStream
            ? mediaInfo?.needsVideoTranscode
              ? 'FFmpeg Live Transcode'
              : 'FFmpeg Remux (Copy)'
            : 'Direct Zero-Copy Play'}
        </span>

        <span className="text-zinc-500">Bitrate / Size</span>
        <span className="text-zinc-200">
          {mediaInfo?.bitrate ? `${(mediaInfo.bitrate / 1_000_000).toFixed(1)} Mbps` : '—'}
          {mediaInfo?.fileSize || episode.fileSize
            ? ` • ${formatBytes(mediaInfo?.fileSize || episode.fileSize)}`
            : ''}
        </span>

        <span className="text-zinc-500">Gain / Speed</span>
        <span className="text-zinc-200">
          {volumePercent}% • {playbackRate}x
        </span>

        <span className="text-zinc-500">Shaders</span>
        <span className="text-zinc-200">
          WM {wmActive ? 'WebGL ON' : 'OFF'} • Ambilight {ambilight ? 'ON' : 'OFF'}
        </span>

        {gpuLabel && (
          <>
            <span className="text-zinc-500 flex items-center gap-1">
              <Cpu className="w-3 h-3 text-ember-400" /> GPU
            </span>
            <span className="text-emerald-300 truncate" title={gpuLabel}>
              {gpuLabel}
            </span>
          </>
        )}
      </div>

      <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2">
        <span
          className="text-[10px] font-mono text-zinc-500 truncate"
          title={episode.filePath}
        >
          {episode.filePath}
        </span>
        <button
          type="button"
          onClick={() => window.emberAPI.revealPath(episode.filePath)}
          className="shrink-0 p-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300"
          title="Show in Explorer"
        >
          <FolderOpen className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
   2) Up-Next Cinema Countdown Overlay
   ============================================================================ */
interface UpNextOverlayProps {
  nextEpisode: Episode;
  serverPort: number;
  secondsRemaining: number;
  onPlayNow: () => void;
  onCancel: () => void;
}

export const UpNextOverlay: React.FC<UpNextOverlayProps> = ({
  nextEpisode,
  serverPort,
  secondsRemaining,
  onPlayNow,
  onCancel,
}) => {
  const thumb = getThumbUrl(serverPort, nextEpisode.thumbnailPath);
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="cinema-glass-strong animate-slide-right-in absolute bottom-28 right-6 z-40 w-80 rounded-2xl overflow-hidden"
    >
      <div className="flex gap-3 p-3 items-center">
        <div className="relative w-24 aspect-video rounded-xl overflow-hidden bg-surface-850 shrink-0">
          {thumb ? (
            <img src={thumb} alt={nextEpisode.title} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500">
              EP {nextEpisode.episodeNumber}
            </div>
          )}
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
            <span className="font-mono font-bold text-sm text-white drop-shadow tabular-nums">
              {Math.max(1, Math.ceil(secondsRemaining))}s
            </span>
          </div>
        </div>

        <div className="flex-1 min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-ember-400">
            Up Next in {Math.max(1, Math.ceil(secondsRemaining))}s
          </div>
          <div className="text-xs font-semibold text-white truncate mt-0.5">
            Ep {nextEpisode.episodeNumber}: {nextEpisode.title}
          </div>
          {nextEpisode.duration > 0 && (
            <div className="text-[10.5px] font-mono text-zinc-400 mt-0.5 tabular-nums">
              {formatTime(nextEpisode.duration)}
            </div>
          )}
        </div>
      </div>

      <div className="px-3 pb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onPlayNow}
          className="cinema-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-white text-xs font-semibold"
        >
          <Play className="w-3.5 h-3.5 fill-white" />
          Play Now
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="tactile px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-zinc-200 text-xs font-medium"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
   3) Interactive Keyboard Shortcuts Cheat-Sheet Modal (? key)
   ============================================================================ */
interface ShortcutsOverlayProps {
  seekSeconds: number;
  onClose: () => void;
}

export const ShortcutsOverlay: React.FC<ShortcutsOverlayProps> = ({
  seekSeconds,
  onClose,
}) => {
  const rows = [
    ['Space / K', 'Play / Pause'],
    ['← / →', `Seek ±${seekSeconds}s (Shift ±5s, Ctrl ±30s)`],
    [', / .', 'Step 1 Frame Back / Forward'],
    ['↑ / ↓', 'Volume ±5% (supports 200% boost)'],
    ['[ / ] / \\', 'Speed -0.25x / +0.25x / Reset 1x'],
    ['N / P', 'Next / Previous Episode'],
    ['F / Double-Click', 'Toggle Fullscreen'],
    ['M', 'Mute / Unmute'],
    ['S', 'Capture Full-Res PNG Screenshot'],
    ['L', 'A–B Loop (Set A → Set B → Clear)'],
    ['B', 'Pin Scene Bookmark at Current Time'],
    ['Z / X', 'Subtitle Delay -100ms / +100ms'],
    ['W', 'Toggle Live Watermark Shield'],
    ['T / I', 'Always-on-Top / Picture-in-Picture'],
    ['Tab', 'Toggle Technical Stats HUD'],
    ['? / Esc', 'Shortcuts Sheet / Close Overlay'],
  ];

  return (
    <div
      onClick={onClose}
      className="absolute inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in w-full max-w-2xl rounded-3xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Keyboard className="w-5 h-5 text-ember-400" />
            <h3 className="font-display text-lg font-bold text-white">
              Cinema Player Shortcuts
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          {rows.map(([k, desc]) => (
            <div
              key={k}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.06]"
            >
              <span className="text-zinc-300">{desc}</span>
              <kbd className="font-mono text-[10.5px] px-2 py-0.5 rounded-md bg-white/[0.08] text-ember-300 border border-white/10 shrink-0">
                {k}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
