import React, { useState } from 'react';
import {
  X,
  FastForward,
  Sparkles,
  Eraser,
  Keyboard,
  RefreshCw,
  DownloadCloud,
  CheckCircle2,
  Loader2,
  Database,
  Upload,
  Download,
} from 'lucide-react';
import { AppSettings, UpdateInfo, WatermarkMode } from '../types';

interface SettingsModalProps {
  settings: AppSettings;
  appVersion: string;
  updateInfo: UpdateInfo | null;
  isUpdating?: boolean;
  onCheckUpdates: () => Promise<UpdateInfo | null>;
  onInstallUpdate: () => Promise<void>;
  onLibraryRestored?: () => Promise<void>;
  onClose: () => void;
  onSave: (partial: Partial<AppSettings>) => Promise<void>;
}

const SEEK_PRESETS = [5, 10, 15, 20, 30];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  appVersion,
  updateInfo,
  isUpdating = false,
  onCheckUpdates,
  onInstallUpdate,
  onLibraryRestored,
  onClose,
  onSave,
}) => {
  const [seekSeconds, setSeekSeconds] = useState(settings.seekSeconds);
  const [introSkipMode, setIntroSkipMode] = useState(settings.introSkipMode);
  const [autoPlayNext, setAutoPlayNext] = useState(settings.autoPlayNext);
  const [watermarkDefaultMode, setWatermarkDefaultMode] = useState<WatermarkMode>(
    settings.watermarkDefaultMode
  );
  const [introScanMaxMinutes, setIntroScanMaxMinutes] = useState(
    settings.introScanMaxMinutes
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  const handleExportBackup = async () => {
    try {
      const res = await window.emberAPI.exportLibraryBackup();
      if (!res.canceled && res.filePath) {
        setBackupMsg(`Library backup saved to ${res.filePath}`);
      }
    } catch (err: any) {
      setBackupMsg(`Export failed: ${err?.message || err}`);
    }
  };

  const handleImportBackup = async () => {
    try {
      const restored = await window.emberAPI.importLibraryBackup();
      if (restored) {
        setBackupMsg(`Restored ${restored.series.length} series from backup!`);
        await onLibraryRestored?.();
      }
    } catch (err: any) {
      setBackupMsg(`Restore failed: ${err?.message || err}`);
    }
  };

  const handleSave = async () => {
    await onSave({
      seekSeconds: Math.max(1, Math.min(120, Number(seekSeconds) || 10)),
      introSkipMode,
      autoPlayNext,
      watermarkDefaultMode,
      introScanMaxMinutes,
    });
    onClose();
  };

  const handleCheck = async () => {
    setCheckingUpdate(true);
    setUpdateMsg(null);
    try {
      const info = await onCheckUpdates();
      if (info) {
        setUpdateMsg(
          info.hasUpdate
            ? `Version v${info.latestVersion} is available!`
            : `You're up to date (v${info.currentVersion})`
        );
      } else {
        setUpdateMsg('Could not reach GitHub Releases');
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-900 border border-white/10 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <h2 className="text-lg font-semibold text-white">Player Settings</h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* App Updates */}
          <div className="p-3.5 rounded-xl bg-surface-850 border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium text-zinc-200">
                  Ember Player Updates
                </div>
                <div className="text-xs text-zinc-400">
                  Installed version: <span className="text-ember-400 font-mono">v{appVersion}</span>
                </div>
              </div>

              {updateInfo?.hasUpdate ? (
                <button
                  type="button"
                  onClick={onInstallUpdate}
                  disabled={isUpdating}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 disabled:opacity-50 disabled:pointer-events-none text-white text-xs font-semibold shadow-md shadow-ember-600/30"
                >
                  {isUpdating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <DownloadCloud className="w-3.5 h-3.5" />
                  )}
                  {isUpdating ? 'Downloading...' : `Install v${updateInfo.latestVersion}`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCheck}
                  disabled={checkingUpdate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200 disabled:opacity-50"
                >
                  {checkingUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-ember-400" />
                  )}
                  Check for Updates
                </button>
              )}
            </div>
            {updateMsg && (
              <div className="flex items-center gap-1.5 text-xs text-ember-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {updateMsg}
              </div>
            )}
          </div>

          {/* Seek step */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
              <FastForward className="w-4 h-4 text-ember-400" />
              Skip Forward / Backward Interval
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {SEEK_PRESETS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSeekSeconds(sec)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    seekSeconds === sec
                      ? 'bg-ember-500/20 border-ember-500 text-ember-300'
                      : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {sec}s
                </button>
              ))}
              <div className="flex items-center gap-1.5 ml-auto">
                <span className="text-xs text-zinc-400">Custom:</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={seekSeconds}
                  onChange={(e) => setSeekSeconds(Number(e.target.value))}
                  className="w-16 px-2 py-1 rounded-lg bg-surface-850 border border-white/10 text-xs text-white text-center focus:outline-none focus:border-ember-500"
                />
                <span className="text-xs text-zinc-500">sec</span>
              </div>
            </div>
          </div>

          {/* Intro skip behavior */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
              <Sparkles className="w-4 h-4 text-ember-400" />
              Intro Skip Behavior
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'auto', label: 'Auto-Skip', desc: 'Skips automatically + undo' },
                  { id: 'button', label: 'Skip Button', desc: 'Click to skip' },
                  { id: 'off', label: 'Off', desc: 'Do not skip' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setIntroSkipMode(opt.id)}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    introSkipMode === opt.id
                      ? 'bg-ember-500/15 border-ember-500 text-ember-200'
                      : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Intro scan window */}
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium text-zinc-200">
                Intro Scan Window
              </div>
              <div className="text-xs text-zinc-400">
                How many minutes from the start of each episode to scan
              </div>
            </div>
            <select
              value={introScanMaxMinutes}
              onChange={(e) => setIntroScanMaxMinutes(Number(e.target.value))}
              className="px-3 py-1.5 rounded-lg bg-surface-850 border border-white/10 text-xs text-white focus:outline-none focus:border-ember-500"
            >
              <option value={4}>First 4 min</option>
              <option value={6}>First 6 min (Recommended)</option>
              <option value={8}>First 8 min</option>
              <option value={10}>First 10 min</option>
            </select>
          </div>

          {/* Default watermark removal mode */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
              <Eraser className="w-4 h-4 text-ember-400" />
              Default Watermark Removal Style
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'inpaint', label: 'Smart Inpaint', desc: 'Crisp texture-guided fill' },
                  { id: 'patch', label: 'Edge Patch', desc: 'Clone nearby background' },
                  { id: 'blur', label: 'Soft Blur', desc: 'Smooth Gaussian blend' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setWatermarkDefaultMode(m.id)}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    watermarkDefaultMode === m.id
                      ? 'bg-ember-500/15 border-ember-500 text-ember-200'
                      : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-semibold">{m.label}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Auto play next */}
          <label className="flex items-center justify-between p-3 rounded-xl bg-surface-850 border border-white/[0.07] cursor-pointer">
            <div>
              <div className="text-sm font-medium text-zinc-200">
                Auto-play Next Episode
              </div>
              <div className="text-xs text-zinc-400">
                Automatically start the next episode when the current one finishes
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoPlayNext}
              onChange={(e) => setAutoPlayNext(e.target.checked)}
              className="w-4 h-4 accent-ember-500 cursor-pointer"
            />
          </label>

          {/* Persistent Library Metadata Backup */}
          <div className="p-3.5 rounded-xl bg-surface-850 border border-white/[0.08] space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
              <Database className="w-4 h-4 text-ember-400" />
              Library Metadata Protection
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Your anime, series, watch progress, intros, and watermark settings are automatically
              mirrored to <span className="font-mono text-zinc-300">~/.ember-player/library.json</span>{' '}
              so updates never erase your library. You can also export or restore a manual backup anytime.
            </p>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200"
              >
                <Download className="w-3.5 h-3.5 text-ember-400" />
                Export Backup (.json)
              </button>
              <button
                type="button"
                onClick={handleImportBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200"
              >
                <Upload className="w-3.5 h-3.5 text-ember-400" />
                Restore Backup
              </button>
            </div>
            {backupMsg && (
              <div className="text-xs text-emerald-300 truncate" title={backupMsg}>
                {backupMsg}
              </div>
            )}
          </div>

          {/* Keyboard shortcuts */}
          <div className="p-3.5 rounded-xl bg-surface-850/70 border border-white/[0.06]">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300 mb-2">
              <Keyboard className="w-3.5 h-3.5 text-ember-400" />
              Keyboard Shortcuts
            </div>
            <div className="grid grid-cols-2 gap-y-1.5 gap-x-4 text-[11px] text-zinc-400">
              <div><kbd className="text-zinc-200 font-mono">Space</kbd> Play / Pause</div>
              <div><kbd className="text-zinc-200 font-mono">← / →</kbd> Skip ±{seekSeconds}s</div>
              <div><kbd className="text-zinc-200 font-mono">N / P</kbd> Next / Previous Ep</div>
              <div><kbd className="text-zinc-200 font-mono">F</kbd> Fullscreen</div>
              <div><kbd className="text-zinc-200 font-mono">M</kbd> Mute / Unmute</div>
              <div><kbd className="text-zinc-200 font-mono">W</kbd> Toggle Watermark Removal</div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-white/[0.07]">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm text-zinc-300 hover:text-white hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="px-5 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-sm font-medium shadow-lg shadow-ember-600/25"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
