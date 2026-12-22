import React, { useMemo, useState } from 'react';
import { FolderOpen, FolderInput, Film, Tv, X, Sparkles, Loader2, Trash2, Layers } from 'lucide-react';

interface SelectedFileItem {
  filePath: string;
  relativePath?: string;
  season?: string;
}

interface AddSeriesModalProps {
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    type: 'anime' | 'series';
    files: SelectedFileItem[];
    rootFolder?: string;
    autoScanIntros: boolean;
  }) => Promise<void>;
}

export const AddSeriesModal: React.FC<AddSeriesModalProps> = ({ onClose, onCreate }) => {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<'anime' | 'series'>('anime');
  const [files, setFiles] = useState<SelectedFileItem[]>([]);
  const [rootFolder, setRootFolder] = useState<string | undefined>(undefined);
  const [autoScanIntros, setAutoScanIntros] = useState(true);
  const [loading, setLoading] = useState(false);

  const seasonsSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of files) {
      if (f.season) {
        counts.set(f.season, (counts.get(f.season) || 0) + 1);
      }
    }
    return Array.from(counts.entries());
  }, [files]);

  const handlePickFolder = async () => {
    const scan = await window.emberAPI.pickFolder();
    if (!scan) return;
    if (scan.files.length === 0) {
      alert('No video files were found inside the selected folder.');
      return;
    }
    setRootFolder(scan.folderPath);
    setFiles(scan.files);
    if (!title.trim() && scan.suggestedName) {
      setTitle(scan.suggestedName);
    }
  };

  const handlePickFiles = async () => {
    const res = await window.emberAPI.pickVideoFiles();
    if (res.filePaths.length > 0) {
      setFiles((prev) => {
        const seen = new Set(prev.map((p) => p.filePath.toLowerCase()));
        const additions = res.filePaths
          .filter((fp) => !seen.has(fp.toLowerCase()))
          .map((fp) => ({ filePath: fp }));
        return [...prev, ...additions];
      });
      if (!title.trim() && res.suggestedName) {
        setTitle(res.suggestedName);
      }
    }
  };

  const removeFile = (target: string) => {
    setFiles((prev) => prev.filter((p) => p.filePath !== target));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0) return;
    setLoading(true);
    try {
      await onCreate({
        title: title.trim() || 'Untitled Series',
        type,
        files,
        rootFolder,
        autoScanIntros: autoScanIntros && files.length >= 2,
      });
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-surface-900 border border-white/10 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <div>
            <h2 className="text-lg font-semibold text-white">Add Anime or Series</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Select a folder (auto-imports all videos & season subfolders) or pick individual files.
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Type selector */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setType('anime')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-sm font-medium transition-all ${
                type === 'anime'
                  ? 'bg-ember-500/15 border-ember-500 text-ember-300'
                  : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white hover:border-white/20'
              }`}
            >
              <Tv className="w-4 h-4" />
              Anime
            </button>
            <button
              type="button"
              onClick={() => setType('series')}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-sm font-medium transition-all ${
                type === 'series'
                  ? 'bg-ember-500/15 border-ember-500 text-ember-300'
                  : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white hover:border-white/20'
              }`}
            >
              <Film className="w-4 h-4" />
              TV Series
            </button>
          </div>

          {/* Series name */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Series Name
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Jujutsu Kaisen, Breaking Bad..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-surface-850 border border-white/10 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500 transition-colors"
            />
          </div>

          {/* Folder / Video picker */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-medium text-zinc-400">
                Episodes ({files.length} selected
                {seasonsSummary.length > 0 ? ` • ${seasonsSummary.length} seasons` : ''})
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-ember-400 hover:text-ember-300 transition-colors"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  Select Folder
                </button>
                <button
                  type="button"
                  onClick={handlePickFiles}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Pick Files
                </button>
              </div>
            </div>

            {files.length === 0 ? (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handlePickFolder}
                  className="py-7 px-4 rounded-xl border-2 border-dashed border-ember-500/40 hover:border-ember-400 bg-ember-500/5 hover:bg-ember-500/10 transition-all flex flex-col items-center justify-center gap-2 text-ember-200"
                >
                  <FolderInput className="w-7 h-7 text-ember-400" />
                  <span className="text-sm font-semibold">Select Folder</span>
                  <span className="text-[11px] text-zinc-400 text-center">
                    Auto-imports all videos & detects Season subfolders
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handlePickFiles}
                  className="py-7 px-4 rounded-xl border-2 border-dashed border-white/10 hover:border-ember-500/50 bg-surface-850/60 hover:bg-white/[0.04] transition-all flex flex-col items-center justify-center gap-2 text-zinc-300 hover:text-white"
                >
                  <FolderOpen className="w-7 h-7 text-zinc-400" />
                  <span className="text-sm font-medium">Select Video Files</span>
                  <span className="text-[11px] text-zinc-500 text-center">
                    Choose individual MKV, MP4, AVI, WebM files
                  </span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {seasonsSummary.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Layers className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                    {seasonsSummary.map(([seasonName, count]) => (
                      <span
                        key={seasonName}
                        className="px-2 py-0.5 rounded-md bg-ember-500/15 border border-ember-500/30 text-[11px] text-ember-200 font-medium"
                      >
                        {seasonName} ({count})
                      </span>
                    ))}
                  </div>
                )}

                <div className="max-h-44 overflow-y-auto rounded-xl bg-surface-850 border border-white/10 divide-y divide-white/[0.05]">
                  {files.map((item) => {
                    const name = item.filePath.split(/[\\/]/).pop() || item.filePath;
                    return (
                      <div
                        key={item.filePath}
                        className="flex items-center justify-between px-3 py-2 text-xs text-zinc-300 hover:bg-white/[0.03] gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {item.season && (
                            <span className="px-1.5 py-0.5 rounded bg-surface-800 text-[10px] text-ember-300 shrink-0">
                              {item.season}
                            </span>
                          )}
                          <span className="truncate" title={item.filePath}>
                            {name}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFile(item.filePath)}
                          className="text-zinc-500 hover:text-red-400 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Auto intro scan toggle */}
          {files.length >= 2 && (
            <label className="flex items-center justify-between p-3 rounded-xl bg-ember-500/10 border border-ember-500/25 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-ember-400 shrink-0" />
                <div>
                  <div className="text-xs font-medium text-ember-100">
                    Auto-scan repeated intros after import
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Compares episodes to detect and auto-skip the opening intro
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoScanIntros}
                onChange={(e) => setAutoScanIntros(e.target.checked)}
                className="w-4 h-4 accent-ember-500 rounded cursor-pointer"
              />
            </label>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 rounded-xl text-sm text-zinc-300 hover:text-white hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || files.length === 0}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 disabled:opacity-40 disabled:pointer-events-none text-white text-sm font-medium shadow-lg shadow-ember-600/25 transition-all"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {loading ? 'Importing Episodes...' : 'Import to Library'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
