import React, { useState } from 'react';
import {
  X,
  FolderSync,
  FolderSearch,
  Trash2,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Film,
  Tv,
  Loader2,
  Wand2,
  Folder,
  Square,
} from 'lucide-react';
import { Series, SeriesFileHealth } from '../types';

interface SeriesSettingsModalProps {
  series: Series;
  health?: SeriesFileHealth;
  onClose: () => void;
  onRename: (seriesId: string, title: string, type: 'anime' | 'series') => Promise<void>;
  onRelocate: (seriesId: string, includeNewFiles: boolean) => Promise<void>;
  onRescanFolder: (seriesId: string) => Promise<void>;
  onRemoveMissing: (seriesId: string, episodeIds: string[]) => Promise<void>;
  onCinemaCleanAll: (
    seriesId: string,
    replaceOriginal: boolean,
    forceReclean: boolean
  ) => Promise<void>;
  isCleaning: boolean;
  onCancelClean: () => Promise<void>;
  onDelete: (seriesId: string) => Promise<void>;
}

export const SeriesSettingsModal: React.FC<SeriesSettingsModalProps> = ({
  series,
  health,
  onClose,
  onRename,
  onRelocate,
  onRescanFolder,
  onRemoveMissing,
  onCinemaCleanAll,
  isCleaning,
  onCancelClean,
  onDelete,
}) => {
  const [title, setTitle] = useState(series.title);
  const [type, setType] = useState<'anime' | 'series'>(series.type);
  const [includeNewOnRelocate, setIncludeNewOnRelocate] = useState(true);
  const [replaceOriginals, setReplaceOriginals] = useState(true);
  const [forceReclean, setForceReclean] = useState(false);

  const [saving, setSaving] = useState(false);
  const [relocating, setRelocating] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  const missingCount = health?.missingCount || 0;
  const cleanedCount = series.episodes.filter((e) => e.watermarkCleaned).length;

  const handleSaveMeta = async () => {
    setSaving(true);
    try {
      await onRename(series.id, title, type);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRelocate = async () => {
    setRelocating(true);
    try {
      await onRelocate(series.id, includeNewOnRelocate);
    } finally {
      setRelocating(false);
    }
  };

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescanFolder(series.id);
    } finally {
      setRescanning(false);
    }
  };

  const handleCleanAll = async () => {
    if (isCleaning) return;
    const hasBoxes =
      series.watermarks.some((w) => w.enabled) ||
      series.episodes.some((e) => (e.watermarkOverride || []).some((w) => w.enabled));
    if (!hasBoxes) {
      alert(
        'No watermark box saved for this anime yet. Open an episode, click Watermark → Select Area, and draw a box around the watermark first.'
      );
      return;
    }
    const modeDesc = replaceOriginals
      ? 'This will permanently remove your saved watermark box(es) from each episode using GPU acceleration and cleanly replace each video.'
      : 'This will remove your saved watermark box(es) from each episode using GPU acceleration and save a watermark-free "_clean" copy next to each original video.';
    if (!confirm(`Start Cinema Clean on "${series.title}"?\n\n${modeDesc}`)) {
      return;
    }
    await onCinemaCleanAll(series.id, replaceOriginals, forceReclean);
  };

  const handleDelete = async () => {
    if (
      confirm(
        `Remove "${series.title}" from your Ember Player library?\n(Your video files on disk will NOT be deleted)`
      )
    ) {
      await onDelete(series.id);
      onClose();
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-900 border border-white/10 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <div>
            <h2 className="text-lg font-semibold text-white">Series Settings</h2>
            <p className="text-xs text-zinc-400 mt-0.5 truncate max-w-md">
              {series.title}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[76vh] overflow-y-auto">
          {/* File Location & Health */}
          <div
            className={`p-4 rounded-xl border space-y-3 ${
              missingCount > 0
                ? 'bg-red-500/10 border-red-500/35'
                : 'bg-surface-850 border-white/[0.08]'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  {missingCount > 0 ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                      <span className="text-red-300">
                        {missingCount} of {series.episodes.length} Files Dislocated / Missing
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        All {series.episodes.length} Files Located
                      </span>
                    </>
                  )}
                </div>
                {series.rootFolder && (
                  <div className="flex items-center gap-1.5 mt-1.5 text-[11px] text-zinc-400 font-mono truncate">
                    <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    <span className="truncate" title={series.rootFolder}>
                      {series.rootFolder}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {missingCount > 0 && (
              <p className="text-xs text-red-200/80 leading-relaxed">
                Some video files were moved or renamed on your PC. Click{' '}
                <strong>Relocate Folder</strong> to point Ember Player to the new folder — all
                watch progress, seasons, intros, and watermark settings will be preserved!
              </p>
            )}

            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeNewOnRelocate}
                onChange={(e) => setIncludeNewOnRelocate(e.target.checked)}
                className="accent-ember-500"
              />
              Also add any new episodes/seasons found in the relocated folder
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleRelocate}
                disabled={relocating}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-xs font-semibold shadow-md shadow-ember-600/25 disabled:opacity-50"
              >
                {relocating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderSync className="w-3.5 h-3.5" />
                )}
                {relocating ? 'Relocating...' : 'Relocate Folder'}
              </button>

              {series.rootFolder && missingCount === 0 && (
                <button
                  type="button"
                  onClick={handleRescan}
                  disabled={rescanning}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 border border-white/10 text-zinc-200 text-xs font-medium disabled:opacity-50"
                >
                  {rescanning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                  ) : (
                    <FolderSearch className="w-3.5 h-3.5 text-ember-400" />
                  )}
                  {rescanning ? 'Scanning...' : 'Rescan Folder for New Episodes'}
                </button>
              )}

              {missingCount > 0 && health?.missingEpisodeIds && (
                <button
                  type="button"
                  onClick={() => onRemoveMissing(series.id, health.missingEpisodeIds)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-xs font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Missing ({missingCount})
                </button>
              )}
            </div>
          </div>

          {/* Cinema Clean All Videos */}
          <div className="p-4 rounded-xl bg-surface-850 border border-ember-500/25 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Wand2 className="w-4 h-4 text-ember-400" />
                Cinema Clean All Videos (Permanent)
              </div>
              {cleanedCount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-medium border border-emerald-500/25">
                  {cleanedCount}/{series.episodes.length} Cleaned
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Permanently removes your <strong>saved watermark box(es)</strong> across all episodes
              using GPU acceleration. Draw and save a watermark box on any episode first.
            </p>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={replaceOriginals}
                  onChange={(e) => setReplaceOriginals(e.target.checked)}
                  className="accent-ember-500"
                />
                Replace original files in-place (saves disk space, safe atomic swap)
              </label>
              {cleanedCount > 0 && (
                <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={forceReclean}
                    onChange={(e) => setForceReclean(e.target.checked)}
                    className="accent-ember-500"
                  />
                  Re-clean episodes already marked clean
                </label>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isCleaning ? (
                <button
                  type="button"
                  onClick={onCancelClean}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/50 text-red-200 text-xs font-semibold transition-colors"
                >
                  <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                  Stop Cinema Clean
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCleanAll}
                  disabled={isCleaning || missingCount === series.episodes.length}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-ember-500/20 hover:bg-ember-500/30 border border-ember-500/40 text-ember-200 text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-ember-400" />
                  Cinema Clean All Episodes (GPU)
                </button>
              )}
            </div>
          </div>

          {/* Series Title & Type */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                Series Name
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-surface-850 border border-white/10 text-sm text-white focus:outline-none focus:border-ember-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setType('anime')}
                className={`flex items-center justify-center gap-2 py-2 rounded-xl border text-xs font-medium transition-all ${
                  type === 'anime'
                    ? 'bg-ember-500/15 border-ember-500 text-ember-300'
                    : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
                Anime
              </button>
              <button
                type="button"
                onClick={() => setType('series')}
                className={`flex items-center justify-center gap-2 py-2 rounded-xl border text-xs font-medium transition-all ${
                  type === 'series'
                    ? 'bg-ember-500/15 border-ember-500 text-ember-300'
                    : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                TV Series
              </button>
            </div>
          </div>

          {/* Danger Zone */}
          <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between">
            <button
              type="button"
              onClick={handleDelete}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete from Library
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs text-zinc-300 hover:text-white hover:bg-white/5"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSaveMeta}
                disabled={saving || !title.trim()}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-xs font-semibold shadow-md shadow-ember-600/25 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
