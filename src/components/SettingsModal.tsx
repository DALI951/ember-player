import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  Palette,
  Subtitles,
  Sliders,
  Check,
  Link2,
  ExternalLink,
  Gamepad2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { AppSettings, SubtitleStyle, ThemePreset, UpdateInfo, WatermarkMode } from '../types';
import { THEME_PRESETS } from '../utils/format';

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
const SUB_COLORS = [
  { label: 'Pure White', value: '#ffffff' },
  { label: 'Cinema Amber', value: '#fde047' },
  { label: 'Soft Cream', value: '#fef3c7' },
  { label: 'Anime Cyan', value: '#67e8f9' },
];

type SettingsTab = 'general' | 'appearance' | 'subtitles' | 'trackers' | 'system' | 'shortcuts';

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
  const [tab, setTab] = useState<SettingsTab>('general');
  const [seekSeconds, setSeekSeconds] = useState(settings.seekSeconds);
  const [introSkipMode, setIntroSkipMode] = useState(settings.introSkipMode);
  const [outroSkipMode, setOutroSkipMode] = useState(settings.outroSkipMode || 'button');
  const [autoPlayNext, setAutoPlayNext] = useState(settings.autoPlayNext);
  const [upNextCountdownSeconds, setUpNextCountdownSeconds] = useState(
    settings.upNextCountdownSeconds ?? 10
  );
  const [watermarkDefaultMode, setWatermarkDefaultMode] = useState<WatermarkMode>(
    settings.watermarkDefaultMode
  );
  const [introScanMaxMinutes, setIntroScanMaxMinutes] = useState(
    settings.introScanMaxMinutes
  );
  const [theme, setTheme] = useState<ThemePreset>(settings.theme || 'ember');
  const [ambilightEnabled, setAmbilightEnabled] = useState(settings.ambilightEnabled ?? true);
  const [showHoverThumbnails, setShowHoverThumbnails] = useState(
    settings.showHoverThumbnails ?? true
  );
  const [subStyle, setSubStyle] = useState<SubtitleStyle>(settings.subtitleStyle);
  const [nativeAssEnabled, setNativeAssEnabled] = useState<boolean>(
    settings.nativeAssEnabled ?? true
  );
  const [gamepadModeEnabled, setGamepadModeEnabled] = useState<boolean>(
    settings.gamepadModeEnabled ?? true
  );
  const [autoScrobble, setAutoScrobble] = useState<boolean>(
    settings.tracker?.autoScrobble ?? true
  );
  const [anilistTokenInput, setAnilistTokenInput] = useState('');
  const [malTokenInput, setMalTokenInput] = useState('');
  const [openSubApiKey, setOpenSubApiKey] = useState(
    settings.tracker?.openSubtitlesApiKey || ''
  );
  const [trackerStatusMsg, setTrackerStatusMsg] = useState<string | null>(null);
  const [trackerBusy, setTrackerBusy] = useState(false);
  const [connectedAnilist, setConnectedAnilist] = useState(
    settings.tracker?.anilistUsername || ''
  );
  const [connectedMal, setConnectedMal] = useState(settings.tracker?.malUsername || '');

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollTabsLeft, setCanScrollTabsLeft] = useState(false);
  const [canScrollTabsRight, setCanScrollTabsRight] = useState(false);

  const updateTabsScrollState = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    setCanScrollTabsLeft(el.scrollLeft > 4);
    setCanScrollTabsRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateTabsScrollState();
    const el = tabsScrollRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', handleWheel, { passive: false });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateTabsScrollState);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('wheel', handleWheel);
      ro?.disconnect();
    };
  }, [updateTabsScrollState]);

  const scrollTabsBy = (delta: number) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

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
      outroSkipMode,
      autoPlayNext,
      upNextCountdownSeconds,
      watermarkDefaultMode,
      introScanMaxMinutes,
      theme,
      ambilightEnabled,
      showHoverThumbnails,
      subtitleStyle: subStyle,
      nativeAssEnabled,
      gamepadModeEnabled,
      tracker: {
        ...(settings.tracker || {}),
        autoScrobble,
        openSubtitlesApiKey: openSubApiKey.trim() || undefined,
      },
    });
    onClose();
  };

  const handleConnectAnilist = async () => {
    if (!anilistTokenInput.trim() || trackerBusy) return;
    setTrackerBusy(true);
    setTrackerStatusMsg(null);
    try {
      const res = await window.emberAPI.verifyAniListToken(anilistTokenInput.trim());
      setConnectedAnilist(res.viewer.name);
      setAnilistTokenInput('');
      setTrackerStatusMsg(`Connected to AniList as ${res.viewer.name}!`);
      await onSave({ tracker: res.settings.tracker });
    } catch (err: any) {
      setTrackerStatusMsg(`AniList error: ${err?.message || err}`);
    } finally {
      setTrackerBusy(false);
    }
  };

  const handleConnectMal = async () => {
    if (!malTokenInput.trim() || trackerBusy) return;
    setTrackerBusy(true);
    setTrackerStatusMsg(null);
    try {
      const res = await window.emberAPI.verifyMalToken(malTokenInput.trim());
      setConnectedMal(res.user.name);
      setMalTokenInput('');
      setTrackerStatusMsg(`Connected to MyAnimeList as ${res.user.name}!`);
      await onSave({ tracker: res.settings.tracker });
    } catch (err: any) {
      setTrackerStatusMsg(`MAL error: ${err?.message || err}`);
    } finally {
      setTrackerBusy(false);
    }
  };

  const handleDisconnectTracker = async (provider: 'anilist' | 'mal') => {
    const nextSettings = await window.emberAPI.disconnectTracker(provider);
    if (provider === 'anilist') setConnectedAnilist('');
    else setConnectedMal('');
    await onSave({ tracker: nextSettings.tracker });
    setTrackerStatusMsg(`Disconnected ${provider === 'anilist' ? 'AniList' : 'MyAnimeList'}.`);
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

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'general', label: 'Playback', icon: Sliders },
    { id: 'appearance', label: 'Themes & Cinema', icon: Palette },
    { id: 'subtitles', label: 'Subtitle Studio', icon: Subtitles },
    { id: 'trackers', label: 'AniList & MAL', icon: Link2 },
    { id: 'system', label: 'Backup & Updates', icon: Database },
    { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  ];

  const previewFontCss =
    subStyle.fontFamily === 'serif'
      ? 'Georgia, serif'
      : subStyle.fontFamily === 'mono'
      ? '"JetBrains Mono", monospace'
      : '"Plus Jakarta Sans", sans-serif';

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in rounded-3xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[86vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Player Settings</h2>
            <p className="text-[11px] text-zinc-400">
              Ember Player v{appVersion} • Changes sync automatically to your protected backup
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Horizontally Scrollable Tab Bar (wheel, drag/scrollbar, and arrow buttons) */}
        <div className="relative border-b border-white/[0.06] flex items-center">
          {canScrollTabsLeft && (
            <button
              type="button"
              onClick={() => scrollTabsBy(-180)}
              aria-label="Scroll tabs left"
              className="absolute left-1.5 z-10 w-7 h-7 rounded-lg bg-surface-900/95 hover:bg-surface-800 border border-white/15 text-zinc-200 hover:text-white flex items-center justify-center shadow-lg transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}

          <div
            ref={tabsScrollRef}
            onScroll={updateTabsScrollState}
            className={`px-6 pt-3 pb-2.5 flex items-center gap-1.5 overflow-x-auto scroll-smooth w-full ${
              canScrollTabsLeft ? 'pl-10' : ''
            } ${canScrollTabsRight ? 'pr-10' : ''}`}
          >
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={(e) => {
                    setTab(t.id);
                    e.currentTarget.scrollIntoView({
                      behavior: 'smooth',
                      inline: 'nearest',
                      block: 'nearest',
                    });
                  }}
                  className={`tactile shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap ${
                    active
                      ? 'bg-ember-500/20 text-ember-200 border border-ember-500/35'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {canScrollTabsRight && (
            <button
              type="button"
              onClick={() => scrollTabsBy(180)}
              aria-label="Scroll tabs right"
              className="absolute right-1.5 z-10 w-7 h-7 rounded-lg bg-surface-900/95 hover:bg-surface-800 border border-white/15 text-zinc-200 hover:text-white flex items-center justify-center shadow-lg transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {tab === 'general' && (
            <>
              {/* Seek step */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <FastForward className="w-4 h-4 text-ember-400" />
                  Skip Forward / Backward Interval
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {SEEK_PRESETS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setSeekSeconds(sec)}
                      className={`tactile px-3 py-1.5 rounded-xl text-xs font-medium border tabular-nums ${
                        seekSeconds === sec
                          ? 'bg-ember-500/20 border-ember-500 text-ember-200'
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
                      className="w-16 px-2 py-1 rounded-lg bg-surface-850 border border-white/10 text-xs text-white text-center font-mono tabular-nums focus:outline-none focus:border-ember-500"
                    />
                    <span className="text-xs text-zinc-500">sec</span>
                  </div>
                </div>
              </div>

              {/* Intro & Outro skip */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Sparkles className="w-4 h-4 text-ember-400" />
                  Intro Skip Behavior
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'auto', label: 'Auto-Skip', desc: 'Skips automatically + undo' },
                      { id: 'button', label: 'Skip Button', desc: 'Floating skip pill' },
                      { id: 'off', label: 'Off', desc: 'Do not skip' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setIntroSkipMode(opt.id)}
                      className={`tactile p-3 rounded-xl border text-left ${
                        introSkipMode === opt.id
                          ? 'bg-ember-500/15 border-ember-500 text-ember-200'
                          : 'bg-surface-850 border-white/[0.08] text-zinc-400 hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-surface-850/80 border border-white/[0.07] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">Outro / Credits Skip</div>
                    <div className="text-[11px] text-zinc-400">When outro marker is reached</div>
                  </div>
                  <select
                    value={outroSkipMode}
                    onChange={(e) => setOutroSkipMode(e.target.value as any)}
                    className="px-2.5 py-1.5 rounded-lg bg-surface-900 border border-white/10 text-xs text-white focus:outline-none focus:border-ember-500"
                  >
                    <option value="button">Show Button</option>
                    <option value="auto">Auto Next Ep</option>
                    <option value="off">Off</option>
                  </select>
                </div>

                <div className="p-3.5 rounded-xl bg-surface-850/80 border border-white/[0.07] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">Intro Scan Window</div>
                    <div className="text-[11px] text-zinc-400">Scanned from episode start</div>
                  </div>
                  <select
                    value={introScanMaxMinutes}
                    onChange={(e) => setIntroScanMaxMinutes(Number(e.target.value))}
                    className="px-2.5 py-1.5 rounded-lg bg-surface-900 border border-white/10 text-xs text-white focus:outline-none focus:border-ember-500"
                  >
                    <option value={4}>4 min</option>
                    <option value={6}>6 min</option>
                    <option value={8}>8 min</option>
                    <option value={10}>10 min</option>
                  </select>
                </div>
              </div>

              {/* Watermark Default */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Eraser className="w-4 h-4 text-ember-400" />
                  Default Watermark Removal Shader
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'ghost', label: 'Ghost Erase', desc: 'Exact inverse-alpha (invisible)' },
                      { id: 'inpaint', label: 'Cinema Inpaint', desc: '8-dir texture diffusion' },
                      { id: 'patch', label: 'Edge Patch', desc: 'Clone nearby background' },
                      { id: 'blur', label: 'Soft Blur', desc: 'Smooth Gaussian blend' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setWatermarkDefaultMode(m.id)}
                      className={`tactile p-3 rounded-xl border text-left ${
                        watermarkDefaultMode === m.id
                          ? 'bg-ember-500/15 border-ember-500 text-ember-200'
                          : 'bg-surface-850 border-white/[0.08] text-zinc-400 hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-semibold">{m.label}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Auto play next & Up Next countdown */}
              <div className="p-3.5 rounded-xl bg-surface-850/80 border border-white/[0.07] space-y-3">
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <div className="text-sm font-medium text-zinc-100">
                      Auto-Play Next Episode & Up-Next Overlay
                    </div>
                    <div className="text-xs text-zinc-400">
                      Displays a sleek countdown preview card before advancing to the next episode
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoPlayNext}
                    onChange={(e) => setAutoPlayNext(e.target.checked)}
                    className="w-4 h-4 accent-ember-500 cursor-pointer"
                  />
                </label>

                {autoPlayNext && (
                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-xs">
                    <span className="text-zinc-400">Up-Next Countdown Duration</span>
                    <select
                      value={upNextCountdownSeconds}
                      onChange={(e) => setUpNextCountdownSeconds(Number(e.target.value))}
                      className="px-2.5 py-1 rounded-lg bg-surface-900 border border-white/10 text-zinc-200"
                    >
                      <option value={5}>5 seconds</option>
                      <option value={10}>10 seconds</option>
                      <option value={15}>15 seconds</option>
                    </select>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'appearance' && (
            <>
              <div className="space-y-2.5">
                <div className="text-sm font-semibold text-zinc-100">Cinema Atmosphere Theme</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {THEME_PRESETS.map((t) => {
                    const active = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTheme(t.id)}
                        className={`tactile p-3.5 rounded-2xl border text-left flex items-center gap-3 ${
                          active
                            ? 'bg-ember-500/15 border-ember-500'
                            : 'bg-surface-850/80 border-white/[0.08] hover:border-white/20'
                        }`}
                      >
                        <div
                          className="w-10 h-10 rounded-xl shrink-0 border border-white/15 flex items-center justify-center"
                          style={{ backgroundColor: t.bg }}
                        >
                          <span
                            className="w-4 h-4 rounded-full"
                            style={{
                              backgroundColor: t.swatch,
                              boxShadow: `0 0 14px ${t.swatch}`,
                            }}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                            {t.name}
                            {active && <Check className="w-3.5 h-3.5 text-ember-400" />}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate mt-0.5">{t.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between p-4 rounded-2xl bg-surface-850/80 border border-white/[0.07] cursor-pointer">
                <div>
                  <div className="text-sm font-medium text-zinc-100">
                    Real-Time Ambilight Cinema Glow
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Samples edge colors from playing video to project a warm theater aura behind the frame
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ambilightEnabled}
                  onChange={(e) => setAmbilightEnabled(e.target.checked)}
                  className="w-4 h-4 accent-ember-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between p-4 rounded-2xl bg-surface-850/80 border border-white/[0.07] cursor-pointer">
                <div>
                  <div className="text-sm font-medium text-zinc-100">
                    Live Timeline Scrubbing Previews
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Shows instant thumbnail frames when hovering across the player timeline
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={showHoverThumbnails}
                  onChange={(e) => setShowHoverThumbnails(e.target.checked)}
                  className="w-4 h-4 accent-ember-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between p-4 rounded-2xl bg-surface-850/80 border border-white/[0.07] cursor-pointer">
                <div className="flex items-center gap-3">
                  <Gamepad2 className="w-4 h-4 text-ember-400 shrink-0" />
                  <div>
                    <div className="text-sm font-medium text-zinc-100">
                      Automatic Gamepad / 10-Foot TV Mode
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      Control Library &amp; Player with Xbox / PlayStation controllers automatically
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={gamepadModeEnabled}
                  onChange={(e) => setGamepadModeEnabled(e.target.checked)}
                  className="w-4 h-4 accent-ember-500 cursor-pointer"
                />
              </label>
            </>
          )}

          {tab === 'subtitles' && (
            <>
              {/* Native libass .ASS/.SSA Typesetting Toggle */}
              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-surface-850/80 border border-ember-500/25 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-white">
                    Native .ASS / .SSA Typesetting Engine (libass WASM)
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    Renders exact fansub fonts, translated street signs &amp; karaoke OP lyrics
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={nativeAssEnabled}
                  onChange={(e) => setNativeAssEnabled(e.target.checked)}
                  className="w-4 h-4 accent-ember-500 cursor-pointer"
                />
              </label>

              {/* Optional OpenSubtitles API Key */}
              <div className="p-3.5 rounded-2xl bg-surface-850/80 border border-white/[0.07] space-y-2">
                <div className="text-xs font-semibold text-zinc-200">
                  OpenSubtitles.com API Key (Optional Boost)
                </div>
                <p className="text-[11px] text-zinc-400">
                  Built-in keyless search works out of the box; adding a free OpenSubtitles API key
                  unlocks higher daily limits &amp; v1 exact hash matching.
                </p>
                <input
                  type="password"
                  value={openSubApiKey}
                  onChange={(e) => setOpenSubApiKey(e.target.value)}
                  placeholder="Optional OpenSubtitles API key..."
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
                />
              </div>

              {/* Live Subtitle Preview Canvas */}
              <div className="relative h-32 rounded-2xl bg-gradient-to-br from-surface-800 via-zinc-900 to-black border border-white/10 overflow-hidden flex items-end justify-center p-4">
                <div className="absolute top-2.5 left-3 text-[10px] uppercase tracking-wider text-zinc-500">
                  Live Subtitle Preview
                </div>
                <span
                  style={{
                    fontSize: `${(subStyle.fontSize / 100) * 16}px`,
                    color: subStyle.color,
                    backgroundColor: `rgba(9, 8, 10, ${subStyle.bgOpacity})`,
                    fontFamily: previewFontCss,
                    fontWeight: subStyle.fontFamily === 'bold' ? 700 : 500,
                    textShadow: '0 2px 6px rgba(0,0,0,0.95)',
                  }}
                  className="px-3 py-1 rounded-lg text-center max-w-[90%]"
                >
                  "Throughout heaven and earth, I alone am the honored one."
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 font-medium">Font Size</span>
                    <span className="font-mono tabular-nums text-ember-300">
                      {subStyle.fontSize}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={75}
                    max={175}
                    step={5}
                    value={subStyle.fontSize}
                    onChange={(e) =>
                      setSubStyle((s) => ({ ...s, fontSize: Number(e.target.value) }))
                    }
                    className="ember-slider w-full"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 font-medium">Backdrop Opacity</span>
                    <span className="font-mono tabular-nums text-ember-300">
                      {Math.round(subStyle.bgOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.95}
                    step={0.05}
                    value={subStyle.bgOpacity}
                    onChange={(e) =>
                      setSubStyle((s) => ({ ...s, bgOpacity: Number(e.target.value) }))
                    }
                    className="ember-slider w-full"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Text Color</div>
                <div className="flex items-center gap-2 flex-wrap">
                  {SUB_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setSubStyle((s) => ({ ...s, color: c.value }))}
                      className={`tactile inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs border ${
                        subStyle.color === c.value
                          ? 'bg-ember-500/15 border-ember-500 text-white'
                          : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-black/40"
                        style={{ backgroundColor: c.value }}
                      />
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-zinc-300">Typeface</div>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'sans', label: 'Clean Sans' },
                      { id: 'bold', label: 'Cinema Bold' },
                      { id: 'serif', label: 'Classic Serif' },
                      { id: 'mono', label: 'Mono' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSubStyle((s) => ({ ...s, fontFamily: f.id }))}
                      className={`tactile py-2 rounded-xl text-xs font-medium border ${
                        subStyle.fontFamily === f.id
                          ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                          : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'trackers' && (
            <div className="space-y-4">
              <label className="flex items-center justify-between p-4 rounded-2xl bg-surface-850/80 border border-white/[0.08] cursor-pointer">
                <div>
                  <div className="text-sm font-semibold text-white">
                    Auto-Scrobble Completed Episodes (at 85%)
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Automatically updates your AniList &amp; MyAnimeList progress when you finish an episode
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoScrobble}
                  onChange={(e) => setAutoScrobble(e.target.checked)}
                  className="w-4 h-4 accent-ember-500 cursor-pointer"
                />
              </label>

              {/* AniList Card */}
              <div className="p-4 rounded-2xl bg-surface-850/80 border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white flex items-center gap-2">
                      AniList
                      {connectedAnilist && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                          Connected: {connectedAnilist}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Sync episode count, status, and ratings automatically via AniList GraphQL.
                    </p>
                  </div>
                  {connectedAnilist ? (
                    <button
                      type="button"
                      onClick={() => handleDisconnectTracker('anilist')}
                      className="tactile px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/30 border border-red-500/35 text-red-200 text-xs"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        window.emberAPI.openExternalUrl('https://anilist.co/settings/developer')
                      }
                      className="tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-[11px]"
                    >
                      <ExternalLink className="w-3 h-3" /> Get Token
                    </button>
                  )}
                </div>
                {!connectedAnilist && (
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={anilistTokenInput}
                      onChange={(e) => setAnilistTokenInput(e.target.value)}
                      placeholder="Paste AniList OAuth Access Token..."
                      className="flex-1 px-3 py-2 rounded-xl bg-surface-950 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
                    />
                    <button
                      type="button"
                      disabled={trackerBusy || !anilistTokenInput.trim()}
                      onClick={handleConnectAnilist}
                      className="cinema-btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-40"
                    >
                      Connect
                    </button>
                  </div>
                )}
              </div>

              {/* MyAnimeList Card */}
              <div className="p-4 rounded-2xl bg-surface-850/80 border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white flex items-center gap-2">
                      MyAnimeList (MAL)
                      {connectedMal && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                          Connected: {connectedMal}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      2-way episode &amp; score sync via MyAnimeList API v2.
                    </p>
                  </div>
                  {connectedMal ? (
                    <button
                      type="button"
                      onClick={() => handleDisconnectTracker('mal')}
                      className="tactile px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/30 border border-red-500/35 text-red-200 text-xs"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        window.emberAPI.openExternalUrl('https://myanimelist.net/apiconfig')
                      }
                      className="tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-[11px]"
                    >
                      <ExternalLink className="w-3 h-3" /> MAL API
                    </button>
                  )}
                </div>
                {!connectedMal && (
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={malTokenInput}
                      onChange={(e) => setMalTokenInput(e.target.value)}
                      placeholder="Paste MyAnimeList OAuth2 Access Token..."
                      className="flex-1 px-3 py-2 rounded-xl bg-surface-950 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
                    />
                    <button
                      type="button"
                      disabled={trackerBusy || !malTokenInput.trim()}
                      onClick={handleConnectMal}
                      className="cinema-btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-40"
                    >
                      Connect
                    </button>
                  </div>
                )}
              </div>

              {trackerStatusMsg && (
                <div className="text-xs text-ember-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  {trackerStatusMsg}
                </div>
              )}
            </div>
          )}

          {tab === 'system' && (
            <>
              {/* App Updates */}
              <div className="p-4 rounded-2xl bg-surface-850/80 border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-white">Ember Player Updates</div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      Installed version:{' '}
                      <span className="text-ember-400 font-mono">v{appVersion}</span>
                    </div>
                  </div>

                  {updateInfo?.hasUpdate ? (
                    <button
                      type="button"
                      onClick={onInstallUpdate}
                      disabled={isUpdating}
                      className="cinema-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl disabled:opacity-50 disabled:pointer-events-none text-white text-xs font-semibold"
                    >
                      {isUpdating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <DownloadCloud className="w-3.5 h-3.5" />
                      )}
                      {isUpdating
                        ? updateInfo.updateMode === 'hot-delta'
                          ? 'Patching...'
                          : 'Downloading...'
                        : updateInfo.updateMode === 'hot-delta'
                        ? `Instant Patch v${updateInfo.latestVersion}`
                        : `Install v${updateInfo.latestVersion}`}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCheck}
                      disabled={checkingUpdate}
                      className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200 disabled:opacity-50"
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

              {/* Persistent Library Metadata Backup */}
              <div className="p-4 rounded-2xl bg-surface-850/80 border border-white/[0.08] space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Database className="w-4 h-4 text-ember-400" />
                  Library Metadata Protection
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Your library, watch progress, bookmarks, intros, and watermark regions are
                  automatically mirrored to{' '}
                  <span className="font-mono text-zinc-300">~/.ember-player/library.json</span> so
                  app updates never erase your data.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200"
                  >
                    <Download className="w-3.5 h-3.5 text-ember-400" />
                    Export Backup (.json)
                  </button>
                  <button
                    type="button"
                    onClick={handleImportBackup}
                    className="tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 border border-white/10 text-xs text-zinc-200"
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
            </>
          )}

          {tab === 'shortcuts' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {[
                ['Space / K', 'Play / Pause'],
                ['Hold Space / Click', '2× Fast Forward while held'],
                ['Enter', 'Skip Intro / Outro (when active)'],
                ['PageUp / PageDown', 'Previous / Next Chapter'],
                ['← / →', `Seek ±${seekSeconds}s (Shift ±5s)`],
                [', / .', 'Frame Step Back / Forward'],
                ['↑ / ↓', 'Volume ±5% (up to 200%)'],
                ['[ / ] / \\', 'Playback Speed - / + / 1x'],
                ['N / P', 'Next / Previous Episode'],
                ['F', 'Toggle Fullscreen'],
                ['M', 'Mute / Unmute'],
                ['S', 'Save Full-Res Screenshot'],
                ['L', 'Cycle A–B Loop (A → B → Off)'],
                ['B', 'Pin Scene Bookmark'],
                ['Z / X', 'Subtitle Delay -100ms / +100ms'],
                ['W', 'Toggle Watermark Shield'],
                ['T / I', 'Always-on-Top / PiP'],
                ['Tab', 'Toggle Technical Stats HUD'],
                ['Ctrl + F', 'Search Spoken Dialogue ("Find That Line")'],
                ['Ctrl + K', 'Open Command Palette'],
              ].map(([key, label]) => (
                <div
                  key={key}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-surface-850/80 border border-white/[0.06]"
                >
                  <span className="text-zinc-300">{label}</span>
                  <kbd className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white/[0.08] text-ember-300 border border-white/10">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-white/[0.07] bg-surface-950/50">
          <button
            type="button"
            onClick={onClose}
            className="tactile px-4 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="cinema-btn-primary px-5 py-2 rounded-xl text-white text-xs font-semibold"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
