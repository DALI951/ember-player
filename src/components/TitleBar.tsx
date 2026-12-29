import React from 'react';
import {
  Flame,
  Minus,
  Square,
  X,
  Settings,
  ChevronLeft,
  Loader2,
  DownloadCloud,
  Square as StopIcon,
  Search,
  Pin,
  Smartphone,
} from 'lucide-react';
import { TaskProgress, UpdateInfo } from '../types';

interface TitleBarProps {
  title?: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
  activeTask?: TaskProgress | null;
  onOpenTaskDetails?: () => void;
  onCancelTask?: () => void;
  updateInfo?: UpdateInfo | null;
  isUpdating?: boolean;
  onInstallUpdate?: () => void;
  alwaysOnTop?: boolean;
  onToggleAlwaysOnTop?: () => void;
  remoteEnabled?: boolean;
  onOpenPhoneRemote?: () => void;
  hidden?: boolean;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  title,
  subtitle,
  showBack,
  onBack,
  onOpenSettings,
  onOpenCommandPalette,
  activeTask,
  onOpenTaskDetails,
  onCancelTask,
  updateInfo,
  isUpdating = false,
  onInstallUpdate,
  alwaysOnTop = false,
  onToggleAlwaysOnTop,
  remoteEnabled = false,
  onOpenPhoneRemote,
  hidden,
}) => {
  if (hidden) return null;

  const isCancellableTask =
    activeTask &&
    activeTask.status === 'running' &&
    (activeTask.type === 'batch-clean' ||
      activeTask.type === 'watermark-detect' ||
      activeTask.type === 'intro-scan' ||
      activeTask.type === 'outro-scan' ||
      activeTask.type === 'update-download');

  return (
    <header className="titlebar-drag h-11 bg-surface-950/95 border-b border-white/[0.06] flex items-center justify-between px-3 shrink-0 z-50 relative">
      {/* Left: Back + Brand + Breadcrumb */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        {showBack && onBack && (
          <button
            type="button"
            onClick={onBack}
            className="titlebar-no-drag tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08]"
            title="Back"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-6 h-6 rounded-[7px] bg-gradient-to-br from-ember-400 via-ember-500 to-ember-700 flex items-center justify-center shadow-[0_0_16px_rgb(var(--accent-500)/0.45)] ring-1 ring-white/20">
            <Flame className="w-3.5 h-3.5 text-white fill-white/30" />
          </div>
          <span className="font-display font-bold text-[13.5px] tracking-tight text-zinc-100">
            Ember<span className="text-ember-400 font-semibold">Player</span>
          </span>
        </div>

        {title && (
          <div className="flex items-center gap-1.5 min-w-0 ml-1">
            <span className="text-zinc-700 text-xs">/</span>
            <span className="text-xs font-medium text-zinc-200 truncate max-w-[240px]">
              {title}
            </span>
            {subtitle && (
              <span className="text-[11px] text-zinc-500 truncate hidden md:inline max-w-[180px]">
                • {subtitle}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Center: Quick Command Palette Trigger (Ctrl+K) */}
      <div className="hidden md:flex items-center justify-center px-2">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="titlebar-no-drag tactile group flex items-center gap-2.5 h-7 px-3 rounded-lg bg-surface-900/90 hover:bg-surface-850 border border-white/[0.07] hover:border-ember-500/35 text-xs text-zinc-400 hover:text-zinc-200 min-w-[220px] justify-between"
          title="Open Command Palette (Ctrl+K)"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search className="w-3.5 h-3.5 text-zinc-500 group-hover:text-ember-400 transition-colors" />
            <span>Search series, episodes, actions...</span>
          </span>
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 border border-white/[0.06]">
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Right: Live Task Pill, Update, Pin, Settings, Window Controls */}
      <div className="flex items-center justify-end gap-1.5 flex-1">
        {activeTask && activeTask.status === 'running' && (
          <div
            role="button"
            tabIndex={0}
            onClick={() => onOpenTaskDetails?.()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenTaskDetails?.();
              }
            }}
            title="Click to open live details"
            className="titlebar-no-drag cursor-pointer flex items-center gap-2 px-2.5 py-1 rounded-full bg-ember-500/15 hover:bg-ember-500/25 border border-ember-500/35 hover:border-ember-400/60 text-ember-200 text-[11px] transition-colors"
          >
            <Loader2 className="w-3 h-3 animate-spin text-ember-400 shrink-0" />
            <span className="max-w-[200px] truncate">{activeTask.message}</span>
            <span className="font-mono tabular-nums text-[10.5px] text-ember-300 shrink-0">
              {activeTask.progress}%
            </span>
            <span className="text-[10px] text-ember-300/80 hidden lg:inline">Details</span>
            {isCancellableTask && onCancelTask && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelTask();
                }}
                className="tactile ml-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/25 hover:bg-red-500/45 border border-red-500/50 text-red-100 text-[10px] font-semibold"
                title="Stop Running Task"
              >
                <StopIcon className="w-2.5 h-2.5 fill-current" />
                Stop
              </button>
            )}
          </div>
        )}

        {updateInfo?.hasUpdate && onInstallUpdate && (
          <button
            type="button"
            onClick={onInstallUpdate}
            disabled={isUpdating}
            className="titlebar-no-drag cinema-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full disabled:opacity-50 disabled:pointer-events-none text-white text-[11px] font-semibold"
            title={
              isUpdating
                ? `Updating to v${updateInfo.latestVersion}...`
                : updateInfo.updateMode === 'hot-delta'
                ? `Instant Patch to v${updateInfo.latestVersion} (${
                    updateInfo.patchSizeBytes
                      ? `${Math.round(updateInfo.patchSizeBytes / 1024)} KB • `
                      : ''
                  }changed files only, no reinstall)`
                : `Download and install Ember Player v${updateInfo.latestVersion}`
            }
          >
            {isUpdating ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <DownloadCloud className="w-3 h-3" />
            )}
            {isUpdating
              ? 'Updating...'
              : updateInfo.updateMode === 'hot-delta'
              ? `Patch v${updateInfo.latestVersion}`
              : `v${updateInfo.latestVersion}`}
          </button>
        )}

        {onOpenPhoneRemote && (
          <button
            type="button"
            onClick={onOpenPhoneRemote}
            className={`titlebar-no-drag tactile p-1.5 rounded-lg transition-colors ${
              remoteEnabled
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]'
            }`}
            title={
              remoteEnabled
                ? 'Phone Couch Remote Active (Click for QR Code)'
                : 'Phone Couch Remote & Wi-Fi Stream'
            }
          >
            <Smartphone className="w-3.5 h-3.5" />
          </button>
        )}

        {onToggleAlwaysOnTop && (
          <button
            type="button"
            onClick={onToggleAlwaysOnTop}
            className={`titlebar-no-drag tactile p-1.5 rounded-lg transition-colors ${
              alwaysOnTop
                ? 'bg-ember-500/20 text-ember-300 border border-ember-500/35'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]'
            }`}
            title={alwaysOnTop ? 'Unpin Always on Top (T)' : 'Pin Window Always on Top (T)'}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          className="titlebar-no-drag tactile p-1.5 rounded-lg text-zinc-400 hover:text-ember-300 hover:bg-white/[0.06]"
          title="Settings"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <div className="titlebar-no-drag flex items-center ml-1 border-l border-white/[0.08] pl-1">
          <button
            type="button"
            onClick={() => window.emberAPI.windowMinimize()}
            className="w-8 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Minimize"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.emberAPI.windowMaximize()}
            className="w-8 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Maximize"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => window.emberAPI.windowClose()}
            className="w-8 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:text-white hover:bg-red-500/85 transition-colors"
            title="Close"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
