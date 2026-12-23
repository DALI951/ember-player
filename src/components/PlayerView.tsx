import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Eraser,
  Sparkles,
  Crosshair,
  Download,
  ListVideo,
  Subtitles,
  AudioLines,
  Undo2,
  Check,
  Loader2,
  Wand2,
  ChevronLeft,
  Settings,
  X,
  AlertTriangle,
  FolderSync,
  Square,
} from 'lucide-react';
import {
  AppSettings,
  Episode,
  MediaInfo,
  Series,
  WatermarkMode,
  WatermarkRegion,
} from '../types';
import {
  formatTime,
  getDirectVideoUrl,
  getExternalSubtitleUrl,
  getStreamVideoUrl,
  getSubtitleUrl,
} from '../utils/format';
import { WatermarkCanvas } from './WatermarkCanvas';

interface PlayerViewProps {
  series: Series;
  episode: Episode;
  settings: AppSettings;
  serverPort: number;
  isFileMissing?: boolean;
  onBack: () => void;
  onSelectEpisode: (ep: Episode) => void;
  onSeriesUpdated: (updated: Series) => void;
  onOpenSettings: () => void;
  onRelocateSeries: (seriesId: string) => Promise<void>;
  onWmEditModeChange?: (editing: boolean) => void;
  isCleaning: boolean;
  onCinemaCleanEpisode: (
    seriesId: string,
    episodeId: string,
    replaceOriginal?: boolean,
    regions?: WatermarkRegion[]
  ) => Promise<{
    series?: Series;
    detectedCount?: number;
    skippedClean?: boolean;
    cancelled?: boolean;
    busy?: boolean;
  } | null>;
  onCinemaCleanAll: (seriesId: string) => Promise<void>;
  onCancelClean: () => Promise<void>;
}

export const PlayerView: React.FC<PlayerViewProps> = ({
  series,
  episode,
  settings,
  serverPort,
  isFileMissing = false,
  onBack,
  onSelectEpisode,
  onSeriesUpdated,
  onOpenSettings,
  onRelocateSeries,
  onWmEditModeChange,
  isCleaning,
  onCinemaCleanEpisode,
  onCinemaCleanAll,
  onCancelClean,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);
  const [useStream, setUseStream] = useState(false);
  const [streamOffset, setStreamOffset] = useState(0);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState(0);
  const [selectedSubTrack, setSelectedSubTrack] = useState<number | 'external' | -1>(-1);
  const [externalSubPath, setExternalSubPath] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(episode.duration || 0);
  const [volume, setVolume] = useState(settings.defaultVolume);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Refs for reliable resume & progress saving
  const pendingResumeRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  const durationRef = useRef<number>(episode.duration || 0);
  const lastSavedRef = useRef<number>(-1);

  // Controls visibility
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<number | null>(null);

  // Drawers & popovers
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showWatermarkPanel, setShowWatermarkPanel] = useState(false);
  const [showIntroPopover, setShowIntroPopover] = useState(false);

  // Watermark states
  const [wmEditMode, setWmEditMode] = useState(false);
  const [saveWmToAnime, setSaveWmToAnime] = useState(true);
  const [tempRegions, setTempRegions] = useState<WatermarkRegion[] | null>(null);
  const [isDraggingWm, setIsDraggingWm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [videoVersion, setVideoVersion] = useState(0);

  // Intro skip states
  const [skippedToast, setSkippedToast] = useState<{ from: number } | null>(null);
  const introSkippedForEpRef = useRef<string | null>(null);

  // Seek feedback indicator
  const [seekBadge, setSeekBadge] = useState<string | null>(null);
  const seekBadgeTimerRef = useRef<number | null>(null);

  const epIndex = useMemo(
    () => series.episodes.findIndex((e) => e.id === episode.id),
    [series.episodes, episode.id]
  );
  const prevEp = epIndex > 0 ? series.episodes[epIndex - 1] : null;
  const nextEp =
    epIndex >= 0 && epIndex < series.episodes.length - 1
      ? series.episodes[epIndex + 1]
      : null;

  const savedRegions =
    episode.watermarkOverride !== undefined ? episode.watermarkOverride : series.watermarks;
  const activeRegions = tempRegions !== null ? tempRegions : savedRegions;
  const wmEnabled =
    tempRegions !== null
      ? tempRegions.some((r) => r.enabled)
      : episode.watermarkCleaned
      ? activeRegions.some((r) => r.enabled)
      : series.watermarkRemovalEnabled;
  const wmMode = series.watermarkMode || settings.watermarkDefaultMode;

  // Notify parent when entering/leaving clean watermark box selection mode (hides TitleBar too)
  useEffect(() => {
    onWmEditModeChange?.(wmEditMode);
  }, [wmEditMode, onWmEditModeChange]);

  useEffect(() => {
    return () => {
      onWmEditModeChange?.(false);
    };
  }, [onWmEditModeChange]);

  // Keep fullscreen state synced with Electron window events
  useEffect(() => {
    return window.emberAPI.onFullscreenChange((fs) => setIsFullscreen(fs));
  }, []);

  // Probe media file whenever episode changes & prepare exact resume position
  useEffect(() => {
    let cancelled = false;
    introSkippedForEpRef.current = null;
    setSkippedToast(null);
    setTempRegions(null);
    setWmEditMode(false);
    setIsDraggingWm(false);
    setSelectedAudioTrack(0);
    setSelectedSubTrack(-1);
    setExternalSubPath(null);

    const savedPos =
      episode.lastPosition > 2 &&
      (!episode.duration || episode.lastPosition < episode.duration - 10)
        ? episode.lastPosition
        : 0;

    pendingResumeRef.current = savedPos;
    currentTimeRef.current = savedPos;
    durationRef.current = episode.duration || 0;
    lastSavedRef.current = savedPos;
    setStreamOffset(savedPos);
    setDuration(episode.duration || 0);
    setCurrentTime(savedPos);

    window.emberAPI
      .probeFile(episode.filePath)
      .then((info) => {
        if (cancelled) return;
        setMediaInfo(info);
        if (info.duration > 0) {
          setDuration(info.duration);
          durationRef.current = info.duration;
        }
        setUseStream(info.needsRemux);

        const firstTextSub = info.subtitleTracks.find((t) => t.isText);
        if (firstTextSub) {
          setSelectedSubTrack(firstTextSub.index);
        }

        const resumePos =
          episode.lastPosition > 2 &&
          info.duration > 0 &&
          episode.lastPosition < info.duration - 10
            ? episode.lastPosition
            : 0;

        pendingResumeRef.current = resumePos;
        if (info.needsRemux) {
          setStreamOffset(resumePos);
        } else if (videoRef.current && videoRef.current.readyState >= 1 && resumePos > 0) {
          videoRef.current.currentTime = resumePos;
          pendingResumeRef.current = 0;
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMediaInfo(null);
          setUseStream(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [episode.id, episode.filePath]);

  // Compute video src URL
  const videoSrc = useMemo(() => {
    if (!serverPort || isFileMissing) return '';
    const base = useStream
      ? getStreamVideoUrl(
          serverPort,
          episode.filePath,
          streamOffset,
          selectedAudioTrack,
          Boolean(mediaInfo?.needsVideoTranscode)
        )
      : getDirectVideoUrl(serverPort, episode.filePath);
    return videoVersion > 0 ? `${base}&v=${videoVersion}` : base;
  }, [
    serverPort,
    isFileMissing,
    useStream,
    episode.filePath,
    streamOffset,
    selectedAudioTrack,
    mediaInfo?.needsVideoTranscode,
    videoVersion,
  ]);

  // Compute subtitle URL
  const subtitleUrl = useMemo(() => {
    if (!serverPort) return undefined;
    if (selectedSubTrack === 'external' && externalSubPath) {
      return getExternalSubtitleUrl(serverPort, externalSubPath);
    }
    if (typeof selectedSubTrack === 'number' && selectedSubTrack >= 0) {
      return getSubtitleUrl(
        serverPort,
        episode.filePath,
        selectedSubTrack,
        useStream ? streamOffset : 0
      );
    }
    return undefined;
  }, [serverPort, selectedSubTrack, externalSubPath, episode.filePath, useStream, streamOffset]);

  // Sync volume & playback rate
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = muted ? 0 : volume;
  }, [volume, muted]);

  useEffect(() => {
    const v = videoRef.current;
    if (v) v.playbackRate = playbackRate;
  }, [playbackRate]);

  const saveCurrentProgress = useCallback(
    (force = false) => {
      const pos = currentTimeRef.current;
      const dur = durationRef.current;
      if (pos < 1 || dur <= 0) return;
      if (!force && Math.abs(pos - lastSavedRef.current) < 1.5) return;
      lastSavedRef.current = pos;
      window.emberAPI
        .updateProgress(series.id, episode.id, pos, dur)
        .then((updated) => {
          if (updated) onSeriesUpdated(updated);
        })
        .catch(() => {});
    },
    [series.id, episode.id, onSeriesUpdated]
  );

  // Periodically save playback progress + save on unmount / window close
  useEffect(() => {
    const interval = window.setInterval(() => saveCurrentProgress(false), 3000);
    const handleUnload = () => saveCurrentProgress(true);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('beforeunload', handleUnload);
      saveCurrentProgress(true);
    };
  }, [saveCurrentProgress]);

  const showSeekFlash = (label: string) => {
    setSeekBadge(label);
    if (seekBadgeTimerRef.current) window.clearTimeout(seekBadgeTimerRef.current);
    seekBadgeTimerRef.current = window.setTimeout(() => setSeekBadge(null), 700);
  };

  const seekTo = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(0, Math.min(duration || 999999, targetSeconds));
      if (useStream) {
        setStreamOffset(clamped);
        setCurrentTime(clamped);
      } else if (videoRef.current) {
        videoRef.current.currentTime = clamped;
        setCurrentTime(clamped);
      }
    },
    [duration, useStream]
  );

  const skipBy = useCallback(
    (delta: number) => {
      seekTo(currentTime + delta);
      showSeekFlash(delta > 0 ? `+${delta}s` : `${delta}s`);
    },
    [currentTime, seekTo]
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const next = await window.emberAPI.toggleFullscreen();
    setIsFullscreen(next);
  }, []);

  // Auto-hide controls on mouse inactivity (and keep completely hidden in watermark box selection mode)
  const bumpControls = useCallback(() => {
    if (wmEditMode) return;
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!showWatermarkPanel && !showEpisodes && !showIntroPopover) {
      hideTimerRef.current = window.setTimeout(() => {
        if (videoRef.current && !videoRef.current.paused) {
          setControlsVisible(false);
        }
      }, 2800);
    }
  }, [wmEditMode, showWatermarkPanel, showEpisodes, showIntroPopover]);

  useEffect(() => {
    if (wmEditMode) {
      setControlsVisible(false);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else if (showWatermarkPanel || showEpisodes || showIntroPopover) {
      setControlsVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    }
  }, [wmEditMode, showWatermarkPanel, showEpisodes, showIntroPopover]);

  // Handle video time updates + Automatic Intro Skip
  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const actualTime = useStream ? streamOffset + v.currentTime : v.currentTime;
    setCurrentTime(actualTime);
    currentTimeRef.current = actualTime;

    if (!useStream && v.duration && Number.isFinite(v.duration)) {
      setDuration(v.duration);
      durationRef.current = v.duration;
    }

    // Automatic Intro Skip
    const intro = episode.intro;
    if (
      intro &&
      settings.introSkipMode === 'auto' &&
      introSkippedForEpRef.current !== episode.id &&
      actualTime >= intro.start &&
      actualTime < intro.end - 1.5
    ) {
      introSkippedForEpRef.current = episode.id;
      const jumpedFrom = actualTime;
      seekTo(intro.end);
      setSkippedToast({ from: jumpedFrom });
      window.setTimeout(() => {
        setSkippedToast((prev) => (prev?.from === jumpedFrom ? null : prev));
      }, 6500);
    }
  };

  const handleEnded = () => {
    setPlaying(false);
    currentTimeRef.current = durationRef.current;
    saveCurrentProgress(true);
    if (settings.autoPlayNext && nextEp) {
      onSelectEpisode(nextEp);
    }
  };

  // Watermark handlers (saved per anime by default unless user selects "Don't save")
  const enterWmEditMode = () => {
    setShowWatermarkPanel(false);
    setShowIntroPopover(false);
    setShowEpisodes(false);
    setShowAudioMenu(false);
    setShowSubMenu(false);
    setControlsVisible(false);
    setWmEditMode(true);
  };

  const exitWmEditMode = () => {
    setWmEditMode(false);
    setIsDraggingWm(false);
    setControlsVisible(true);
  };

  const persistAnimeWatermarks = async (
    nextRegions: WatermarkRegion[],
    nextEnabled = wmEnabled,
    nextMode: WatermarkMode = wmMode,
    clearEpisodeId?: string
  ) => {
    const updated = await window.emberAPI.updateWatermarks(
      series.id,
      nextRegions,
      nextEnabled,
      nextMode,
      clearEpisodeId
    );
    if (updated) onSeriesUpdated(updated);
  };

  const handleChangeRegions = (nextRegions: WatermarkRegion[]) => {
    if (saveWmToAnime) {
      setTempRegions(null);
      const shouldEnable = nextRegions.some((r) => r.enabled)
        ? true
        : series.watermarkRemovalEnabled;
      persistAnimeWatermarks(nextRegions, shouldEnable, wmMode, episode.id);
    } else {
      setTempRegions(nextRegions);
    }
  };

  const handleToggleSaveToAnime = (nextSave: boolean) => {
    setSaveWmToAnime(nextSave);
    if (nextSave && tempRegions !== null) {
      const toSave = tempRegions;
      setTempRegions(null);
      persistAnimeWatermarks(
        toSave,
        toSave.some((r) => r.enabled) ? true : series.watermarkRemovalEnabled,
        wmMode,
        episode.id
      );
      showSeekFlash('Saved for this anime');
    }
  };

  const handleClearBoxes = () => {
    if (saveWmToAnime) {
      setTempRegions(null);
      persistAnimeWatermarks([], series.watermarkRemovalEnabled, wmMode, episode.id);
    } else {
      setTempRegions([]);
    }
  };

  const handleToggleWm = () => {
    if (tempRegions !== null) {
      const anyEnabled = tempRegions.some((r) => r.enabled);
      setTempRegions(tempRegions.map((r) => ({ ...r, enabled: !anyEnabled })));
      return;
    }
    persistAnimeWatermarks(series.watermarks, !series.watermarkRemovalEnabled, wmMode);
  };

  const handleCinemaCleanEpisode = async () => {
    if (isCleaning) return;
    if (!activeRegions.some((r) => r.enabled)) {
      alert('Please select at least one watermark box first (Watermark → Select Area).');
      return;
    }
    if (
      !confirm(
        `Cinema Clean "${episode.title}"?\n\nEmber Player will permanently remove your selected watermark box(es) on your GPU.`
      )
    ) {
      return;
    }
    videoRef.current?.pause();
    try {
      const res = await onCinemaCleanEpisode(series.id, episode.id, true, activeRegions);
      if (res && !res.cancelled && !res.busy) {
        setTempRegions(null);
        setVideoVersion((v) => v + 1);
        showSeekFlash(
          res.skippedClean
            ? 'No Watermark Box Selected'
            : `Cinema Cleaned (${res.detectedCount || 0} removed)!`
        );
      }
    } catch (err: any) {
      alert(`Cinema Clean failed: ${err?.message || err}`);
    }
  };

  const handleCinemaCleanAll = async () => {
    if (isCleaning) return;
    const hasSavedBoxes =
      series.watermarks.some((w) => w.enabled) ||
      series.episodes.some((e) => (e.watermarkOverride || []).some((w) => w.enabled));
    if (!hasSavedBoxes) {
      alert('Please select and save a watermark box for this anime first.');
      return;
    }
    if (
      !confirm(
        `Cinema Clean ALL ${series.episodes.length} episodes in "${series.title}"?\n\nYour saved watermark box(es) will be permanently removed from every episode on your GPU.`
      )
    ) {
      return;
    }
    videoRef.current?.pause();
    try {
      await onCinemaCleanAll(series.id);
      setVideoVersion((v) => v + 1);
    } catch (err: any) {
      alert(`Batch Cinema Clean failed: ${err?.message || err}`);
    }
  };

  const handleExportClean = async () => {
    if (!activeRegions.some((r) => r.enabled)) {
      alert('Please select at least one watermark box before exporting.');
      return;
    }
    setExporting(true);
    try {
      const res = await window.emberAPI.exportCleanVideo({
        filePath: episode.filePath,
        suggestedName: episode.title.replace(/[<>:"/\\|?*]+/g, '_'),
        regions: activeRegions,
      });
      if (!res.canceled && res.outputPath) {
        showSeekFlash('Clean Video Saved!');
      }
    } catch (err: any) {
      alert(`Export failed: ${err?.message || err}`);
    } finally {
      setExporting(false);
    }
  };

  // Manual Intro Mark helpers
  const setManualIntroStart = async () => {
    const end =
      episode.intro && episode.intro.end > currentTime + 5
        ? episode.intro.end
        : Math.min(duration || currentTime + 90, currentTime + 90);
    const updated = await window.emberAPI.updateEpisodeIntro(series.id, episode.id, {
      start: Math.round(currentTime * 10) / 10,
      end: Math.round(end * 10) / 10,
      confidence: 1,
      source: 'manual',
    });
    if (updated) onSeriesUpdated(updated);
  };

  const setManualIntroEnd = async () => {
    const start =
      episode.intro && episode.intro.start < currentTime - 5
        ? episode.intro.start
        : Math.max(0, currentTime - 90);
    const updated = await window.emberAPI.updateEpisodeIntro(series.id, episode.id, {
      start: Math.round(start * 10) / 10,
      end: Math.round(currentTime * 10) / 10,
      confidence: 1,
      source: 'manual',
    });
    if (updated) onSeriesUpdated(updated);
  };

  const clearManualIntro = async () => {
    const updated = await window.emberAPI.updateEpisodeIntro(
      series.id,
      episode.id,
      undefined
    );
    if (updated) onSeriesUpdated(updated);
  };

  // Switch audio track
  const handleSelectAudio = (trackIdx: number) => {
    setSelectedAudioTrack(trackIdx);
    setShowAudioMenu(false);
    if (!useStream && trackIdx !== 0) {
      setUseStream(true);
      setStreamOffset(currentTime);
    } else if (useStream) {
      setStreamOffset(currentTime);
    }
  };

  const handleLoadExternalSub = async () => {
    const subPath = await window.emberAPI.pickSubtitleFile();
    if (subPath) {
      setExternalSubPath(subPath);
      setSelectedSubTrack('external');
      setShowSubMenu(false);
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault();
          togglePlay();
          break;
        case 'ArrowRight':
          e.preventDefault();
          skipBy(settings.seekSeconds);
          break;
        case 'ArrowLeft':
          e.preventDefault();
          skipBy(-settings.seekSeconds);
          break;
        case 'ArrowUp':
          e.preventDefault();
          setVolume((v) => Math.min(1, Math.round((v + 0.1) * 10) / 10));
          break;
        case 'ArrowDown':
          e.preventDefault();
          setVolume((v) => Math.max(0, Math.round((v - 0.1) * 10) / 10));
          break;
        case 'm':
        case 'M':
          setMuted((m) => !m);
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
        case 'n':
        case 'N':
          if (nextEp) onSelectEpisode(nextEp);
          break;
        case 'p':
        case 'P':
          if (prevEp) onSelectEpisode(prevEp);
          break;
        case 'w':
        case 'W':
          handleToggleWm();
          break;
        case 'Enter':
          if (wmEditMode) {
            e.preventDefault();
            exitWmEditMode();
          }
          break;
        case 'Escape':
          if (wmEditMode) exitWmEditMode();
          else if (isFullscreen) toggleFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePlay,
    skipBy,
    settings.seekSeconds,
    toggleFullscreen,
    nextEp,
    prevEp,
    onSelectEpisode,
    wmEditMode,
    isFullscreen,
    wmEnabled,
    activeRegions,
    wmMode,
  ]);

  const inIntroWindow =
    episode.intro &&
    currentTime >= episode.intro.start &&
    currentTime < episode.intro.end - 1;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const introStartPct =
    episode.intro && duration > 0 ? (episode.intro.start / duration) * 100 : 0;
  const introWidthPct =
    episode.intro && duration > 0
      ? ((episode.intro.end - episode.intro.start) / duration) * 100
      : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={bumpControls}
      className="relative flex-1 bg-black flex flex-col overflow-hidden select-none"
    >
      {/* Video Element */}
      <div
        className="relative flex-1 flex items-center justify-center bg-black overflow-hidden"
        onClick={() => {
          if (!wmEditMode) togglePlay();
        }}
        onDoubleClick={() => {
          if (!wmEditMode) toggleFullscreen();
        }}
      >
        <video
          ref={videoRef}
          key={videoSrc}
          src={videoSrc}
          autoPlay
          playsInline
          crossOrigin="anonymous"
          onLoadedMetadata={() => {
            const v = videoRef.current;
            if (!v) return;
            if (!useStream && pendingResumeRef.current > 1) {
              v.currentTime = pendingResumeRef.current;
              pendingResumeRef.current = 0;
            }
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            saveCurrentProgress(true);
          }}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
          className="w-full h-full object-contain"
        >
          {subtitleUrl && (
            <track
              key={subtitleUrl}
              kind="subtitles"
              src={subtitleUrl}
              default
              label="Subtitles"
            />
          )}
        </video>

        {/* Live WebGL Watermark Remover + Interactive Box Editor */}
        {!isFileMissing && (
          <WatermarkCanvas
            videoRef={videoRef}
            regions={activeRegions}
            enabled={wmEnabled}
            mode={wmMode}
            editMode={wmEditMode}
            currentTime={currentTime}
            onChangeRegions={handleChangeRegions}
            onDraggingChange={setIsDraggingWm}
          />
        )}

        {/* Minimal Floating Action Bar during Clean Full-Screen Box Selection */}
        {wmEditMode && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-black/80 backdrop-blur-md border border-white/15 shadow-2xl transition-opacity duration-150 ${
              isDraggingWm ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <label className="flex items-center gap-1.5 text-xs text-zinc-200 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={saveWmToAnime}
                onChange={(e) => handleToggleSaveToAnime(e.target.checked)}
                className="accent-ember-500"
              />
              <span>
                {saveWmToAnime ? 'Save for this anime' : "Don't save (this session only)"}
              </span>
            </label>

            {activeRegions.length > 0 && (
              <button
                type="button"
                onClick={handleClearBoxes}
                className="px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-xs font-medium text-red-200 transition-colors"
              >
                Clear
              </button>
            )}

            <button
              type="button"
              onClick={exitWmEditMode}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-ember-500 hover:bg-ember-400 text-white text-xs font-semibold shadow transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              Done
            </button>
          </div>
        )}

        {/* Dislocated / Missing File Overlay */}
        {isFileMissing && (
          <div className="absolute inset-0 z-30 bg-surface-950/95 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/35 flex items-center justify-center mb-4">
              <AlertTriangle className="w-7 h-7 text-red-400" />
            </div>
            <h2 className="text-lg font-bold text-white">Video File Dislocated</h2>
            <p className="text-xs text-zinc-400 max-w-md mt-1.5 leading-relaxed">
              Ember Player could not find this episode at its saved path. If you moved the
              folder, click Relocate Folder below to restore playback without losing progress.
            </p>
            <div className="flex items-center gap-3 mt-5">
              <button
                onClick={() => onRelocateSeries(series.id)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-xs font-semibold shadow-lg"
              >
                <FolderSync className="w-4 h-4" />
                Relocate Folder
              </button>
              <button
                onClick={onBack}
                className="px-4 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200"
              >
                Back to Series
              </button>
            </div>
          </div>
        )}

        {/* Seek / Action center badge */}
        {!wmEditMode && seekBadge && (
          <div className="absolute z-30 pointer-events-none px-5 py-2.5 rounded-2xl bg-black/75 border border-ember-500/40 text-ember-300 font-semibold text-base shadow-2xl backdrop-blur-md">
            {seekBadge}
          </div>
        )}

        {/* Manual "Skip Intro" Button (when in button mode) */}
        {!wmEditMode && inIntroWindow && settings.introSkipMode === 'button' && episode.intro && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              seekTo(episode.intro!.end);
            }}
            className="absolute bottom-24 right-7 z-30 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white font-semibold text-sm shadow-2xl shadow-ember-600/50 border border-ember-300/30 transition-all hover:scale-105"
          >
            <Sparkles className="w-4 h-4" />
            Skip Intro
          </button>
        )}

        {/* Auto-Skip Intro Toast with Undo */}
        {!wmEditMode && skippedToast && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-24 right-7 z-30 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-surface-900/95 border border-ember-500/50 text-xs text-zinc-100 shadow-2xl backdrop-blur-md"
          >
            <Sparkles className="w-4 h-4 text-ember-400" />
            <span>Intro skipped automatically</span>
            <button
              onClick={() => {
                seekTo(skippedToast.from);
                setSkippedToast(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-ember-500/20 hover:bg-ember-500/35 text-ember-300 font-medium transition-colors"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
          </div>
        )}
      </div>

      {/* Top Overlay Bar */}
      {!wmEditMode && (
      <div
        className={`absolute top-0 inset-x-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-5 py-4 flex items-center justify-between transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="p-2 rounded-xl bg-black/50 hover:bg-white/15 text-zinc-200 hover:text-white border border-white/10 transition-colors"
            title="Back to series"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-ember-400 uppercase tracking-wider truncate">
              {series.title} {episode.season ? `• ${episode.season} ` : ''}• EP {episode.episodeNumber}
            </div>
            <div className="text-sm font-semibold text-white truncate max-w-[460px]">
              {episode.title}
            </div>
          </div>
        </div>

        {/* Top-Right Feature Pills: Watermark Shield + Intro + Episodes */}
        <div className="flex items-center gap-2">
          {/* Watermark Quick Controls */}
          <button
            onClick={() => {
              setShowWatermarkPanel((v) => !v);
              setShowIntroPopover(false);
              setShowEpisodes(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
              wmEditMode || showWatermarkPanel
                ? 'bg-ember-500 text-white border-ember-400 shadow-lg shadow-ember-600/30'
                : wmEnabled && activeRegions.some((r) => r.enabled)
                ? 'bg-ember-500/20 text-ember-200 border-ember-500/40 hover:bg-ember-500/30'
                : 'bg-black/55 text-zinc-300 border-white/15 hover:bg-white/15'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            Watermark {wmEnabled && activeRegions.some((r) => r.enabled) ? 'ON' : ''}
          </button>

          <button
            onClick={() => {
              setShowIntroPopover((v) => !v);
              setShowWatermarkPanel(false);
              setShowEpisodes(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
              showIntroPopover
                ? 'bg-ember-500 text-white border-ember-400'
                : episode.intro
                ? 'bg-amber-500/20 text-amber-200 border-amber-500/40 hover:bg-amber-500/30'
                : 'bg-black/55 text-zinc-300 border-white/15 hover:bg-white/15'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Intro {episode.intro ? `${formatTime(episode.intro.start)}–${formatTime(episode.intro.end)}` : 'Mark'}
          </button>

          <button
            onClick={() => {
              setShowEpisodes((v) => !v);
              setShowWatermarkPanel(false);
              setShowIntroPopover(false);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/55 hover:bg-white/15 text-zinc-200 text-xs font-medium border border-white/15 transition-colors"
          >
            <ListVideo className="w-3.5 h-3.5" />
            Episodes
          </button>

          <button
            onClick={onOpenSettings}
            className="p-2 rounded-xl bg-black/55 hover:bg-white/15 text-zinc-300 hover:text-white border border-white/15"
            title="Player Settings"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      )}

      {/* Watermark Control Floating Panel */}
      {!wmEditMode && showWatermarkPanel && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-16 right-5 z-40 w-80 rounded-2xl bg-surface-900/95 backdrop-blur-xl border border-white/15 shadow-2xl p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Eraser className="w-4 h-4 text-ember-400" />
              Watermark Removal
            </div>
            <button
              onClick={() => {
                setShowWatermarkPanel(false);
                setWmEditMode(false);
              }}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Select Watermark Area (hides all UI for clean full-screen selection) */}
          <button
            onClick={enterWmEditMode}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-xs font-semibold shadow-md shadow-ember-600/25 transition-all"
          >
            <Crosshair className="w-3.5 h-3.5" />
            {activeRegions.length > 0 ? 'Change Watermark Box' : 'Select Watermark Area'}
          </button>

          {/* Save per anime toggle */}
          <div className="p-2.5 rounded-xl bg-surface-850 border border-white/10 space-y-1.5">
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={saveWmToAnime}
                onChange={(e) => handleToggleSaveToAnime(e.target.checked)}
                className="accent-ember-500"
              />
              <span>Save box position for this anime</span>
            </label>
            <p className="text-[11px] text-zinc-400 leading-snug">
              {saveWmToAnime
                ? 'Selected box position is remembered across all episodes of this anime.'
                : "Don't save: changes apply only to this session and won't overwrite saved boxes."}
            </p>
            {tempRegions !== null && (
              <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[11px]">
                <span className="text-amber-300 font-medium">Unsaved box active</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleToggleSaveToAnime(true)}
                    className="text-ember-300 hover:text-ember-200 font-medium"
                  >
                    Save to Anime
                  </button>
                  <button
                    onClick={() => setTempRegions(null)}
                    className="text-zinc-400 hover:text-zinc-200"
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Removal style */}
          <div>
            <div className="text-[11px] text-zinc-400 mb-1.5">Removal Style</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'inpaint', label: 'Inpaint' },
                  { id: 'blur', label: 'Soft Blur' },
                  { id: 'patch', label: 'Patch' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => persistAnimeWatermarks(series.watermarks, series.watermarkRemovalEnabled, m.id)}
                  className={`py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    wmMode === m.id
                      ? 'bg-ember-500/20 border-ember-500 text-ember-300'
                      : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Enable / Disable + Clear */}
          <div className="flex items-center justify-between pt-1 border-t border-white/10">
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={wmEnabled}
                onChange={handleToggleWm}
                className="accent-ember-500"
              />
              Active ({activeRegions.filter((r) => r.enabled).length} boxes)
            </label>
            {activeRegions.length > 0 && (
              <button
                onClick={handleClearBoxes}
                className="text-xs text-red-400 hover:text-red-300"
              >
                {saveWmToAnime ? 'Clear Saved Boxes' : 'Clear Temp Boxes'}
              </button>
            )}
          </div>

          {episode.watermarkCleaned && (
            <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] text-emerald-300 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              This episode is already Cinema Cleaned!
            </div>
          )}

          {/* Cinema Clean Permanent Actions */}
          <div className="space-y-2 pt-1 border-t border-white/10">
            {isCleaning ? (
              <button
                onClick={onCancelClean}
                className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-red-500/25 hover:bg-red-500/40 border border-red-500/50 text-xs font-semibold text-red-100 transition-all"
              >
                <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                Stop Cinema Clean
              </button>
            ) : (
              <>
                <button
                  onClick={handleCinemaCleanEpisode}
                  disabled={isCleaning || isFileMissing}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-xs font-semibold text-white disabled:opacity-40 disabled:pointer-events-none transition-all shadow-md shadow-ember-600/25"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Cinema Clean This Episode (GPU)
                </button>

                {series.episodes.length > 1 && (
                  <button
                    onClick={handleCinemaCleanAll}
                    disabled={isCleaning}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-ember-500/15 hover:bg-ember-500/25 border border-ember-500/35 text-xs font-medium text-ember-200 disabled:opacity-40 disabled:pointer-events-none transition-colors"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-ember-400" />
                    Cinema Clean All ({series.episodes.length} Eps, GPU)
                  </button>
                )}
              </>
            )}

            <button
              onClick={handleExportClean}
              disabled={exporting || !activeRegions.some((r) => r.enabled)}
              className="w-full inline-flex items-center justify-center gap-2 py-1.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/50 text-[11px] font-medium text-zinc-300 disabled:opacity-40 transition-colors"
            >
              {exporting ? (
                <Loader2 className="w-3 h-3 animate-spin text-ember-400" />
              ) : (
                <Download className="w-3 h-3 text-ember-400" />
              )}
              {exporting ? 'Exporting Copy...' : 'Export Separate Clean Copy...'}
            </button>
          </div>
        </div>
      )}

      {/* Intro Manual Adjustment Popover */}
      {!wmEditMode && showIntroPopover && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-16 right-5 z-40 w-72 rounded-2xl bg-surface-900/95 backdrop-blur-xl border border-white/15 shadow-2xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="w-4 h-4 text-ember-400" />
              Episode Intro
            </div>
            <button
              onClick={() => setShowIntroPopover(false)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {episode.intro ? (
            <div className="p-2.5 rounded-xl bg-ember-500/10 border border-ember-500/25 text-xs text-ember-200 flex items-center justify-between">
              <span>
                {formatTime(episode.intro.start)} → {formatTime(episode.intro.end)}
              </span>
              <span className="text-[10px] uppercase text-ember-400">
                {episode.intro.source}
              </span>
            </div>
          ) : (
            <p className="text-xs text-zinc-400">
              No intro set yet. Scan intros from the series page or mark manually below.
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={setManualIntroStart}
              className="px-2.5 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200"
            >
              Start = {formatTime(currentTime)}
            </button>
            <button
              onClick={setManualIntroEnd}
              className="px-2.5 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200"
            >
              End = {formatTime(currentTime)}
            </button>
          </div>

          {episode.intro && (
            <button
              onClick={clearManualIntro}
              className="w-full py-1.5 text-xs text-red-400 hover:text-red-300"
            >
              Clear Intro for This Episode
            </button>
          )}
        </div>
      )}

      {/* Episode Drawer */}
      {!wmEditMode && showEpisodes && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-16 bottom-24 right-5 z-40 w-80 rounded-2xl bg-surface-900/95 backdrop-blur-xl border border-white/15 shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Episodes ({series.episodes.length})
            </span>
            <button
              onClick={() => setShowEpisodes(false)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
            {series.episodes.map((ep, idx) => {
              const active = ep.id === episode.id;
              const prevSeason = idx > 0 ? series.episodes[idx - 1].season : undefined;
              const showSeasonHeader = ep.season && ep.season !== prevSeason;
              return (
                <React.Fragment key={ep.id}>
                  {showSeasonHeader && (
                    <div className="px-4 py-1.5 bg-surface-950/90 text-[10px] font-bold uppercase tracking-wider text-ember-400 sticky top-0 z-10">
                      {ep.season}
                    </div>
                  )}
                  <button
                    onClick={() => {
                      onSelectEpisode(ep);
                      setShowEpisodes(false);
                    }}
                    className={`w-full text-left px-4 py-3 flex items-center gap-3 transition-colors ${
                      active
                        ? 'bg-ember-500/20 text-ember-200'
                        : 'hover:bg-white/5 text-zinc-300'
                    }`}
                  >
                    <span
                      className={`text-xs font-bold shrink-0 ${
                        active ? 'text-ember-400' : 'text-zinc-500'
                      }`}
                    >
                      {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{ep.title}</div>
                      <div className="text-[10px] text-zinc-500 mt-0.5">
                        {ep.duration > 0 ? formatTime(ep.duration) : '--:--'}
                        {ep.watermarkCleaned ? ' • Cinema Clean' : ''}
                        {ep.intro ? ' • Intro Ready' : ''}
                      </div>
                    </div>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Controls Bar */}
      {!wmEditMode && (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute bottom-0 inset-x-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-5 pt-10 pb-4 transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Timeline / Seekbar with Intro highlight */}
        <div className="relative group mb-3 flex items-center">
          <div
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              seekTo(ratio * duration);
            }}
            className="relative w-full h-1.5 group-hover:h-2.5 bg-white/20 rounded-full cursor-pointer transition-all overflow-visible"
          >
            {/* Highlighted Intro Region */}
            {episode.intro && introWidthPct > 0 && (
              <div
                style={{
                  left: `${introStartPct}%`,
                  width: `${introWidthPct}%`,
                }}
                className="absolute top-0 bottom-0 bg-amber-400/75 rounded-full pointer-events-none"
                title={`Intro: ${formatTime(episode.intro.start)} – ${formatTime(episode.intro.end)}`}
              />
            )}

            {/* Played progress */}
            <div
              style={{ width: `${progressPct}%` }}
              className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-ember-600 to-ember-400 rounded-full pointer-events-none"
            >
              <div className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-3.5 rounded-full bg-ember-400 shadow-[0_0_10px_rgba(249,93,22,0.9)] opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
          </div>
        </div>

        {/* Main Controls Row */}
        <div className="flex items-center justify-between gap-4">
          {/* Left: Prev, SkipBack, Play/Pause, SkipFwd, Next, Volume, Time */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => prevEp && onSelectEpisode(prevEp)}
              disabled={!prevEp}
              className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
              title="Previous Episode (P)"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              onClick={() => skipBy(-settings.seekSeconds)}
              className="relative p-2 rounded-lg text-zinc-200 hover:text-ember-400 hover:bg-white/10 transition-colors flex items-center gap-0.5"
              title={`Rewind ${settings.seekSeconds}s (←)`}
            >
              <RotateCcw className="w-4 h-4" />
              <span className="text-[10px] font-bold">{settings.seekSeconds}</span>
            </button>

            <button
              onClick={togglePlay}
              className="w-10 h-10 rounded-full bg-ember-500 hover:bg-ember-400 text-white flex items-center justify-center shadow-lg shadow-ember-600/40 transition-all active:scale-95"
              title="Play / Pause (Space)"
            >
              {playing ? (
                <Pause className="w-4 h-4 fill-white" />
              ) : (
                <Play className="w-4 h-4 fill-white ml-0.5" />
              )}
            </button>

            <button
              onClick={() => skipBy(settings.seekSeconds)}
              className="relative p-2 rounded-lg text-zinc-200 hover:text-ember-400 hover:bg-white/10 transition-colors flex items-center gap-0.5"
              title={`Forward ${settings.seekSeconds}s (→)`}
            >
              <span className="text-[10px] font-bold">{settings.seekSeconds}</span>
              <RotateCw className="w-4 h-4" />
            </button>

            <button
              onClick={() => nextEp && onSelectEpisode(nextEp)}
              disabled={!nextEp}
              className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
              title="Next Episode (N)"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            {/* Volume */}
            <div className="flex items-center gap-1.5 ml-2">
              <button
                onClick={() => setMuted((m) => !m)}
                className="p-1.5 rounded-lg text-zinc-300 hover:text-white"
                title="Mute (M)"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-zinc-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  setMuted(false);
                  setVolume(parseFloat(e.target.value));
                }}
                className="ember-slider w-20"
              />
            </div>

            {/* Timestamp */}
            <div className="ml-2 text-xs font-mono text-zinc-300">
              <span>{formatTime(currentTime)}</span>
              <span className="text-zinc-500 mx-1">/</span>
              <span className="text-zinc-400">{formatTime(duration)}</span>
            </div>
          </div>

          {/* Right: Speed, Audio Track, Subtitles, Fullscreen */}
          <div className="flex items-center gap-1.5 relative">
            {/* Playback speed */}
            <button
              onClick={() => {
                const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
                const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
                setPlaybackRate(next);
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs font-mono text-zinc-300 hover:text-white hover:bg-white/10"
              title="Playback Speed"
            >
              {playbackRate}x
            </button>

            {/* Audio Tracks */}
            {mediaInfo && mediaInfo.audioTracks.length > 1 && (
              <div className="relative">
                <button
                  onClick={() => {
                    setShowAudioMenu((v) => !v);
                    setShowSubMenu(false);
                  }}
                  className="p-2 rounded-lg text-zinc-300 hover:text-ember-400 hover:bg-white/10"
                  title="Audio Tracks"
                >
                  <AudioLines className="w-4 h-4" />
                </button>
                {showAudioMenu && (
                  <div className="absolute bottom-11 right-0 w-56 rounded-xl bg-surface-900/95 border border-white/15 shadow-2xl py-1.5 z-50">
                    <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-zinc-500">
                      Audio Track
                    </div>
                    {mediaInfo.audioTracks.map((t) => (
                      <button
                        key={t.index}
                        onClick={() => handleSelectAudio(t.index)}
                        className="w-full px-3 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                      >
                        <span className="truncate">{t.title}</span>
                        {selectedAudioTrack === t.index && (
                          <Check className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Subtitles */}
            <div className="relative">
              <button
                onClick={() => {
                  setShowSubMenu((v) => !v);
                  setShowAudioMenu(false);
                }}
                className={`p-2 rounded-lg hover:bg-white/10 ${
                  selectedSubTrack !== -1 ? 'text-ember-400' : 'text-zinc-300 hover:text-white'
                }`}
                title="Subtitles"
              >
                <Subtitles className="w-4 h-4" />
              </button>
              {showSubMenu && (
                <div className="absolute bottom-11 right-0 w-60 rounded-xl bg-surface-900/95 border border-white/15 shadow-2xl py-1.5 z-50">
                  <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-zinc-500">
                    Subtitles
                  </div>
                  <button
                    onClick={() => {
                      setSelectedSubTrack(-1);
                      setShowSubMenu(false);
                    }}
                    className="w-full px-3 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>Off</span>
                    {selectedSubTrack === -1 && (
                      <Check className="w-3.5 h-3.5 text-ember-400" />
                    )}
                  </button>
                  {mediaInfo?.subtitleTracks
                    .filter((t) => t.isText)
                    .map((t) => (
                      <button
                        key={t.index}
                        onClick={() => {
                          setSelectedSubTrack(t.index);
                          setShowSubMenu(false);
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                      >
                        <span className="truncate">{t.title}</span>
                        {selectedSubTrack === t.index && (
                          <Check className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                        )}
                      </button>
                    ))}
                  <div className="border-t border-white/10 mt-1 pt-1">
                    <button
                      onClick={handleLoadExternalSub}
                      className="w-full px-3 py-1.5 text-left text-xs text-ember-400 hover:bg-white/10"
                    >
                      + Load External (.srt / .ass / .vtt)
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Fullscreen */}
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10"
              title="Fullscreen (F)"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" />
              ) : (
                <Maximize className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
