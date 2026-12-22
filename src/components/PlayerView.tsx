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
  onBack: () => void;
  onSelectEpisode: (ep: Episode) => void;
  onSeriesUpdated: (updated: Series) => void;
  onOpenSettings: () => void;
}

export const PlayerView: React.FC<PlayerViewProps> = ({
  series,
  episode,
  settings,
  serverPort,
  onBack,
  onSelectEpisode,
  onSeriesUpdated,
  onOpenSettings,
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
  const [detectingWm, setDetectingWm] = useState(false);
  const [exporting, setExporting] = useState(false);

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

  const activeRegions = series.watermarks;
  const wmEnabled = series.watermarkRemovalEnabled;
  const wmMode = series.watermarkMode || settings.watermarkDefaultMode;

  // Keep fullscreen state synced with Electron window events
  useEffect(() => {
    return window.emberAPI.onFullscreenChange((fs) => setIsFullscreen(fs));
  }, []);

  // Probe media file whenever episode changes & prepare exact resume position
  useEffect(() => {
    let cancelled = false;
    introSkippedForEpRef.current = null;
    setSkippedToast(null);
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
    if (!serverPort) return '';
    if (useStream) {
      return getStreamVideoUrl(
        serverPort,
        episode.filePath,
        streamOffset,
        selectedAudioTrack,
        Boolean(mediaInfo?.needsVideoTranscode)
      );
    }
    return getDirectVideoUrl(serverPort, episode.filePath);
  }, [
    serverPort,
    useStream,
    episode.filePath,
    streamOffset,
    selectedAudioTrack,
    mediaInfo?.needsVideoTranscode,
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

  // Auto-hide controls on mouse inactivity
  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!wmEditMode && !showWatermarkPanel && !showEpisodes && !showIntroPopover) {
      hideTimerRef.current = window.setTimeout(() => {
        if (videoRef.current && !videoRef.current.paused) {
          setControlsVisible(false);
        }
      }, 2800);
    }
  }, [wmEditMode, showWatermarkPanel, showEpisodes, showIntroPopover]);

  useEffect(() => {
    if (wmEditMode || showWatermarkPanel || showEpisodes || showIntroPopover) {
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

  // Watermark handlers
  const persistWatermarks = async (
    nextRegions: WatermarkRegion[],
    nextEnabled = wmEnabled,
    nextMode: WatermarkMode = wmMode
  ) => {
    const updated = await window.emberAPI.updateWatermarks(
      series.id,
      nextRegions,
      nextEnabled,
      nextMode
    );
    if (updated) onSeriesUpdated(updated);
  };

  const handleToggleWm = () => {
    persistWatermarks(activeRegions, !wmEnabled, wmMode);
  };

  const handleDetectWm = async () => {
    setDetectingWm(true);
    try {
      // Sample current episode + up to 2 other episodes so shared/moving corner watermarks are detected accurately
      const samplePaths = [
        episode.filePath,
        ...series.episodes.filter((e) => e.id !== episode.id).slice(0, 2).map((e) => e.filePath),
      ];
      const detected = await window.emberAPI.detectWatermarks(samplePaths);
      if (detected.length > 0) {
        const manualKept = activeRegions.filter((r) => r.source === 'manual');
        await persistWatermarks([...detected, ...manualKept], true, wmMode);
        setWmEditMode(true);
      } else {
        showSeekFlash('No Corner Watermark Found');
      }
    } finally {
      setDetectingWm(false);
    }
  };

  const handleExportClean = async () => {
    if (!activeRegions.some((r) => r.enabled)) {
      alert('Please detect or draw at least one watermark box before exporting.');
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
        case 'Escape':
          if (wmEditMode) setWmEditMode(false);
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
        <WatermarkCanvas
          videoRef={videoRef}
          regions={activeRegions}
          enabled={wmEnabled}
          mode={wmMode}
          editMode={wmEditMode}
          onChangeRegions={(next) => persistWatermarks(next, true, wmMode)}
        />

        {/* Seek / Action center badge */}
        {seekBadge && (
          <div className="absolute z-30 pointer-events-none px-5 py-2.5 rounded-2xl bg-black/75 border border-ember-500/40 text-ember-300 font-semibold text-base shadow-2xl backdrop-blur-md">
            {seekBadge}
          </div>
        )}

        {/* Manual "Skip Intro" Button (when in button mode) */}
        {inIntroWindow && settings.introSkipMode === 'button' && episode.intro && (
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
        {skippedToast && (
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
              {series.title} • EP {episode.episodeNumber}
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

      {/* Watermark Control Floating Panel */}
      {showWatermarkPanel && (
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

          {/* Toggle + AI Detect + Draw Box */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleDetectWm}
              disabled={detectingWm}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-ember-500 to-ember-600 hover:from-ember-400 hover:to-ember-500 text-white text-xs font-medium disabled:opacity-50"
            >
              {detectingWm ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              {detectingWm ? 'Scanning...' : 'AI Detect'}
            </button>

            <button
              onClick={() => setWmEditMode((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
                wmEditMode
                  ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                  : 'bg-surface-850 border-white/10 text-zinc-200 hover:border-ember-500/50'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              {wmEditMode ? 'Done Editing' : 'Select Area'}
            </button>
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
                  onClick={() => persistWatermarks(activeRegions, wmEnabled, m.id)}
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
                onClick={() => persistWatermarks([], wmEnabled, wmMode)}
                className="text-xs text-red-400 hover:text-red-300"
              >
                Clear All
              </button>
            )}
          </div>

          {/* Export Clean Copy */}
          <button
            onClick={handleExportClean}
            disabled={exporting || !activeRegions.some((r) => r.enabled)}
            className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 hover:border-ember-500/50 text-xs font-medium text-zinc-200 disabled:opacity-40 transition-colors"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-ember-400" />
            ) : (
              <Download className="w-3.5 h-3.5 text-ember-400" />
            )}
            {exporting ? 'Exporting Clean Video...' : 'Export Watermark-Free Video'}
          </button>
        </div>
      )}

      {/* Intro Manual Adjustment Popover */}
      {showIntroPopover && (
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
      {showEpisodes && (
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
            {series.episodes.map((ep) => {
              const active = ep.id === episode.id;
              return (
                <button
                  key={ep.id}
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
                      {ep.intro ? ' • Intro Ready' : ''}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Controls Bar */}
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
    </div>
  );
};
