import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gamepad2, Upload } from 'lucide-react';
import {
  AppSettings,
  Episode,
  Series,
  SeriesFileHealth,
  TaskProgress,
  ThemePreset,
  UpdateInfo,
  WatchHistoryDay,
  WatermarkRegion,
} from './types';
import { TitleBar } from './components/TitleBar';
import { NavSection, Sidebar } from './components/Sidebar';
import { LibraryView } from './components/LibraryView';
import { SeriesDetailView } from './components/SeriesDetailView';
import { PlayerView } from './components/PlayerView';
import { AddSeriesModal, SelectedFileItem } from './components/AddSeriesModal';
import { SettingsModal } from './components/SettingsModal';
import { SeriesSettingsModal } from './components/SeriesSettingsModal';
import { CommandPalette } from './components/CommandPalette';
import { BookmarksView } from './components/BookmarksView';
import { StatsView } from './components/StatsView';
import { TaskDetailsModal } from './components/TaskDetailsModal';
import { PhoneRemoteModal } from './components/PhoneRemoteModal';
import { useGamepadNav } from './hooks/useGamepadNav';

type ViewState =
  | { kind: 'nav'; section: NavSection }
  | { kind: 'series'; seriesId: string }
  | { kind: 'player'; seriesId: string; episodeId: string; startAt?: number }
  | { kind: 'standalone'; series: Series; episode: Episode };

const FALLBACK_SETTINGS: AppSettings = {
  seekSeconds: 10,
  introSkipMode: 'auto',
  outroSkipMode: 'button',
  autoPlayNext: true,
  upNextCountdownSeconds: 10,
  defaultVolume: 0.9,
  watermarkDefaultMode: 'ghost',
  introScanMaxMinutes: 6,
  theme: 'ember',
  ambilightEnabled: true,
  showHoverThumbnails: true,
  subtitleStyle: {
    fontSize: 105,
    color: '#ffffff',
    bgOpacity: 0.72,
    fontFamily: 'sans',
    bottomOffset: 7,
  },
  audioPreset: 'flat',
  audioEq: [0, 0, 0, 0, 0, 0],
  dialogueBoost: false,
  videoPreset: 'original',
  videoFilters: {
    brightness: 100,
    contrast: 100,
    saturate: 100,
    hue: 0,
    warmth: 0,
    sharpen: 0,
  },
  anime4kMode: 'off',
  anime4kSplitCompare: false,
  nativeAssEnabled: true,
  gamepadModeEnabled: true,
};

export const App: React.FC = () => {
  const [serverPort, setServerPort] = useState(0);
  const [appVersion, setAppVersion] = useState('2.6.1');
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryDay[]>([]);
  const [fileHealth, setFileHealth] = useState<Record<string, SeriesFileHealth>>({});
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [view, setView] = useState<ViewState>({ kind: 'nav', section: 'home' });
  const [activePlayback, setActivePlayback] = useState<
    | { kind: 'player'; seriesId: string; episodeId: string; startAt?: number }
    | { kind: 'standalone'; series: Series; episode: Episode }
    | null
  >(null);
  const [isMiniPlayer, setIsMiniPlayer] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [showAddModal, setShowAddModal] = useState(false);
  const [dropPrefill, setDropPrefill] = useState<{
    title?: string;
    files?: SelectedFileItem[];
    rootFolder?: string;
  } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showPhoneRemote, setShowPhoneRemote] = useState(false);
  const [remoteEnabled, setRemoteEnabled] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [settingsSeriesId, setSettingsSeriesId] = useState<string | null>(null);

  const [activeTask, setActiveTask] = useState<TaskProgress | null>(null);
  const [lastTaskSnapshot, setLastTaskSnapshot] = useState<TaskProgress | null>(null);
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [isScanningIntros, setIsScanningIntros] = useState(false);
  const cleanLockRef = useRef(false);
  const introLockRef = useRef(false);

  const [toast, setToast] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [wmEditMode, setWmEditMode] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const updateLockRef = useRef(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [dragOverApp, setDragOverApp] = useState(false);
  const argonPlayerHandlerRef = useRef<
    | ((
        action: string,
        payload: Record<string, unknown>
      ) => Promise<{
        ok: boolean;
        message?: string;
        data?: Record<string, unknown>;
        error?: string;
        statusCode?: number;
      }>)
    | null
  >(null);
  const [playerLiveState, setPlayerLiveState] = useState<{
    playing: boolean;
    currentTime: number;
    duration: number;
    volume: number;
    muted: boolean;
    playbackRate: number;
    isFullscreen: boolean;
    hasIntro: boolean;
    hasOutro?: boolean;
    aspectMode?: string;
    videoZoom?: number;
    flipH?: boolean;
    rotateDeg?: number;
    loopA?: number | null;
    loopB?: number | null;
    sleepTimerEndsAt?: number | null;
    sleepOnEpEnd?: boolean;
    selectedAudioTrack?: number;
    selectedSubTrack?: number | 'external' | -1;
    externalSubPath?: string | null;
    subDelayMs?: number;
    audioPreset?: string;
    videoPreset?: string;
    activePanel?: string | null;
    showStatsHud?: boolean;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4200);
  }, []);

  // Apply live Cinema Theme & Subtitle Studio CSS variables to document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme || 'ember');
    const sub = settings.subtitleStyle || FALLBACK_SETTINGS.subtitleStyle;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--sub-size', `${(sub.fontSize / 100) * 1.05}em`);
    rootStyle.setProperty('--sub-color', sub.color || '#ffffff');
    rootStyle.setProperty('--sub-bg', `rgba(9, 8, 10, ${sub.bgOpacity ?? 0.72})`);
    rootStyle.setProperty(
      '--sub-font',
      sub.fontFamily === 'serif'
        ? 'Georgia, serif'
        : sub.fontFamily === 'mono'
        ? '"JetBrains Mono", monospace'
        : '"Plus Jakarta Sans", "Segoe UI", sans-serif'
    );
    rootStyle.setProperty('--sub-weight', sub.fontFamily === 'bold' ? '700' : '500');
  }, [settings.theme, settings.subtitleStyle]);

  const refreshFileHealth = useCallback(async () => {
    try {
      const health = await window.emberAPI.checkLibraryHealth();
      setFileHealth(health);
    } catch {
      // ignore
    }
  }, []);

  const reloadLibrary = useCallback(async () => {
    const [lib, health] = await Promise.all([
      window.emberAPI.getLibrary(),
      window.emberAPI.checkLibraryHealth(),
    ]);
    setSeriesList(lib.series);
    setSettings(lib.settings);
    setWatchHistory(lib.watchHistory || []);
    setFileHealth(health);
  }, []);

  useEffect(() => {
    Promise.all([
      window.emberAPI.getServerPort(),
      window.emberAPI.getLibrary(),
      window.emberAPI.getAppVersion(),
      window.emberAPI.checkLibraryHealth(),
      window.emberAPI.isAlwaysOnTop(),
      window.emberAPI.getPhoneRemoteStatus().catch(() => null),
    ]).then(([port, lib, ver, health, pin, remoteStatus]) => {
      setServerPort(port);
      setSeriesList(lib.series);
      setSettings(lib.settings);
      setWatchHistory(lib.watchHistory || []);
      setAppVersion(ver);
      setFileHealth(health);
      setAlwaysOnTop(pin);
      if (remoteStatus) setRemoteEnabled(Boolean(remoteStatus.enabled));
      window.emberAPI.argonNotifyReady();
    });

    const unsubArgonLib = window.emberAPI.onArgonLibraryChanged(() => {
      reloadLibrary().catch(() => {});
    });

    const handleWindowFocus = () => {
      refreshFileHealth();
    };
    window.addEventListener('focus', handleWindowFocus);

    // Global Ctrl+K Command Palette & Ctrl+O Quick Play File
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);

    const unsubProgress = window.emberAPI.onTaskProgress((progress) => {
      setActiveTask(progress);
      setLastTaskSnapshot(progress);
      if (progress.type === 'update-download' && progress.status === 'running') {
        setIsUpdating(true);
      }
      if (progress.status === 'done') {
        if (progress.type === 'update-download') {
          updateLockRef.current = false;
          setIsUpdating(false);
        }
        showToast(progress.message);
        window.setTimeout(() => {
          setActiveTask((cur) => (cur?.taskId === progress.taskId ? null : cur));
        }, 1200);
      } else if (progress.status === 'error') {
        if (progress.type === 'update-download') {
          updateLockRef.current = false;
          setIsUpdating(false);
        }
        showToast(`Error: ${progress.message}`);
        window.setTimeout(() => {
          setActiveTask((cur) => (cur?.taskId === progress.taskId ? null : cur));
        }, 2500);
      }
    });

    const unsubFs = window.emberAPI.onFullscreenChange((fs) => {
      setIsFullscreen(fs);
    });

    const updateTimer = window.setTimeout(() => {
      window.emberAPI
        .checkForUpdates()
        .then((info) => {
          setUpdateInfo(info);
          if (info.hasUpdate) {
            showToast(
              info.updateMode === 'hot-delta'
                ? `Instant patch v${info.latestVersion} is ready!`
                : `Ember Player v${info.latestVersion} is available!`
            );
          }
        })
        .catch(() => {});
    }, 3000);

    // Auto-detect newly dropped episodes in linked series folders + instant blueprint intro check
    const autoSyncTimer = window.setTimeout(() => {
      window.emberAPI
        .autoSyncAllFolders()
        .then((res) => {
          if (res && res.totalAdded > 0) {
            reloadLibrary().catch(() => {});
            const introNote =
              res.totalIntrosDetected > 0
                ? ` (${res.totalIntrosDetected} intro${res.totalIntrosDetected > 1 ? 's' : ''} auto-detected)`
                : '';
            showToast(
              `Found ${res.totalAdded} new episode${res.totalAdded > 1 ? 's' : ''}${introNote}`
            );
          }
        })
        .catch(() => {});
    }, 2200);

    return () => {
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('keydown', handleGlobalKeyDown);
      unsubProgress();
      unsubFs();
      unsubArgonLib();
      window.clearTimeout(updateTimer);
      window.clearTimeout(autoSyncTimer);
    };
  }, [refreshFileHealth, reloadLibrary, showToast]);

  const replaceSeriesInState = useCallback((updated: Series) => {
    setSeriesList((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((s) => (s.id === updated.id ? updated : s));
    });
  }, []);

  const handleToggleAlwaysOnTop = useCallback(async () => {
    const next = await window.emberAPI.setAlwaysOnTop(!alwaysOnTop);
    setAlwaysOnTop(next);
  }, [alwaysOnTop]);

  const handleSaveSettings = useCallback(
    async (partial: Partial<AppSettings>, quiet = false) => {
      const updated = await window.emberAPI.updateSettings(partial);
      setSettings(updated);
      if (!quiet) showToast('Settings saved');
    },
    [showToast]
  );

  const handleChangeTheme = useCallback(
    (theme: ThemePreset) => {
      handleSaveSettings({ theme }, true);
    },
    [handleSaveSettings]
  );

  const handleCheckUpdates = async (): Promise<UpdateInfo | null> => {
    try {
      const info = await window.emberAPI.checkForUpdates();
      setUpdateInfo(info);
      return info;
    } catch {
      return null;
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo || (!updateInfo.downloadUrl && !updateInfo.patchUrl) || updateLockRef.current) {
      return;
    }
    updateLockRef.current = true;
    setIsUpdating(true);
    const mode = updateInfo.updateMode || 'full-installer';
    const initialTask: TaskProgress = {
      taskId: `update-${Date.now()}`,
      type: 'update-download',
      status: 'running',
      progress: 1,
      message:
        mode === 'hot-delta'
          ? `Fetching instant patch v${updateInfo.latestVersion}...`
          : `Connecting to GitHub Release v${updateInfo.latestVersion}...`,
      updateDetails: {
        currentVersion: appVersion,
        latestVersion: updateInfo.latestVersion,
        assetName: updateInfo.assetName || 'EmberPlayer-setup.exe',
        updateMode: mode,
        bytesDone: 0,
        totalBytes: updateInfo.patchSizeBytes || 0,
        speedBytesPerSec: 0,
        etaSeconds: null,
        changedFilesCount: updateInfo.changedFilesCount,
        changedBytes: updateInfo.changedBytes,
        stage: 'connecting',
        releaseNotes: updateInfo.releaseNotes,
        startedAt: Date.now(),
      },
    };
    setActiveTask(initialTask);
    setLastTaskSnapshot(initialTask);
    setShowSettings(false);
    setShowTaskModal(true);
    try {
      await window.emberAPI.downloadAndInstallUpdate(
        updateInfo.downloadUrl || '',
        updateInfo.assetName,
        updateInfo.latestVersion,
        updateInfo.releaseNotes,
        mode,
        updateInfo.patchUrl,
        updateInfo.manifestUrl
      );
    } catch (err: any) {
      updateLockRef.current = false;
      setIsUpdating(false);
      showToast(`Update failed: ${err?.message || 'Could not download'}`);
    }
  };

  const openEpisodePlayer = useCallback(
    (seriesId: string, episodeId: string, startAt?: number) => {
      setWmEditMode(false);
      setIsMiniPlayer(false);
      setActivePlayback({ kind: 'player', seriesId, episodeId, startAt });
      setView({ kind: 'series', seriesId });
    },
    []
  );

  const launchStandaloneVideo = useCallback(
    async (filePath: string) => {
      const fileName = filePath.split(/[\\/]/).pop() || 'Video';
      const cleanTitle = fileName.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim();
      const ep: Episode = {
        id: `standalone-${Date.now()}`,
        title: cleanTitle,
        filePath,
        episodeNumber: 1,
        duration: 0,
        width: 1280,
        height: 720,
        lastPosition: 0,
        watched: false,
      };
      const fakeSeries: Series = {
        id: 'standalone',
        title: 'Quick Play',
        type: 'series',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        episodes: [ep],
        watermarks: [],
        watermarkRemovalEnabled: true,
        watermarkMode: settings.watermarkDefaultMode,
      };
      setWmEditMode(false);
      setIsMiniPlayer(false);
      setActivePlayback({ kind: 'standalone', series: fakeSeries, episode: ep });
    },
    [settings.watermarkDefaultMode]
  );

  const handleQuickPlayFile = useCallback(async () => {
    const picked = await window.emberAPI.pickVideoFiles();
    if (picked.filePaths.length === 0) return;
    if (picked.filePaths.length === 1) {
      await launchStandaloneVideo(picked.filePaths[0]);
    } else {
      setDropPrefill({
        title: picked.suggestedName,
        files: picked.filePaths.map((fp) => ({ filePath: fp })),
      });
      setShowAddModal(true);
    }
  }, [launchStandaloneVideo]);

  // Drag & Drop anywhere on the window (folders, videos, or custom cover images!)
  const handleAppDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverApp(false);
    if (view.kind === 'player' || view.kind === 'standalone') return;

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const paths = files
      .map((f) => window.emberAPI.getPathForFile(f))
      .filter(Boolean);
    if (paths.length === 0) return;

    const first = await window.emberAPI.scanDroppedPath(paths[0]);
    if (first.kind === 'folder' && first.folderScan) {
      if (first.folderScan.files.length === 0) {
        showToast('No video files found in dropped folder.');
        return;
      }
      setDropPrefill({
        title: first.folderScan.suggestedName,
        files: first.folderScan.files,
        rootFolder: first.folderScan.folderPath,
      });
      setShowAddModal(true);
    } else if (first.kind === 'video') {
      if (paths.length === 1) {
        await launchStandaloneVideo(paths[0]);
      } else {
        setDropPrefill({
          title: first.suggestedName || 'New Series',
          files: paths.map((fp) => ({ filePath: fp })),
        });
        setShowAddModal(true);
      }
    } else if (first.kind === 'image' && view.kind === 'series') {
      const updated = await window.emberAPI.updateSeriesMetadata(view.seriesId, {
        customCoverPath: first.filePath,
      });
      if (updated) {
        replaceSeriesInState(updated);
        showToast('Custom cover art updated!');
      }
    }
  };

  const handleCreateSeries = async (payload: {
    title: string;
    type: 'anime' | 'series';
    files: SelectedFileItem[];
    rootFolder?: string;
    autoScanIntros: boolean;
  }) => {
    const created = await window.emberAPI.createSeries({
      title: payload.title,
      type: payload.type,
      files: payload.files,
      rootFolder: payload.rootFolder,
    });
    replaceSeriesInState(created);
    await refreshFileHealth();
    setView({ kind: 'series', seriesId: created.id });

    if (payload.autoScanIntros && created.episodes.length >= 2) {
      handleScanIntros(created.id);
    }
  };

  const handleDeleteSeries = async (seriesId: string) => {
    await window.emberAPI.deleteSeries(seriesId);
    setSeriesList((prev) => prev.filter((s) => s.id !== seriesId));
    if (view.kind === 'series' && view.seriesId === seriesId) {
      setView({ kind: 'nav', section: 'home' });
    }
    if (activePlayback?.kind === 'player' && activePlayback.seriesId === seriesId) {
      setActivePlayback(null);
      setIsMiniPlayer(false);
    }
    await refreshFileHealth();
  };

  const handleUpdateSeriesMeta = async (
    seriesId: string,
    patch: {
      title?: string;
      type?: 'anime' | 'series';
      favorite?: boolean;
      rating?: number;
      tags?: string[];
      notes?: string;
      customCoverPath?: string | null;
      skipFillers?: boolean;
      spoilerShield?: boolean;
    }
  ) => {
    const updated = await window.emberAPI.updateSeriesMetadata(seriesId, patch);
    if (updated) {
      replaceSeriesInState(updated);
    }
  };

  const handleSetEpisodeWatched = async (
    seriesId: string,
    episodeId: string,
    watched: boolean
  ) => {
    const updated = await window.emberAPI.setEpisodeWatched(seriesId, episodeId, watched);
    if (updated) replaceSeriesInState(updated);
  };

  const handleSetSeriesWatched = async (
    seriesId: string,
    watched: boolean,
    season?: string
  ) => {
    const updated = await window.emberAPI.setSeriesWatched(seriesId, watched, season);
    if (updated) {
      replaceSeriesInState(updated);
      showToast(watched ? 'Marked episodes watched' : 'Marked episodes unwatched');
    }
  };

  const handleDeleteBookmark = async (
    seriesId: string,
    episodeId: string,
    bookmarkId: string
  ) => {
    const updated = await window.emberAPI.removeBookmark(seriesId, episodeId, bookmarkId);
    if (updated) {
      replaceSeriesInState(updated);
      showToast('Bookmark removed');
    }
  };

  const handleRelocateSeries = async (seriesId: string, includeNewFiles = true) => {
    const res = await window.emberAPI.relocateSeries(seriesId, includeNewFiles);
    if (!res) return;
    replaceSeriesInState(res.series);
    await refreshFileHealth();
    const parts = [`Relocated ${res.relocatedCount} files`];
    if (res.addedCount > 0) parts.push(`added ${res.addedCount} new`);
    if (res.stillMissingCount > 0) parts.push(`${res.stillMissingCount} still missing`);
    showToast(parts.join(' • '));
  };

  const handleRescanFolder = async (seriesId: string) => {
    const res = await window.emberAPI.rescanSeriesFolder(seriesId);
    if (!res) {
      showToast('Folder not found — use Relocate Folder instead');
      return;
    }
    replaceSeriesInState(res.series);
    await refreshFileHealth();
    const introNote =
      res.introsDetected && res.introsDetected > 0
        ? ` (${res.introsDetected} intro${res.introsDetected > 1 ? 's' : ''} auto-detected)`
        : '';
    showToast(
      res.addedCount > 0
        ? `Added ${res.addedCount} new episode${res.addedCount > 1 ? 's' : ''}${introNote}`
        : 'Folder is up to date — no new videos found'
    );
  };

  const handleRemoveMissing = async (seriesId: string, episodeIds: string[]) => {
    const updated = await window.emberAPI.removeMissingEpisodes(seriesId, episodeIds);
    if (updated) {
      replaceSeriesInState(updated);
      await refreshFileHealth();
      showToast(`Removed ${episodeIds.length} missing episode${episodeIds.length > 1 ? 's' : ''}`);
    }
  };

  const handleAddEpisodes = async (seriesId: string) => {
    const picked = await window.emberAPI.pickVideoFiles();
    if (picked.filePaths.length === 0) return;
    const updated = await window.emberAPI.addEpisodes(seriesId, picked.filePaths);
    if (updated) {
      replaceSeriesInState(updated);
      await refreshFileHealth();
    }
  };

  const handleAddFolder = async (seriesId: string) => {
    const scan = await window.emberAPI.pickFolder();
    if (!scan || scan.files.length === 0) return;
    const updated = await window.emberAPI.addEpisodes(
      seriesId,
      undefined,
      scan.files,
      scan.folderPath
    );
    if (updated) {
      replaceSeriesInState(updated);
      await refreshFileHealth();
      showToast(`Imported folder (${scan.files.length} videos)`);
    }
  };

  const handleRemoveEpisode = async (seriesId: string, episodeId: string) => {
    const updated = await window.emberAPI.removeEpisode(seriesId, episodeId);
    if (updated) {
      replaceSeriesInState(updated);
      await refreshFileHealth();
    }
  };

  const handleScanIntros = async (seriesId: string, season?: string) => {
    if (introLockRef.current) {
      showToast('An intro/outro scan is already running.');
      return;
    }
    introLockRef.current = true;
    setIsScanningIntros(true);
    try {
      const updated = await window.emberAPI.scanSeriesIntros(seriesId, season);
      if (updated) replaceSeriesInState(updated);
    } finally {
      introLockRef.current = false;
      setIsScanningIntros(false);
    }
  };

  const handleScanOutros = async (seriesId: string, season?: string) => {
    if (introLockRef.current) {
      showToast('An intro/outro scan is already running.');
      return;
    }
    introLockRef.current = true;
    setIsScanningIntros(true);
    try {
      const updated = await window.emberAPI.scanSeriesOutros(seriesId, season);
      if (updated) replaceSeriesInState(updated);
    } finally {
      introLockRef.current = false;
      setIsScanningIntros(false);
    }
  };

  const handleCancelIntroScan = async () => {
    const stopped = await window.emberAPI.cancelIntroScan();
    if (stopped) showToast('Stopping intro scan...');
  };

  const handleGhostEraseSeries = async (
    seriesId: string,
    regions?: WatermarkRegion[]
  ) => {
    if (cleanLockRef.current) {
      showToast('A watermark calibration or clean job is already running.');
      return;
    }
    cleanLockRef.current = true;
    setIsCleaning(true);
    try {
      const res = await window.emberAPI.ghostEraseSeries(seriesId, regions);
      if (res?.busy) {
        showToast('A watermark job is already running.');
        return;
      }
      if (res?.cancelled) {
        showToast('Ghost Erase cancelled.');
        return;
      }
      if (res?.series) {
        replaceSeriesInState(res.series);
        const sec = ((res.elapsedMs || 0) / 1000).toFixed(1);
        const count = res.count || 0;
        if (count > 0) {
          showToast(
            `Ghost Erase active in ${sec}s (${count} watermark${count > 1 ? 's' : ''} erased across all ${res.series.episodes.length} episodes!)`
          );
        } else {
          showToast(
            'No static corner watermark detected — draw a box in Watermark Studio and click Ghost Erase.'
          );
        }
      }
    } catch (err: any) {
      showToast(`Ghost Erase failed: ${err?.message || 'Error'}`);
    } finally {
      cleanLockRef.current = false;
      setIsCleaning(false);
    }
  };

  const handleCinemaCleanAll = async (
    seriesId: string,
    replaceOriginal = true,
    forceReclean = false
  ) => {
    if (cleanLockRef.current) {
      showToast('Cinema Clean is already running — stop it first or wait for it to finish.');
      return;
    }
    cleanLockRef.current = true;
    setIsCleaning(true);
    try {
      const res = await window.emberAPI.cinemaCleanSeries(
        seriesId,
        replaceOriginal,
        forceReclean
      );
      if (res?.busy) {
        showToast('Cinema Clean is already running.');
        return;
      }
      if (res?.series) {
        replaceSeriesInState(res.series);
        await refreshFileHealth();
      }
    } finally {
      cleanLockRef.current = false;
      setIsCleaning(false);
    }
  };

  const handleCinemaCleanEpisode = async (
    seriesId: string,
    episodeId: string,
    replaceOriginal = true,
    regions?: WatermarkRegion[]
  ) => {
    if (cleanLockRef.current) {
      showToast('Cinema Clean is already running — stop it first or wait for it to finish.');
      return null;
    }
    cleanLockRef.current = true;
    setIsCleaning(true);
    try {
      const res = await window.emberAPI.cinemaCleanEpisode(
        seriesId,
        episodeId,
        replaceOriginal,
        regions
      );
      if (res?.busy) {
        showToast('Cinema Clean is already running.');
        return null;
      }
      if (res?.series) {
        replaceSeriesInState(res.series);
        await refreshFileHealth();
      }
      return res;
    } finally {
      cleanLockRef.current = false;
      setIsCleaning(false);
    }
  };

  const handleCancelActiveTask = async () => {
    const cur = activeTask || lastTaskSnapshot;
    if (cur?.type === 'intro-scan' || cur?.type === 'outro-scan') {
      await handleCancelIntroScan();
    } else if (cur?.type === 'update-download') {
      const cancelled = await window.emberAPI.cancelUpdateDownload();
      if (cancelled) {
        updateLockRef.current = false;
        setIsUpdating(false);
        showToast('Cancelling update download...');
      }
    } else {
      const cancelled = await window.emberAPI.cancelCinemaClean();
      if (cancelled) showToast('Stopping Cinema Clean...');
    }
  };

  const handleQuickPlay = (series: Series) => {
    const missingSet = new Set(fileHealth[series.id]?.missingEpisodeIds || []);
    const lastEp = series.lastWatchedEpisodeId
      ? series.episodes.find((e) => e.id === series.lastWatchedEpisodeId)
      : undefined;
    const targetEp =
      (lastEp && !lastEp.watched && !missingSet.has(lastEp.id) ? lastEp : undefined) ||
      series.episodes.find((e) => !e.watched && !missingSet.has(e.id)) ||
      series.episodes.find((e) => !missingSet.has(e.id)) ||
      series.episodes[0];
    if (targetEp) {
      openEpisodePlayer(series.id, targetEp.id);
    }
  };

  const browsingSeries =
    view.kind === 'series' ? seriesList.find((s) => s.id === view.seriesId) : undefined;

  const playingSeries =
    activePlayback?.kind === 'player'
      ? seriesList.find((s) => s.id === activePlayback.seriesId)
      : activePlayback?.kind === 'standalone'
      ? activePlayback.series
      : undefined;

  const playingEpisode =
    activePlayback?.kind === 'player' && playingSeries
      ? playingSeries.episodes.find((e) => e.id === activePlayback.episodeId)
      : activePlayback?.kind === 'standalone'
      ? activePlayback.episode
      : undefined;

  const activeSeries =
    activePlayback && !isMiniPlayer ? playingSeries : browsingSeries;
  const activeEpisode =
    activePlayback && !isMiniPlayer ? playingEpisode : undefined;

  const settingsSeries = settingsSeriesId
    ? seriesList.find((s) => s.id === settingsSeriesId)
    : undefined;

  const activeEpisodeMissing =
    activePlayback?.kind === 'player' && playingSeries && playingEpisode
      ? Boolean(fileHealth[playingSeries.id]?.missingEpisodeIds.includes(playingEpisode.id))
      : false;

  const sidebarCounts = useMemo(() => {
    const favorites = seriesList.filter((s) => s.favorite).length;
    const bookmarks = seriesList.reduce(
      (acc, s) => acc + s.episodes.reduce((a, e) => a + (e.bookmarks?.length || 0), 0),
      0
    );
    return {
      totalSeries: seriesList.length,
      favorites,
      bookmarks,
    };
  }, [seriesList]);

  const isPlayerFullScreenView = Boolean(activePlayback && !isMiniPlayer);
  const isPlayerView = isPlayerFullScreenView;
  const showSidebar = !isPlayerFullScreenView && !isFullscreen;

  // #16b Automatic 10-Foot Gamepad / Controller TV Mode
  const gamepad = useGamepadNav({
    enabled: settings.gamepadModeEnabled ?? true,
    isPlayerOpen: isPlayerFullScreenView,
  });

  // Report live view & playback state to Argon Bridge in main process
  useEffect(() => {
    const viewPayload: {
      kind: string;
      section?: string;
      seriesId?: string;
      seriesTitle?: string;
      episodeId?: string;
      episodeNumber?: number;
      episodeTitle?: string;
      filePath?: string;
    } = { kind: view.kind };

    if (activePlayback?.kind === 'player' && !isMiniPlayer) {
      viewPayload.kind = 'player';
      viewPayload.seriesId = activePlayback.seriesId;
      viewPayload.seriesTitle = playingSeries?.title;
      viewPayload.episodeId = activePlayback.episodeId;
      viewPayload.episodeNumber = playingEpisode?.episodeNumber;
      viewPayload.episodeTitle = playingEpisode?.title;
      viewPayload.filePath = playingEpisode?.filePath;
    } else if (activePlayback?.kind === 'standalone' && !isMiniPlayer) {
      viewPayload.kind = 'standalone';
      viewPayload.seriesTitle = 'Quick Play';
      viewPayload.episodeTitle = activePlayback.episode.title;
      viewPayload.filePath = activePlayback.episode.filePath;
    } else if (view.kind === 'nav') {
      viewPayload.section = view.section;
    } else if (view.kind === 'series') {
      viewPayload.seriesId = view.seriesId;
      viewPayload.seriesTitle = browsingSeries?.title;
    }

    window.emberAPI.argonReportState({
      view: viewPayload,
      playback: activePlayback ? playerLiveState || undefined : undefined,
    });
  }, [view, activePlayback, isMiniPlayer, browsingSeries, playingSeries, playingEpisode, playerLiveState]);

  // Clear stale playback snapshot when player closes
  useEffect(() => {
    if (!activePlayback) {
      setPlayerLiveState(null);
    }
  }, [activePlayback]);

  // Handle live UI & playback commands dispatched from Argon Bridge
  useEffect(() => {
    return window.emberAPI.onArgonUiCommand(async ({ requestId, action, payload }) => {
      try {
        if (action === 'navigate') {
          setWmEditMode(false);
          if (activePlayback) setIsMiniPlayer(true);
          if (typeof payload.section === 'string') {
            const section = payload.section as NavSection;
            if (section === 'stats') {
              reloadLibrary().catch(() => {});
            }
            setView({ kind: 'nav', section });
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: `Navigated to ${section}.`,
              data: { section },
            });
            return;
          }
          if (typeof payload.seriesId === 'string') {
            setView({ kind: 'series', seriesId: payload.seriesId });
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: `Opened ${String(payload.seriesTitle || 'series')}.`,
              data: { seriesId: payload.seriesId, seriesTitle: payload.seriesTitle },
            });
            return;
          }
          window.emberAPI.argonRespondUiCommand(requestId, {
            ok: false,
            statusCode: 400,
            error: 'Invalid navigate target.',
          });
          return;
        }

        if (action === 'play_series') {
          setWmEditMode(false);
          const seriesId = String(payload.seriesId || '');
          const episodeId = String(payload.episodeId || '');
          const startAt = typeof payload.startAt === 'number' ? payload.startAt : undefined;
          openEpisodePlayer(seriesId, episodeId, startAt);
          window.emberAPI.argonRespondUiCommand(requestId, {
            ok: true,
            message: `Playing ${String(payload.seriesTitle || 'series')} Episode ${String(payload.episodeNumber || '')}.`,
            data: {
              seriesId,
              seriesTitle: payload.seriesTitle,
              episodeId,
              episodeNumber: payload.episodeNumber,
              episodeTitle: payload.episodeTitle,
              startAt: startAt ?? null,
            },
          });
          return;
        }

        if (action === 'play_file') {
          setWmEditMode(false);
          const filePath = String(payload.filePath || '');
          await launchStandaloneVideo(filePath);
          window.emberAPI.argonRespondUiCommand(requestId, {
            ok: true,
            message: `Playing ${filePath.split(/[\\/]/).pop() || 'video file'}.`,
            data: { filePath },
          });
          return;
        }

        if (action === 'window_control') {
          const sub = String(payload.action || '');
          if (sub === 'toggle_sidebar') {
            setSidebarCollapsed((c) => !c);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Toggled sidebar.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'open_settings') {
            setShowSettings(true);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Opened settings.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'close_settings') {
            setShowSettings(false);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Closed settings.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'open_command_palette') {
            setShowCommandPalette(true);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Opened command palette.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'close_command_palette') {
            setShowCommandPalette(false);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Closed command palette.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'open_add_series_modal') {
            setDropPrefill(null);
            setShowAddModal(true);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Opened Add Series modal.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'open_series_settings') {
            setSettingsSeriesId(String(payload.seriesId || ''));
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: `Opened settings for ${String(payload.seriesTitle || 'series')}.`,
              data: { seriesId: payload.seriesId },
            });
            return;
          }
          if (sub === 'close_modals') {
            setShowSettings(false);
            setShowCommandPalette(false);
            setShowAddModal(false);
            setSettingsSeriesId(null);
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Closed all open modals.',
              data: { action: sub },
            });
            return;
          }
          if (sub === 'go_back') {
            setWmEditMode(false);
            setView((cur) => {
              if (cur.kind === 'player') {
                return { kind: 'series', seriesId: cur.seriesId };
              }
              return { kind: 'nav', section: 'home' };
            });
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: true,
              message: 'Navigated back.',
              data: { action: sub },
            });
            return;
          }
          window.emberAPI.argonRespondUiCommand(requestId, {
            ok: false,
            statusCode: 400,
            error: `Unsupported window_control action "${sub}".`,
          });
          return;
        }

        if (
          action === 'playback_control' ||
          action === 'add_bookmark' ||
          action === 'get_player_tracks'
        ) {
          if (!argonPlayerHandlerRef.current) {
            window.emberAPI.argonRespondUiCommand(requestId, {
              ok: false,
              statusCode: 400,
              error: 'No video is currently open in the player.',
            });
            return;
          }
          const result = await argonPlayerHandlerRef.current(action, payload);
          window.emberAPI.argonRespondUiCommand(requestId, result);
          return;
        }

        window.emberAPI.argonRespondUiCommand(requestId, {
          ok: false,
          statusCode: 404,
          error: `Unsupported UI action "${action}".`,
        });
      } catch (err: any) {
        window.emberAPI.argonRespondUiCommand(requestId, {
          ok: false,
          statusCode: 500,
          error: err?.message || 'Failed to execute UI command.',
        });
      }
    });
  }, [launchStandaloneVideo, reloadLibrary]);

  const titleBarTitle = isPlayerFullScreenView
    ? activePlayback?.kind === 'standalone'
      ? activePlayback.episode.title
      : playingSeries?.title
    : browsingSeries?.title;
  const titleBarSubtitle =
    isPlayerFullScreenView && activePlayback?.kind === 'player' && playingEpisode
      ? `Ep ${playingEpisode.episodeNumber}`
      : undefined;

  return (
    <div
      onDragOver={(e) => {
        if (!isPlayerView) {
          e.preventDefault();
          setDragOverApp(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverApp(false);
      }}
      onDrop={handleAppDrop}
      className="h-screen w-screen flex flex-col bg-surface-950 text-[#f4f2f0] overflow-hidden relative"
    >
      <TitleBar
        title={titleBarTitle}
        subtitle={titleBarSubtitle}
        showBack={isPlayerFullScreenView || view.kind !== 'nav'}
        onBack={() => {
          if (isPlayerFullScreenView) {
            setWmEditMode(false);
            setActivePlayback(null);
            setIsMiniPlayer(false);
          } else {
            setWmEditMode(false);
            setView({ kind: 'nav', section: 'home' });
          }
        }}
        onOpenSettings={() => setShowSettings(true)}
        onOpenCommandPalette={() => setShowCommandPalette(true)}
        activeTask={activeTask}
        onOpenTaskDetails={() => setShowTaskModal(true)}
        onCancelTask={handleCancelActiveTask}
        updateInfo={updateInfo}
        isUpdating={isUpdating}
        onInstallUpdate={handleInstallUpdate}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={handleToggleAlwaysOnTop}
        remoteEnabled={remoteEnabled}
        onOpenPhoneRemote={() => setShowPhoneRemote(true)}
        hidden={isFullscreen || (isPlayerView && wmEditMode)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {showSidebar && (
          <Sidebar
            activeSection={view.kind === 'nav' ? view.section : 'library'}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            onSelectSection={(section) => {
              if (section === 'stats') {
                reloadLibrary().catch(() => {});
              }
              setView({ kind: 'nav', section });
            }}
            onOpenAddModal={() => {
              setDropPrefill(null);
              setShowAddModal(true);
            }}
            onQuickPlayFile={handleQuickPlayFile}
            theme={settings.theme || 'ember'}
            onChangeTheme={handleChangeTheme}
            counts={sidebarCounts}
          />
        )}

        {/* Main Browsing Stage (visible whenever player is closed OR minimized to Mini-Player!) */}
        {!isPlayerFullScreenView &&
          view.kind === 'nav' &&
          (view.section === 'home' ||
            view.section === 'library' ||
            view.section === 'favorites') && (
            <LibraryView
              mode={view.section}
              seriesList={seriesList}
              fileHealth={fileHealth}
              serverPort={serverPort}
              isFullscreen={isFullscreen}
              onExitFullscreen={() => window.emberAPI.toggleFullscreen()}
              onOpenAddModal={() => {
                setDropPrefill(null);
                setShowAddModal(true);
              }}
              onQuickPlayFile={handleQuickPlayFile}
              onSelectSeries={(s) => setView({ kind: 'series', seriesId: s.id })}
              onQuickPlay={handleQuickPlay}
              onPlayEpisode={(s, ep) => openEpisodePlayer(s.id, ep.id)}
              onToggleFavorite={(s) =>
                handleUpdateSeriesMeta(s.id, { favorite: !s.favorite })
              }
              onOpenSeriesSettings={(s) => setSettingsSeriesId(s.id)}
              onDeleteSeries={handleDeleteSeries}
            />
          )}

        {!isPlayerFullScreenView && view.kind === 'nav' && view.section === 'bookmarks' && (
          <BookmarksView
            seriesList={seriesList}
            serverPort={serverPort}
            onJumpToBookmark={(s, ep, time) => openEpisodePlayer(s.id, ep.id, time)}
            onDeleteBookmark={handleDeleteBookmark}
          />
        )}

        {!isPlayerFullScreenView && view.kind === 'nav' && view.section === 'stats' && (
          <StatsView
            seriesList={seriesList}
            watchHistory={watchHistory}
            serverPort={serverPort}
            onSelectSeries={(s) => setView({ kind: 'series', seriesId: s.id })}
          />
        )}

        {!isPlayerFullScreenView && view.kind === 'series' && browsingSeries && (
          <SeriesDetailView
            series={browsingSeries}
            health={fileHealth[browsingSeries.id]}
            serverPort={serverPort}
            isFullscreen={isFullscreen}
            onBack={() => setView({ kind: 'nav', section: 'home' })}
            onExitFullscreen={() => window.emberAPI.toggleFullscreen()}
            onPlayEpisode={(s, ep, startAt) => openEpisodePlayer(s.id, ep.id, startAt)}
            onAddEpisodes={handleAddEpisodes}
            onAddFolder={handleAddFolder}
            onRemoveEpisode={handleRemoveEpisode}
            onRemoveMissing={handleRemoveMissing}
            onRelocateSeries={handleRelocateSeries}
            onDeleteSeries={handleDeleteSeries}
            onOpenSeriesSettings={(s) => setSettingsSeriesId(s.id)}
            onUpdateSeriesMeta={handleUpdateSeriesMeta}
            onSetEpisodeWatched={handleSetEpisodeWatched}
            onSetSeriesWatched={handleSetSeriesWatched}
            onScanIntros={handleScanIntros}
            onScanOutros={handleScanOutros}
            isScanningIntros={isScanningIntros}
            onCancelIntroScan={handleCancelIntroScan}
            onOpenTaskDetails={() => setShowTaskModal(true)}
            onRescanFolder={handleRescanFolder}
            onSeriesUpdated={replaceSeriesInState}
            onGhostEraseSeries={(id) => handleGhostEraseSeries(id)}
            onSelectSeriesById={(id) => setView({ kind: 'series', seriesId: id })}
            onNotify={showToast}
            onCinemaCleanAll={(id) => handleCinemaCleanAll(id, true, false)}
            isCleaning={isCleaning}
            onCancelClean={handleCancelActiveTask}
          />
        )}

        {/* Active Video Player — stays mounted seamlessly across Full Stage & Floating Mini-Player! */}
        {activePlayback && playingSeries && playingEpisode && (
          <div
            className={
              isMiniPlayer
                ? 'fixed bottom-5 right-5 z-[60] w-[372px] aspect-video rounded-2xl overflow-hidden shadow-[0_24px_64px_-12px_rgba(0,0,0,0.92)] border border-white/15 ring-1 ring-ember-500/30 flex'
                : 'flex-1 flex min-w-0 min-h-0'
            }
          >
            <PlayerView
              series={playingSeries}
              episode={playingEpisode}
              settings={settings}
              serverPort={serverPort}
              initialSeekTime={
                activePlayback.kind === 'player' ? activePlayback.startAt : undefined
              }
              isStandalone={activePlayback.kind === 'standalone'}
              isFileMissing={activeEpisodeMissing}
              minimized={isMiniPlayer}
              onToggleMinimize={() => {
                setWmEditMode(false);
                setIsMiniPlayer((m) => !m);
              }}
              onClosePlayer={() => {
                setWmEditMode(false);
                setActivePlayback(null);
                setIsMiniPlayer(false);
              }}
              alwaysOnTop={alwaysOnTop}
              onToggleAlwaysOnTop={handleToggleAlwaysOnTop}
              onBack={() => {
                setWmEditMode(false);
                setActivePlayback(null);
                setIsMiniPlayer(false);
              }}
              onSelectEpisode={(ep: Episode, startAt?: number) => {
                if (activePlayback.kind === 'player') {
                  setActivePlayback({
                    kind: 'player',
                    seriesId: playingSeries.id,
                    episodeId: ep.id,
                    startAt,
                  });
                }
              }}
              onSeriesUpdated={
                activePlayback.kind === 'player' ? replaceSeriesInState : () => {}
              }
              onUpdateSettings={(partial) => handleSaveSettings(partial, true)}
              onOpenSettings={() => setShowSettings(true)}
              onRelocateSeries={(id) => handleRelocateSeries(id, true)}
              onWmEditModeChange={setWmEditMode}
              onNotify={showToast}
              isCleaning={activePlayback.kind === 'player' ? isCleaning : false}
              isScanningIntros={isScanningIntros}
              onScanIntros={handleScanIntros}
              onScanOutros={handleScanOutros}
              onCinemaCleanEpisode={
                activePlayback.kind === 'player' ? handleCinemaCleanEpisode : async () => null
              }
              onCinemaCleanAll={
                activePlayback.kind === 'player'
                  ? (id) => handleCinemaCleanAll(id, true, false)
                  : async () => {}
              }
              onGhostEraseSeries={
                activePlayback.kind === 'player' ? handleGhostEraseSeries : undefined
              }
              onCancelClean={handleCancelActiveTask}
              onRegisterArgonHandler={(handler) => {
                argonPlayerHandlerRef.current = handler;
              }}
              onPlaybackStateChange={setPlayerLiveState}
            />
          </div>
        )}
      </div>

      {/* Drag & Drop Glass Overlay */}
      {dragOverApp && !isPlayerView && (
        <div
          onDragLeave={() => setDragOverApp(false)}
          className="fixed inset-0 z-[65] bg-surface-950/85 backdrop-blur-md flex items-center justify-center p-8 pointer-events-none"
        >
          <div className="cinema-glass-strong rounded-3xl px-12 py-10 text-center border-2 border-dashed border-ember-400/70">
            <Upload className="w-10 h-10 text-ember-400 mx-auto mb-3" />
            <div className="font-display text-xl font-bold text-white">
              Drop to Import or Quick Play
            </div>
            <p className="text-xs text-zinc-400 mt-1.5">
              Drop an anime folder, video files, or cover art image
            </p>
          </div>
        </div>
      )}

      {/* Command Palette (Ctrl+K) */}
      {showCommandPalette && (
        <CommandPalette
          seriesList={seriesList}
          onClose={() => setShowCommandPalette(false)}
          onSelectSeries={(s) => setView({ kind: 'series', seriesId: s.id })}
          onPlayEpisode={(s, ep, startAt) => openEpisodePlayer(s.id, ep.id, startAt)}
          onOpenAddModal={() => {
            setDropPrefill(null);
            setShowAddModal(true);
          }}
          onQuickPlayFile={handleQuickPlayFile}
          onOpenSettings={() => setShowSettings(true)}
          onOpenStats={() => {
            reloadLibrary().catch(() => {});
            setView({ kind: 'nav', section: 'stats' });
          }}
          onChangeTheme={handleChangeTheme}
          onToggleFullscreen={() => window.emberAPI.toggleFullscreen()}
        />
      )}

      {/* Modals */}
      {showAddModal && (
        <AddSeriesModal
          initialTitle={dropPrefill?.title}
          initialFiles={dropPrefill?.files}
          initialRootFolder={dropPrefill?.rootFolder}
          onClose={() => {
            setShowAddModal(false);
            setDropPrefill(null);
          }}
          onCreate={handleCreateSeries}
        />
      )}

      {settingsSeries && (
        <SeriesSettingsModal
          series={settingsSeries}
          health={fileHealth[settingsSeries.id]}
          onClose={() => setSettingsSeriesId(null)}
          onUpdateMetadata={async (id, patch) => {
            await handleUpdateSeriesMeta(id, patch);
            showToast('Series updated');
          }}
          onRelocate={handleRelocateSeries}
          onRescanFolder={handleRescanFolder}
          onRemoveMissing={handleRemoveMissing}
          onCinemaCleanAll={handleCinemaCleanAll}
          isCleaning={isCleaning}
          onCancelClean={handleCancelActiveTask}
          onDelete={handleDeleteSeries}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          appVersion={appVersion}
          updateInfo={updateInfo}
          isUpdating={isUpdating}
          onCheckUpdates={handleCheckUpdates}
          onInstallUpdate={handleInstallUpdate}
          onLibraryRestored={reloadLibrary}
          onClose={() => {
            setShowSettings(false);
            window.emberAPI
              .getLibrary()
              .then((lib) => setSettings(lib.settings))
              .catch(() => {});
          }}
          onSave={(partial) => handleSaveSettings(partial, false)}
        />
      )}

      {showPhoneRemote && (
        <PhoneRemoteModal
          onClose={() => {
            setShowPhoneRemote(false);
            window.emberAPI
              .getPhoneRemoteStatus()
              .then((st) => setRemoteEnabled(Boolean(st.enabled)))
              .catch(() => {});
          }}
          onNotify={(msg) => {
            showToast(msg);
            window.emberAPI
              .getPhoneRemoteStatus()
              .then((st) => setRemoteEnabled(Boolean(st.enabled)))
              .catch(() => {});
          }}
        />
      )}

      {/* #16b Gamepad 10-Foot TV Mode HUD Pill */}
      {gamepad.active && (
        <div className="cinema-glass-strong fixed bottom-4 left-4 z-[75] inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-ember-500/40 text-[11px] text-ember-200 pointer-events-none">
          <Gamepad2 className="w-3.5 h-3.5 text-ember-400" />
          <span className="font-semibold">TV Mode</span>
          <span className="text-zinc-400 font-mono text-[10px]">
            A Select • B Back • X Skip • LT/RT Seek
          </span>
        </div>
      )}

      {showTaskModal && (activeTask || lastTaskSnapshot) && (
        <TaskDetailsModal
          task={(activeTask || lastTaskSnapshot)!}
          onClose={() => setShowTaskModal(false)}
          onCancelTask={handleCancelActiveTask}
          onPlayEpisode={(seriesId, episodeId, startAt) => {
            setShowTaskModal(false);
            openEpisodePlayer(seriesId, episodeId, startAt);
          }}
        />
      )}

      {/* Sleek Glass Toast */}
      {toast && (
        <div className="cinema-glass-strong animate-popover-in fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] px-4 py-2.5 rounded-xl border-ember-500/35 text-xs font-medium text-ember-100">
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
