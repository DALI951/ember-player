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
  Image as ImageIcon,
  Star,
  Tag,
  RotateCcw,
} from 'lucide-react';
import { Series, SeriesFileHealth } from '../types';

interface SeriesSettingsModalProps {
  series: Series;
  health?: SeriesFileHealth;
  onClose: () => void;
  onUpdateMetadata: (
    seriesId: string,
    patch: {
      title?: string;
      type?: 'anime' | 'series';
      rating?: number;
      tags?: string[];
      notes?: string;
      customCoverPath?: string | null;
    }
  ) => Promise<void>;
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
  onUpdateMetadata,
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
  const [rating, setRating] = useState<number>(series.rating || 0);
  const [tagsInput, setTagsInput] = useState<string>((series.tags || []).join(', '));
  const [notes, setNotes] = useState<string>(series.notes || '');
  const [customCoverPath, setCustomCoverPath] = useState<string | null | undefined>(
    series.customCoverPath
  );

  const [includeNewOnRelocate, setIncludeNewOnRelocate] = useState(true);
  const [replaceOriginals, setReplaceOriginals] = useState(true);
  const [forceReclean, setForceReclean] = useState(false);

  const [saving, setSaving] = useState(false);
  const [relocating, setRelocating] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  const missingCount = health?.missingCount || 0;
  const cleanedCount = series.episodes.filter((e) => e.watermarkCleaned).length;

  const handlePickCover = async () => {
    const imgPath = await window.emberAPI.pickImageFile();
    if (imgPath) setCustomCoverPath(imgPath);
  };

  const handleSaveMeta = async () => {
    setSaving(true);
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onUpdateMetadata(series.id, {
        title,
        type,
        rating,
        tags,
        notes,
        customCoverPath,
      });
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
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in rounded-3xl w-full max-w-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Series Settings</h2>
            <p className="text-xs text-zinc-400 mt-0.5 truncate max-w-md">{series.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[76vh] overflow-y-auto">
          {/* File Location & Health */}
          <div
            className={`p-4 rounded-2xl border space-y-3 ${
              missingCount > 0
                ? 'bg-red-500/10 border-red-500/35'
                : 'bg-surface-850/80 border-white/[0.08]'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  {missingCount > 0 ? (
                    <>
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                      <span className="text-red-300">
                        {missingCount} of {series.episodes.length} Files Dislocated
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>All {series.episodes.length} Files Located</span>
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
                className="cinema-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50"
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
                  className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 border border-white/10 text-zinc-200 text-xs font-medium disabled:opacity-50"
                >
                  {rescanning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
                  ) : (
                    <FolderSearch className="w-3.5 h-3.5 text-ember-400" />
                  )}
                  {rescanning ? 'Scanning...' : 'Rescan for New Episodes'}
                </button>
              )}

              {missingCount > 0 && health?.missingEpisodeIds && (
                <button
                  type="button"
                  onClick={() => onRemoveMissing(series.id, health.missingEpisodeIds)}
                  className="tactile inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-xs font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Missing ({missingCount})
                </button>
              )}
            </div>
          </div>

          {/* Cinema Clean All Videos */}
          <div className="p-4 rounded-2xl bg-surface-850/80 border border-ember-500/25 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Wand2 className="w-4 h-4 text-ember-400" />
                Cinema Clean All Videos (GPU)
              </div>
              {cleanedCount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-medium border border-emerald-500/25 tabular-nums">
                  {cleanedCount}/{series.episodes.length} Cleaned
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Permanently removes your saved watermark box(es) across all episodes using GPU
              acceleration.
            </p>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={replaceOriginals}
                  onChange={(e) => setReplaceOriginals(e.target.checked)}
                  className="accent-ember-500"
                />
                Replace original files in-place (atomic safe swap)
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

            <div>
              {isCleaning ? (
                <button
                  type="button"
                  onClick={onCancelClean}
                  className="tactile inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/50 text-red-200 text-xs font-semibold"
                >
                  <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                  Stop Cinema Clean
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCleanAll}
                  disabled={isCleaning || missingCount === series.episodes.length}
                  className="tactile inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-ember-500/20 hover:bg-ember-500/30 border border-ember-500/40 text-ember-200 text-xs font-semibold disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Sparkles className="w-3.5 h-3.5 text-ember-400" />
                  Cinema Clean All Episodes (GPU)
                </button>
              )}
            </div>
          </div>

          {/* Series Title, Type, Cover, Rating, Tags & Notes */}
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Series Name</label>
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
                className={`tactile flex items-center justify-center gap-2 py-2 rounded-xl border text-xs font-medium ${
                  type === 'anime'
                    ? 'bg-ember-500/15 border-ember-500 text-ember-200'
                    : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
                Anime
              </button>
              <button
                type="button"
                onClick={() => setType('series')}
                className={`tactile flex items-center justify-center gap-2 py-2 rounded-xl border text-xs font-medium ${
                  type === 'series'
                    ? 'bg-ember-500/15 border-ember-500 text-ember-200'
                    : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                TV Series
              </button>
            </div>

            {/* Cover & Rating row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-surface-850/80 border border-white/[0.08] space-y-2">
                <div className="text-[11px] font-medium text-zinc-400">Custom Cover Artwork</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePickCover}
                    className="tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-ember-400" />
                    Choose Image
                  </button>
                  {customCoverPath && (
                    <button
                      type="button"
                      onClick={() => setCustomCoverPath(null)}
                      className="tactile inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-zinc-400 hover:text-red-300"
                      title="Reset to auto thumbnail"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-surface-850/80 border border-white/[0.08] space-y-2">
                <div className="text-[11px] font-medium text-zinc-400">Personal Rating</div>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRating(rating === n ? 0 : n)}
                      className="p-1 text-zinc-600 hover:text-amber-300 transition-colors"
                      title={`${n} star${n > 1 ? 's' : ''}`}
                    >
                      <Star
                        className={`w-4 h-4 ${
                          n <= rating ? 'fill-amber-400 text-amber-400' : ''
                        }`}
                      />
                    </button>
                  ))}
                  {rating > 0 && (
                    <span className="ml-1.5 text-xs font-mono text-amber-300">{rating}/5</span>
                  )}
                </div>
              </div>
            </div>

            {/* Tags */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-400 mb-1.5">
                <Tag className="w-3.5 h-3.5 text-ember-400" />
                Genre Tags (comma-separated)
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="Shonen, Action, Fantasy, 4K..."
                className="w-full px-3.5 py-2 rounded-xl bg-surface-850 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
              />
            </div>

            {/* Notes */}
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                Personal Notes
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Arc notes, favorite episodes, watch order..."
                className="w-full px-3.5 py-2 rounded-xl bg-surface-850 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500 resize-none"
              />
            </div>
          </div>

          {/* Footer / Danger Zone */}
          <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between">
            <button
              type="button"
              onClick={handleDelete}
              className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete from Library
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="tactile px-4 py-2 rounded-xl text-xs text-zinc-300 hover:text-white hover:bg-white/5"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSaveMeta}
                disabled={saving || !title.trim()}
                className="cinema-btn-primary px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50"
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
