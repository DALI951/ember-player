import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppSettings,
  Episode,
  Series,
  SeriesFileHealth,
  TaskProgress,
  UpdateInfo,
} from './types';
import { TitleBar } from './components/TitleBar';
import { LibraryView } from './components/LibraryView';
import { SeriesDetailView } from './components/SeriesDetailView';
import { PlayerView } from './components/PlayerView';
import { AddSeriesModal } from './components/AddSeriesModal';
import { SettingsModal } from './components/SettingsModal';
import { SeriesSettingsModal } from './components/SeriesSettingsModal';

type ViewState =
  | { kind: 'library' }
  | { kind: 'series'; seriesId: string }
  | { kind: 'player'; seriesId: string; episodeId: string };

const FALLBACK_SETTINGS: AppSettings = {
  seekSeconds: 10,
  introSkipMode: 'auto',
  autoPlayNext: true,
  defaultVolume: 0.9,
  watermarkDefaultMode: 'inpaint',
  introScanMaxMinutes: 6,
};

export const App: React.FC = () => {
  const [serverPort, setServerPort] = useState(0);
  const [appVersion, setAppVersion] = useState('1.2.0');
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [fileHealth, setFileHealth] = useState<Record<string, SeriesFileHealth>>({});
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [view, setView] = useState<ViewState>({ kind: 'library' });
  const [showAddModal, setShowAddModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSeriesId, setSettingsSeriesId] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<TaskProgress | null>(null);
  const [isCleaning, setIsCleaning] = useState(false);
  const cleanLockRef = useRef(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const updateLockRef = useRef(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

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
    setFileHealth(health);
  }, []);

  useEffect(() => {
    Promise.all([
      window.emberAPI.getServerPort(),
      window.emberAPI.getLibrary(),
      window.emberAPI.getAppVersion(),
      window.emberAPI.checkLibraryHealth(),
    ]).then(([port, lib, ver, health]) => {
      setServerPort(port);
      setSeriesList(lib.series);
      setSettings(lib.settings);
      setAppVersion(ver);
      setFileHealth(health);
    });

    const handleWindowFocus = () => {
      refreshFileHealth();
    };
    window.addEventListener('focus', handleWindowFocus);

    const unsubProgress = window.emberAPI.onTaskProgress((progress) => {
      setActiveTask(progress);
      if (progress.status === 'done') {
        showToast(progress.message);
        window.setTimeout(() => {
          setActiveTask((cur) => (cur?.taskId === progress.taskId ? null : cur));
        }, 1200);
      } else if (progress.status === 'error') {
        showToast(`Error: ${progress.message}`);
        window.setTimeout(() => {
          setActiveTask((cur) => (cur?.taskId === progress.taskId ? null : cur));
        }, 2500);
      }
    });

    const unsubFs = window.emberAPI.onFullscreenChange((fs) => {
      setIsFullscreen(fs);
    });

    // Silent background update check 3 seconds after launch
    const updateTimer = window.setTimeout(() => {
      window.emberAPI
        .checkForUpdates()
        .then((info) => {
          setUpdateInfo(info);
          if (info.hasUpdate) {
            showToast(`Ember Player v${info.latestVersion} is available!`);
          }
        })
        .catch(() => {});
    }, 3000);

    return () => {
      window.removeEventListener('focus', handleWindowFocus);
      unsubProgress();
      unsubFs();
      window.clearTimeout(updateTimer);
    };
  }, [refreshFileHealth, showToast]);

  const replaceSeriesInState = useCallback((updated: Series) => {
    setSeriesList((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((s) => (s.id === updated.id ? updated : s));
    });
  }, []);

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
    if (!updateInfo?.downloadUrl || updateLockRef.current) return;
    updateLockRef.current = true;
    setIsUpdating(true);
    showToast(`Downloading Ember Player v${updateInfo.latestVersion}...`);
    try {
      await window.emberAPI.downloadAndInstallUpdate(
        updateInfo.downloadUrl,
        updateInfo.assetName
      );
    } catch (err: any) {
      updateLockRef.current = false;
      setIsUpdating(false);
      showToast(`Update failed: ${err?.message || 'Could not download'}`);
    }
  };

  const handleCreateSeries = async (payload: {
    title: string;
    type: 'anime' | 'series';
    files: Array<{ filePath: string; relativePath?: string; season?: string }>;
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
      window.emberAPI.scanSeriesIntros(created.id).then((updated) => {
        if (updated) replaceSeriesInState(updated);
      });
    }
  };

  const handleDeleteSeries = async (seriesId: string) => {
    await window.emberAPI.deleteSeries(seriesId);
    setSeriesList((prev) => prev.filter((s) => s.id !== seriesId));
    if (view.kind !== 'library' && view.seriesId === seriesId) {
      setView({ kind: 'library' });
    }
    await refreshFileHealth();
  };

  const handleRenameSeries = async (
    seriesId: string,
    title: string,
    type: 'anime' | 'series'
  ) => {
    const updated = await window.emberAPI.renameSeries(seriesId, title, type);
    if (updated) {
      replaceSeriesInState(updated);
      showToast('Series updated');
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
    showToast(
      res.addedCount > 0
        ? `Added ${res.addedCount} new episode${res.addedCount > 1 ? 's' : ''}`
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

  const handleScanIntros = async (seriesId: string) => {
    const updated = await window.emberAPI.scanSeriesIntros(seriesId);
    if (updated) replaceSeriesInState(updated);
  };

  const handleDetectWatermarksForSeries = async (series: Series) => {
    if (series.episodes.length === 0) return;
    const missingSet = new Set(fileHealth[series.id]?.missingEpisodeIds || []);
    const available = series.episodes.filter((e) => !missingSet.has(e.id));
    if (available.length === 0) {
      showToast('No available files — relocate folder first');
      return;
    }
    const samplePaths = available.slice(0, 3).map((e) => e.filePath);
    const detected = await window.emberAPI.detectWatermarks(samplePaths);
    if (detected.length > 0) {
      const updated = await window.emberAPI.updateWatermarks(
        series.id,
        detected,
        true,
        series.watermarkMode
      );
      if (updated) replaceSeriesInState(updated);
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
    replaceOriginal = true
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
        replaceOriginal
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

  const handleCancelCinemaClean = async () => {
    const cancelled = await window.emberAPI.cancelCinemaClean();
    if (cancelled) {
      showToast('Stopping Cinema Clean...');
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
      setView({ kind: 'player', seriesId: series.id, episodeId: targetEp.id });
    }
  };

  const handleSaveSettings = async (partial: Partial<AppSettings>) => {
    const updated = await window.emberAPI.updateSettings(partial);
    setSettings(updated);
    showToast('Settings saved');
  };

  const activeSeries =
    view.kind !== 'library'
      ? seriesList.find((s) => s.id === view.seriesId)
      : undefined;

  const activeEpisode =
    view.kind === 'player' && activeSeries
      ? activeSeries.episodes.find((e) => e.id === view.episodeId)
      : undefined;

  const settingsSeries = settingsSeriesId
    ? seriesList.find((s) => s.id === settingsSeriesId)
    : undefined;

  const activeEpisodeMissing =
    activeSeries && activeEpisode
      ? Boolean(fileHealth[activeSeries.id]?.missingEpisodeIds.includes(activeEpisode.id))
      : false;

  return (
    <div className="h-screen w-screen flex flex-col bg-surface-950 text-zinc-100 overflow-hidden">
      <TitleBar
        title={activeSeries?.title}
        showBack={view.kind !== 'library'}
        onBack={() => {
          if (view.kind === 'player' && activeSeries) {
            setView({ kind: 'series', seriesId: activeSeries.id });
          } else {
            setView({ kind: 'library' });
          }
        }}
        onOpenSettings={() => setShowSettings(true)}
        activeTask={activeTask}
        onCancelTask={handleCancelCinemaClean}
        updateInfo={updateInfo}
        isUpdating={isUpdating}
        onInstallUpdate={handleInstallUpdate}
        hidden={isFullscreen}
      />

      {view.kind === 'library' && (
        <LibraryView
          seriesList={seriesList}
          fileHealth={fileHealth}
          serverPort={serverPort}
          onOpenAddModal={() => setShowAddModal(true)}
          onSelectSeries={(s) => setView({ kind: 'series', seriesId: s.id })}
          onQuickPlay={handleQuickPlay}
          onOpenSeriesSettings={(s) => setSettingsSeriesId(s.id)}
          onDeleteSeries={handleDeleteSeries}
        />
      )}

      {view.kind === 'series' && activeSeries && (
        <SeriesDetailView
          series={activeSeries}
          health={fileHealth[activeSeries.id]}
          serverPort={serverPort}
          onPlayEpisode={(s, ep) =>
            setView({ kind: 'player', seriesId: s.id, episodeId: ep.id })
          }
          onAddEpisodes={handleAddEpisodes}
          onAddFolder={handleAddFolder}
          onRemoveEpisode={handleRemoveEpisode}
          onRemoveMissing={handleRemoveMissing}
          onRelocateSeries={handleRelocateSeries}
          onDeleteSeries={handleDeleteSeries}
          onOpenSeriesSettings={(s) => setSettingsSeriesId(s.id)}
          onScanIntros={handleScanIntros}
          onDetectWatermarks={handleDetectWatermarksForSeries}
          onCinemaCleanAll={(id) => handleCinemaCleanAll(id, true, false)}
          isCleaning={isCleaning}
          onCancelClean={handleCancelCinemaClean}
        />
      )}

      {view.kind === 'player' && activeSeries && activeEpisode && (
        <PlayerView
          series={activeSeries}
          episode={activeEpisode}
          settings={settings}
          serverPort={serverPort}
          isFileMissing={activeEpisodeMissing}
          onBack={() => setView({ kind: 'series', seriesId: activeSeries.id })}
          onSelectEpisode={(ep: Episode) =>
            setView({ kind: 'player', seriesId: activeSeries.id, episodeId: ep.id })
          }
          onSeriesUpdated={replaceSeriesInState}
          onOpenSettings={() => setShowSettings(true)}
          onRelocateSeries={(id) => handleRelocateSeries(id, true)}
          isCleaning={isCleaning}
          onCinemaCleanEpisode={handleCinemaCleanEpisode}
          onCinemaCleanAll={(id) => handleCinemaCleanAll(id, true, false)}
          onCancelClean={handleCancelCinemaClean}
        />
      )}

      {showAddModal && (
        <AddSeriesModal
          onClose={() => setShowAddModal(false)}
          onCreate={handleCreateSeries}
        />
      )}

      {settingsSeries && (
        <SeriesSettingsModal
          series={settingsSeries}
          health={fileHealth[settingsSeries.id]}
          onClose={() => setSettingsSeriesId(null)}
          onRename={handleRenameSeries}
          onRelocate={handleRelocateSeries}
          onRescanFolder={handleRescanFolder}
          onRemoveMissing={handleRemoveMissing}
          onCinemaCleanAll={handleCinemaCleanAll}
          isCleaning={isCleaning}
          onCancelClean={handleCancelCinemaClean}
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
          onClose={() => setShowSettings(false)}
          onSave={handleSaveSettings}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-surface-900/95 border border-ember-500/40 text-xs font-medium text-ember-100 shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
