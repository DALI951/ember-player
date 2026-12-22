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
} from 'lucide-react';
import { TaskProgress, UpdateInfo } from '../types';

interface TitleBarProps {
  title?: string;
  showBack?: boolean;
  onBack?: () => void;
  onOpenSettings: () => void;
  activeTask?: TaskProgress | null;
  onCancelTask?: () => void;
  updateInfo?: UpdateInfo | null;
  isUpdating?: boolean;
  onInstallUpdate?: () => void;
  hidden?: boolean;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  title,
  showBack,
  onBack,
  onOpenSettings,
  activeTask,
  onCancelTask,
  updateInfo,
  isUpdating = false,
  onInstallUpdate,
  hidden,
}) => {
  if (hidden) return null;

  return (
    <header className="titlebar-drag h-11 bg-surface-900/95 border-b border-white/[0.06] flex items-center justify-between px-3 shrink-0 z-50">
      <div className="flex items-center gap-2.5 min-w-0">
        {showBack && onBack && (
          <button
            onClick={onBack}
            className="titlebar-no-drag p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Back"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-gradient-to-br from-ember-400 to-ember-600 flex items-center justify-center shadow-lg shadow-ember-600/30">
            <Flame className="w-3.5 h-3.5 text-white fill-white/25" />
          </div>
          <span className="font-semibold text-sm tracking-tight text-zinc-100">
            Ember<span className="text-ember-500">Player</span>
          </span>
        </div>
        {title && (
          <>
            <span className="text-zinc-600 text-xs">/</span>
            <span className="text-xs text-zinc-300 truncate max-w-[340px]">
              {title}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        {activeTask && activeTask.status === 'running' && (
          <div className="titlebar-no-drag flex items-center gap-2 px-2.5 py-1 rounded-full bg-ember-500/15 border border-ember-500/30 text-ember-300 text-xs">
            <Loader2 className="w-3 h-3 animate-spin text-ember-400 shrink-0" />
            <span className="max-w-[260px] truncate">{activeTask.message}</span>
            <span className="font-mono text-[11px] text-ember-400 shrink-0">
              {activeTask.progress}%
            </span>
            {activeTask.type === 'batch-clean' && onCancelTask && (
              <button
                onClick={onCancelTask}
                className="ml-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/25 hover:bg-red-500/45 border border-red-500/50 text-red-200 hover:text-white text-[10px] font-semibold transition-colors"
                title="Stop Cinema Clean"
              >
                <StopIcon className="w-2.5 h-2.5 fill-current" />
                Stop
              </button>
            )}
          </div>
        )}

        {updateInfo?.hasUpdate && onInstallUpdate && (
          <button
            onClick={onInstallUpdate}
            disabled={isUpdating}
            className="titlebar-no-drag inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 disabled:opacity-50 disabled:pointer-events-none text-white text-[11px] font-semibold shadow-md shadow-ember-600/30 transition-all"
            title={
              isUpdating
                ? `Downloading v${updateInfo.latestVersion}...`
                : `Download and install Ember Player v${updateInfo.latestVersion}`
            }
          >
            {isUpdating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="w-3.5 h-3.5" />
            )}
            {isUpdating ? 'Updating...' : `Update v${updateInfo.latestVersion}`}
          </button>
        )}

        <button
          onClick={onOpenSettings}
          className="titlebar-no-drag p-1.5 rounded-lg text-zinc-400 hover:text-ember-400 hover:bg-white/5 transition-colors"
          title="Settings"
        >
          <Settings className="w-4 h-4" />
        </button>

        <div className="titlebar-no-drag flex items-center ml-1 border-l border-white/10 pl-1">
          <button
            onClick={() => window.emberAPI.windowMinimize()}
            className="w-8 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Minimize"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => window.emberAPI.windowMaximize()}
            className="w-8 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Maximize"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            onClick={() => window.emberAPI.windowClose()}
            className="w-8 h-7 flex items-center justify-center rounded text-zinc-400 hover:text-white hover:bg-red-500/80 transition-colors"
            title="Close"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
