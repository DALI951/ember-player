import React, { useEffect, useState } from 'react';
import { AppSettings, Episode, Series, TaskProgress } from './types';
import { TitleBar } from './components/TitleBar';
import { LibraryView } from './components/LibraryView';
import { SeriesDetailView } from './components/SeriesDetailView';
import { PlayerView } from './components/PlayerView';
import { AddSeriesModal } from './components/AddSeriesModal';
import { SettingsModal } from './components/SettingsModal';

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
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [view, setView] = useState<ViewState>({ kind: 'library' });
  const [showAddModal, setShowAddModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [activeTask, setActiveTask] = useState<TaskProgress | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4000);
  };

  useEffect(() => {
    Promise.all([
      window.emberAPI.getServerPort(),
      window.emberAPI.getLibrary(),
    ]).then(([port, lib]) => {
      setServerPort(port);
      setSeriesList(lib.series);
      setSettings(lib.settings);
    });

    const unsub = window.emberAPI.onTaskProgress((progress) => {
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

    return unsub;
  }, []);

  const replaceSeriesInState = (updated: Series) => {
    setSeriesList((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      if (!exists) return [updated, ...prev];
      return prev.map((s) => (s.id === updated.id ? updated : s));
    });
  };

  const handleCreateSeries = async (payload: {
    title: string;
    type: 'anime' | 'series';
    filePaths: string[];
    autoScanIntros: boolean;
  }) => {
    const created = await window.emberAPI.createSeries({
      title: payload.title,
      type: payload.type,
      filePaths: payload.filePaths,
    });
    replaceSeriesInState(created);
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
  };

  const handleAddEpisodes = async (seriesId: string) => {
    const picked = await window.emberAPI.pickVideoFiles();
    if (picked.filePaths.length === 0) return;
    const updated = await window.emberAPI.addEpisodes(seriesId, picked.filePaths);
    if (updated) replaceSeriesInState(updated);
  };

  const handleRemoveEpisode = async (seriesId: string, episodeId: string) => {
    const updated = await window.emberAPI.removeEpisode(seriesId, episodeId);
    if (updated) replaceSeriesInState(updated);
  };

  const handleScanIntros = async (seriesId: string) => {
    const updated = await window.emberAPI.scanSeriesIntros(seriesId);
    if (updated) replaceSeriesInState(updated);
  };

  const handleDetectWatermarksForSeries = async (series: Series) => {
    const sampleEp = series.episodes[0];
    if (!sampleEp) return;
    const detected = await window.emberAPI.detectWatermarks(sampleEp.filePath);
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

  const handleQuickPlay = (series: Series) => {
    const nextEp = series.episodes.find((e) => !e.watched) || series.episodes[0];
    if (nextEp) {
      setView({ kind: 'player', seriesId: series.id, episodeId: nextEp.id });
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
      />

      {view.kind === 'library' && (
        <LibraryView
          seriesList={seriesList}
          serverPort={serverPort}
          onOpenAddModal={() => setShowAddModal(true)}
          onSelectSeries={(s) => setView({ kind: 'series', seriesId: s.id })}
          onQuickPlay={handleQuickPlay}
          onDeleteSeries={handleDeleteSeries}
        />
      )}

      {view.kind === 'series' && activeSeries && (
        <SeriesDetailView
          series={activeSeries}
          serverPort={serverPort}
          onPlayEpisode={(s, ep) =>
            setView({ kind: 'player', seriesId: s.id, episodeId: ep.id })
          }
          onAddEpisodes={handleAddEpisodes}
          onRemoveEpisode={handleRemoveEpisode}
          onScanIntros={handleScanIntros}
          onDetectWatermarks={handleDetectWatermarksForSeries}
        />
      )}

      {view.kind === 'player' && activeSeries && activeEpisode && (
        <PlayerView
          series={activeSeries}
          episode={activeEpisode}
          settings={settings}
          serverPort={serverPort}
          onBack={() => setView({ kind: 'series', seriesId: activeSeries.id })}
          onSelectEpisode={(ep: Episode) =>
            setView({ kind: 'player', seriesId: activeSeries.id, episodeId: ep.id })
          }
          onSeriesUpdated={replaceSeriesInState}
          onOpenSettings={() => setShowSettings(true)}
        />
      )}

      {showAddModal && (
        <AddSeriesModal
          onClose={() => setShowAddModal(false)}
          onCreate={handleCreateSeries}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSave={handleSaveSettings}
        />
      )}

      {/* Global Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-surface-900/95 border border-ember-500/40 text-xs font-medium text-ember-100 shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
