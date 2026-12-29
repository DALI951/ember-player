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
  Camera,
  Bookmark,
  Repeat,
  SlidersHorizontal,
  Moon,
  Pin,
  PictureInPicture2,
  Activity,
  Keyboard,
  Sun,
  FlipHorizontal2,
  RotateCwSquare,
  FolderOpen,
  Image as ImageIcon,
  MoreHorizontal,
  Trash2,
  Search,
  CheckCircle2,
  FastForward,
  Gauge,
  Minimize2,
  Maximize2,
  Mic,
  ListOrdered,
  Globe,
  MessageSquare,
  Zap,
} from 'lucide-react';
import {
  Anime4KMode,
  AppSettings,
  AudioPreset,
  Episode,
  MediaInfo,
  OnlineSubtitleResult,
  Series,
  SidecarSubtitle,
  SubtitleCue,
  VideoFilters,
  VideoPreset,
  WatermarkMode,
  WatermarkRegion,
} from '../types';
import {
  AUDIO_BANDS,
  AUDIO_PRESET_GAINS,
  buildVideoFilterCss,
  formatTime,
  getDirectVideoUrl,
  getExternalSubtitleUrl,
  getScrubFrameUrl,
  getStreamVideoUrl,
  getSubtitleUrl,
  VIDEO_PRESET_FILTERS,
} from '../utils/format';
import { WatermarkCanvas } from './WatermarkCanvas';
import { AssSubtitleLayer } from './AssSubtitleLayer';
import { ShortcutsOverlay, StatsHud, UpNextOverlay } from './PlayerOverlays';

type ActivePanel =
  | null
  | 'watermark'
  | 'intro'
  | 'episodes'
  | 'audio'
  | 'subtitles'
  | 'picture'
  | 'bookmarks'
  | 'tools'
  | 'speed'
  | 'dialogue-search';

type AspectMode = 'fit' | 'fill' | 'stretch' | '16:9' | '21:9';

interface PlayerViewProps {
  series: Series;
  episode: Episode;
  settings: AppSettings;
  serverPort: number;
  initialSeekTime?: number;
  isStandalone?: boolean;
  isFileMissing?: boolean;
  minimized?: boolean;
  onToggleMinimize?: () => void;
  onClosePlayer?: () => void;
  alwaysOnTop?: boolean;
  onToggleAlwaysOnTop?: () => void;
  onBack: () => void;
  onSelectEpisode: (ep: Episode, startAt?: number) => void;
  onSeriesUpdated: (updated: Series) => void;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onOpenSettings: () => void;
  onRelocateSeries: (seriesId: string) => Promise<void>;
  onWmEditModeChange?: (editing: boolean) => void;
  onNotify?: (msg: string) => void;
  isCleaning: boolean;
  isScanningIntros?: boolean;
  onScanIntros?: (seriesId: string, season?: string) => Promise<void>;
  onScanOutros?: (seriesId: string, season?: string) => Promise<void>;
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
  onGhostEraseSeries?: (seriesId: string, regions?: WatermarkRegion[]) => Promise<void>;
  onCancelClean: () => Promise<void>;
  onRegisterArgonHandler?: (
    handler:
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
  ) => void;
  onPlaybackStateChange?: (state: {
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
  }) => void;
}

const origCueTimes = new WeakMap<TextTrackCue, { start: number; end: number }>();

const LANG_ALIASES: Record<string, string> = {
  ja: 'jpn',
  jp: 'jpn',
  jpn: 'jpn',
  japanese: 'jpn',
  en: 'eng',
  eng: 'eng',
  english: 'eng',
  ar: 'ara',
  ara: 'ara',
  arabic: 'ara',
  fr: 'fra',
  fre: 'fra',
  fra: 'fra',
  french: 'fra',
  es: 'spa',
  spa: 'spa',
  spanish: 'spa',
  de: 'deu',
  ger: 'deu',
  deu: 'deu',
  german: 'deu',
  pt: 'por',
  por: 'por',
  it: 'ita',
  ita: 'ita',
  ru: 'rus',
  rus: 'rus',
  ko: 'kor',
  kor: 'kor',
  zh: 'zho',
  chi: 'zho',
  zho: 'zho',
};

function normalizeLangCode(lang?: string): string {
  const clean = (lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (!clean || clean === 'und') return '';
  return LANG_ALIASES[clean] || clean;
}

export const PlayerView: React.FC<PlayerViewProps> = ({
  series,
  episode,
  settings,
  serverPort,
  initialSeekTime,
  isStandalone = false,
  isFileMissing = false,
  minimized = false,
  onToggleMinimize,
  onClosePlayer,
  alwaysOnTop = false,
  onToggleAlwaysOnTop,
  onBack,
  onSelectEpisode,
  onSeriesUpdated,
  onUpdateSettings,
  onOpenSettings,
  onRelocateSeries,
  onWmEditModeChange,
  onNotify,
  isCleaning,
  isScanningIntros = false,
  onScanIntros,
  onScanOutros,
  onCinemaCleanEpisode,
  onCinemaCleanAll,
  onGhostEraseSeries,
  onCancelClean,
  onRegisterArgonHandler,
  onPlaybackStateChange,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const ambilightCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Web Audio API graph refs (6-band EQ + Compressor/Dialogue Boost + Delay + 200% Gain)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceMapRef = useRef<WeakMap<HTMLVideoElement, MediaElementAudioSourceNode>>(
    new WeakMap()
  );
  const eqNodesRef = useRef<BiquadFilterNode[]>([]);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const delayNodeRef = useRef<DelayNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);
  const [sidecarSubs, setSidecarSubs] = useState<SidecarSubtitle[]>([]);
  const [useStream, setUseStream] = useState(false);
  const [streamOffset, setStreamOffset] = useState(0);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState(0);
  const [selectedSubTrack, setSelectedSubTrack] = useState<number | 'external' | -1>(-1);
  const [externalSubPath, setExternalSubPath] = useState<string | null>(null);
  const [subDelayMs, setSubDelayMs] = useState(0);
  const [audioDelayMs, setAudioDelayMs] = useState(0);
  const [dialogueBoost, setDialogueBoost] = useState<boolean>(Boolean(settings.dialogueBoost));
  const [isHold2x, setIsHold2x] = useState(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdActiveRef = useRef<'space' | 'mouse' | null>(null);
  const preHoldRateRef = useRef<number>(1);
  const suppressClickRef = useRef<boolean>(false);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(episode.duration || 0);
  const [volume, setVolume] = useState(settings.defaultVolume); // 0 .. 2.0 (200% boost!)
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);

  // Video Picture & Transform state (+ #01 WebGL2 Anime4K Upscaler)
  const [videoPreset, setVideoPreset] = useState<VideoPreset>(settings.videoPreset || 'original');
  const [videoFilters, setVideoFilters] = useState<VideoFilters>(settings.videoFilters);
  const [anime4kMode, setAnime4kMode] = useState<Anime4KMode>(settings.anime4kMode || 'off');
  const [anime4kSplitCompare, setAnime4kSplitCompare] = useState<boolean>(
    Boolean(settings.anime4kSplitCompare)
  );
  const [aspectMode, setAspectMode] = useState<AspectMode>('fit');
  const [videoZoom, setVideoZoom] = useState(1);
  const [flipH, setFlipH] = useState(false);
  const [rotateDeg, setRotateDeg] = useState(0);

  // #02 Native libass .ASS/.SSA state
  const [assFailedForKey, setAssFailedForKey] = useState<string | null>(null);
  const [assStatus, setAssStatus] = useState<{ active: boolean; fontCount: number }>({
    active: false,
    fontCount: 0,
  });

  // #07 1-Click Online Subtitle Downloader state
  const [showOnlineSubs, setShowOnlineSubs] = useState(false);
  const [onlineSubLang, setOnlineSubLang] = useState('en');
  const [onlineSubResults, setOnlineSubResults] = useState<OnlineSubtitleResult[]>([]);
  const [onlineSubLoading, setOnlineSubLoading] = useState(false);
  const [onlineSubDownloadingId, setOnlineSubDownloadingId] = useState<string | null>(null);

  // #08 Subtitle-Text Scene Search ("Find That Line" Ctrl+F) state
  const [dialogueQuery, setDialogueQuery] = useState('');
  const [dialogueScope, setDialogueScope] = useState<'episode' | 'series'>('episode');
  const [dialogueHits, setDialogueHits] = useState<SubtitleCue[]>([]);
  const [dialogueLoading, setDialogueLoading] = useState(false);
  const dialogueInputRef = useRef<HTMLInputElement | null>(null);

  // #09 AniList / MAL Auto-Scrobble state
  const scrobbledEpIdRef = useRef<string | null>(null);
  const [scrobbleToast, setScrobbleToast] = useState<{
    message: string;
    previousAnilistProgress?: number;
  } | null>(null);

  // Audio EQ state
  const [audioPreset, setAudioPreset] = useState<AudioPreset>(settings.audioPreset || 'flat');
  const [audioEq, setAudioEq] = useState<number[]>(
    settings.audioEq?.length === 6 ? settings.audioEq : [0, 0, 0, 0, 0, 0]
  );

  // Power features state
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepOnEpEnd, setSleepOnEpEnd] = useState(false);
  const [sleepTickNow, setSleepTickNow] = useState(Date.now());
  const [showStatsHud, setShowStatsHud] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [epDrawerSearch, setEpDrawerSearch] = useState('');
  const [bookmarkLabel, setBookmarkLabel] = useState('');

  // Timeline hover scrubbing preview state
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState<number>(0);

  // Refs for reliable resume, watch tracking & progress saving
  const pendingResumeRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  const durationRef = useRef<number>(episode.duration || 0);
  const lastSavedRef = useRef<number>(-1);
  const watchSecondsAccumRef = useRef<number>(0);
  const completedLoggedRef = useRef<boolean>(false);

  // Controls visibility & single active floating panel
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<number | null>(null);
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);

  // Watermark states
  const [wmEditMode, setWmEditMode] = useState(false);
  const [saveWmToAnime, setSaveWmToAnime] = useState(true);
  const [tempRegions, setTempRegions] = useState<WatermarkRegion[] | null>(null);
  const [isDraggingWm, setIsDraggingWm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [videoVersion, setVideoVersion] = useState(0);

  // Intro / Outro skip states
  const [skippedToast, setSkippedToast] = useState<{ from: number; label: string } | null>(null);
  const introSkippedForEpRef = useRef<string | null>(null);
  const outroSkippedForEpRef = useRef<string | null>(null);

  // Center action flash pill
  const [seekBadge, setSeekBadge] = useState<string | null>(null);
  const seekBadgeTimerRef = useRef<number | null>(null);

  const togglePanel = (panel: ActivePanel) => {
    setActivePanel((cur) => (cur === panel ? null : panel));
  };

  const epIndex = useMemo(
    () => series.episodes.findIndex((e) => e.id === episode.id),
    [series.episodes, episode.id]
  );
  const isFillerEp = (ep: Episode) =>
    Boolean(series.skipFillers) && (ep.canonStatus === 'filler' || ep.canonStatus === 'recap');

  const prevEp = useMemo(() => {
    if (epIndex <= 0) return null;
    if (series.skipFillers) {
      for (let i = epIndex - 1; i >= 0; i--) {
        if (!isFillerEp(series.episodes[i])) return series.episodes[i];
      }
    }
    return series.episodes[epIndex - 1];
  }, [series.episodes, series.skipFillers, epIndex]);

  const nextEp = useMemo(() => {
    if (epIndex < 0 || epIndex >= series.episodes.length - 1) return null;
    if (series.skipFillers) {
      for (let i = epIndex + 1; i < series.episodes.length; i++) {
        if (!isFillerEp(series.episodes[i])) return series.episodes[i];
      }
    }
    return series.episodes[epIndex + 1];
  }, [series.episodes, series.skipFillers, epIndex]);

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

  // Notify parent when entering/leaving clean watermark box selection mode
  useEffect(() => {
    onWmEditModeChange?.(wmEditMode);
  }, [wmEditMode, onWmEditModeChange]);

  useEffect(() => {
    if (minimized) {
      setActivePanel(null);
      setWmEditMode(false);
      setShowShortcuts(false);
    }
  }, [minimized]);

  useEffect(() => {
    setDialogueBoost(Boolean(settings.dialogueBoost));
  }, [settings.dialogueBoost]);

  useEffect(() => {
    setAnime4kMode(settings.anime4kMode || 'off');
  }, [settings.anime4kMode]);

  useEffect(() => {
    setAnime4kSplitCompare(Boolean(settings.anime4kSplitCompare));
  }, [settings.anime4kSplitCompare]);

  // #08 Debounced Subtitle-Text Scene Search ("Find That Line")
  useEffect(() => {
    if (activePanel !== 'dialogue-search') return;
    window.setTimeout(() => dialogueInputRef.current?.focus(), 40);
    const q = dialogueQuery.trim();
    if (q.length < 2) {
      setDialogueHits([]);
      setDialogueLoading(false);
      return;
    }
    let cancelled = false;
    setDialogueLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const hits =
          dialogueScope === 'series' && !isStandalone
            ? await window.emberAPI.searchDialogueInSeries(series.id, q)
            : await window.emberAPI.searchDialogueInEpisode({
                videoFilePath: episode.filePath,
                query: q,
                trackIndex: typeof selectedSubTrack === 'number' && selectedSubTrack >= 0 ? selectedSubTrack : undefined,
                externalSubPath: selectedSubTrack === 'external' ? externalSubPath : null,
              });
        if (!cancelled) setDialogueHits(hits || []);
      } catch {
        if (!cancelled) setDialogueHits([]);
      } finally {
        if (!cancelled) setDialogueLoading(false);
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activePanel,
    dialogueQuery,
    dialogueScope,
    isStandalone,
    series.id,
    episode.filePath,
    selectedSubTrack,
    externalSubPath,
  ]);

  useEffect(() => {
    return () => {
      onWmEditModeChange?.(false);
    };
  }, [onWmEditModeChange]);

  useEffect(() => {
    return window.emberAPI.onFullscreenChange((fs) => setIsFullscreen(fs));
  }, []);

  // Probe media file + discover sidecar subtitles whenever episode changes,
  // automatically applying per-series preferred Audio & Subtitle language.
  useEffect(() => {
    let cancelled = false;
    introSkippedForEpRef.current = null;
    outroSkippedForEpRef.current = null;
    scrobbledEpIdRef.current =
      episode.scrobbledAnilist || episode.scrobbledMal ? episode.id : null;
    setScrobbleToast(null);
    setAssFailedForKey(null);
    setOnlineSubResults([]);
    setDialogueHits([]);
    completedLoggedRef.current = episode.watched;
    setSkippedToast(null);
    setTempRegions(null);
    setWmEditMode(false);
    setIsDraggingWm(false);
    setSelectedAudioTrack(0);
    setSelectedSubTrack(-1);
    setExternalSubPath(null);
    setSubDelayMs(0);
    setAudioDelayMs(0);
    setLoopA(null);
    setLoopB(null);
    setUpNextDismissed(false);

    const savedPos =
      typeof initialSeekTime === 'number' && initialSeekTime >= 0
        ? initialSeekTime
        : episode.lastPosition > 2 &&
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

    Promise.all([
      window.emberAPI.probeFile(episode.filePath).catch(() => null),
      window.emberAPI.findSidecarSubtitles(episode.filePath).catch(() => [] as SidecarSubtitle[]),
    ]).then(([info, foundSidecars]) => {
      if (cancelled) return;
      setSidecarSubs(foundSidecars);

      if (!info) {
        setMediaInfo(null);
        setUseStream(false);
        if (series.preferredSubLang !== 'off' && foundSidecars.length > 0) {
          setExternalSubPath(foundSidecars[0].filePath);
          setSelectedSubTrack('external');
        }
        return;
      }

      setMediaInfo(info);
      if (info.duration > 0) {
        setDuration(info.duration);
        durationRef.current = info.duration;
      }

      // 1) Auto-select preferred Audio track remembered for this series
      let chosenAudioIdx = 0;
      if (info.audioTracks.length > 1 && (series.preferredAudioLang || series.preferredAudioTitle)) {
        const prefLang = normalizeLangCode(series.preferredAudioLang);
        const prefTitle = (series.preferredAudioTitle || '').trim().toLowerCase();
        const match =
          (prefLang &&
            prefTitle &&
            info.audioTracks.find(
              (t) =>
                normalizeLangCode(t.language) === prefLang &&
                t.title.toLowerCase() === prefTitle
            )) ||
          (prefLang &&
            info.audioTracks.find((t) => normalizeLangCode(t.language) === prefLang)) ||
          (prefTitle &&
            info.audioTracks.find((t) => t.title.toLowerCase().includes(prefTitle)));
        if (match) {
          chosenAudioIdx = match.index;
        }
      }
      setSelectedAudioTrack(chosenAudioIdx);
      const shouldStream = info.needsRemux || chosenAudioIdx !== 0;
      setUseStream(shouldStream);

      // 2) Auto-select preferred Subtitle track remembered for this series
      const textSubs = info.subtitleTracks.filter((t) => t.isText);
      const prefSubLangRaw = (series.preferredSubLang || '').trim().toLowerCase();
      const prefSubTitle = (series.preferredSubTitle || '').trim().toLowerCase();

      if (prefSubLangRaw === 'off') {
        setSelectedSubTrack(-1);
        setExternalSubPath(null);
      } else if (prefSubLangRaw === 'external') {
        const matchingSidecar =
          (prefSubTitle &&
            foundSidecars.find(
              (s) =>
                s.label.toLowerCase().includes(prefSubTitle) ||
                s.filePath.toLowerCase().includes(prefSubTitle)
            )) ||
          foundSidecars[0];
        if (matchingSidecar) {
          setExternalSubPath(matchingSidecar.filePath);
          setSelectedSubTrack('external');
        } else if (textSubs.length > 0) {
          setSelectedSubTrack(textSubs[0].index);
        }
      } else if (prefSubLangRaw || prefSubTitle) {
        const normSubLang = normalizeLangCode(prefSubLangRaw);
        const matchedEmbedded =
          (normSubLang &&
            prefSubTitle &&
            textSubs.find(
              (t) =>
                normalizeLangCode(t.language) === normSubLang &&
                t.title.toLowerCase() === prefSubTitle
            )) ||
          (normSubLang &&
            textSubs.find((t) => normalizeLangCode(t.language) === normSubLang)) ||
          (prefSubTitle &&
            textSubs.find((t) => t.title.toLowerCase().includes(prefSubTitle)));
        if (matchedEmbedded) {
          setSelectedSubTrack(matchedEmbedded.index);
        } else {
          const matchedSidecar = foundSidecars.find(
            (s) =>
              (prefSubTitle && s.label.toLowerCase().includes(prefSubTitle)) ||
              (normSubLang && s.label.toLowerCase().includes(normSubLang))
          );
          if (matchedSidecar) {
            setExternalSubPath(matchedSidecar.filePath);
            setSelectedSubTrack('external');
          } else if (textSubs.length > 0) {
            setSelectedSubTrack(textSubs[0].index);
          } else if (foundSidecars.length > 0) {
            setExternalSubPath(foundSidecars[0].filePath);
            setSelectedSubTrack('external');
          }
        }
      } else if (textSubs.length > 0) {
        setSelectedSubTrack(textSubs[0].index);
      } else if (foundSidecars.length > 0) {
        setExternalSubPath(foundSidecars[0].filePath);
        setSelectedSubTrack('external');
      }

      const resumePos =
        typeof initialSeekTime === 'number' && initialSeekTime >= 0
          ? initialSeekTime
          : episode.lastPosition > 2 &&
            info.duration > 0 &&
            episode.lastPosition < info.duration - 10
          ? episode.lastPosition
          : 0;

      pendingResumeRef.current = resumePos;
      if (shouldStream) {
        setStreamOffset(resumePos);
      } else if (videoRef.current && videoRef.current.readyState >= 1 && resumePos > 0) {
        videoRef.current.currentTime = resumePos;
        pendingResumeRef.current = 0;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [episode.id, episode.filePath, initialSeekTime]);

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

  // Compute subtitle URL & detect whether active subtitle is native .ASS / .SSA (#02 libass)
  const isAssTrack = useMemo(() => {
    if (selectedSubTrack === 'external' && externalSubPath) {
      return /\.(ass|ssa)$/i.test(externalSubPath);
    }
    if (typeof selectedSubTrack === 'number' && selectedSubTrack >= 0) {
      const tr = mediaInfo?.subtitleTracks.find((t) => t.index === selectedSubTrack);
      return Boolean(tr && /^(ass|ssa)$/i.test(tr.codec || ''));
    }
    return false;
  }, [selectedSubTrack, externalSubPath, mediaInfo?.subtitleTracks]);

  const assKey = `${episode.id}:${String(selectedSubTrack)}:${externalSubPath || ''}:s=${
    useStream ? streamOffset : 0
  }`;
  const useNativeAss =
    !minimized &&
    !isFileMissing &&
    settings.nativeAssEnabled !== false &&
    isAssTrack &&
    assFailedForKey !== assKey;

  const assTimeOffsetSec = (useStream ? streamOffset : 0) - subDelayMs / 1000;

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

  // Connect Web Audio Engine (6-band EQ + Compressor/Dialogue Boost + Audio Delay + 200% Gain)
  const ensureAudioGraph = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    try {
      let ctx = audioCtxRef.current;
      if (!ctx) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;

        const bands = AUDIO_BANDS.map((b, idx) => {
          const filter = ctx!.createBiquadFilter();
          filter.type = idx === 0 ? 'lowshelf' : idx === AUDIO_BANDS.length - 1 ? 'highshelf' : 'peaking';
          filter.frequency.value = b.freq;
          filter.Q.value = 1.0;
          const boostOffset = dialogueBoost && (idx === 3 || idx === 4) ? 2.5 : 0;
          filter.gain.value = (audioEq[idx] || 0) + boostOffset;
          return filter;
        });

        const compressor = ctx.createDynamicsCompressor();
        if (audioPreset === 'night') {
          compressor.threshold.value = -28;
          compressor.knee.value = 18;
          compressor.ratio.value = 8;
        } else if (dialogueBoost) {
          compressor.threshold.value = -26;
          compressor.knee.value = 24;
          compressor.ratio.value = 6;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.18;
        } else {
          compressor.threshold.value = 0;
          compressor.knee.value = 18;
          compressor.ratio.value = 1;
        }

        const delay = ctx.createDelay(3.0);
        delay.delayTime.value = Math.max(0, Math.min(2.5, audioDelayMs / 1000));

        const gain = ctx.createGain();
        gain.gain.value = muted ? 0 : volume;

        for (let i = 0; i < bands.length - 1; i++) {
          bands[i].connect(bands[i + 1]);
        }
        bands[bands.length - 1].connect(compressor);
        compressor.connect(delay);
        delay.connect(gain);
        gain.connect(ctx.destination);

        eqNodesRef.current = bands;
        compressorRef.current = compressor;
        delayNodeRef.current = delay;
        gainNodeRef.current = gain;
      }

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      if (!audioSourceMapRef.current.has(video) && eqNodesRef.current.length > 0) {
        const source = ctx.createMediaElementSource(video);
        source.connect(eqNodesRef.current[0]);
        audioSourceMapRef.current.set(video, source);
        video.volume = 1;
        if (gainNodeRef.current) {
          gainNodeRef.current.gain.value = muted ? 0 : volume;
        }
      }
    } catch {
      // Fallback safely to native video volume
    }
  }, [audioEq, audioPreset, dialogueBoost, audioDelayMs, muted, volume]);

  // Sync volume & Web Audio Gain (per mounted <video> element)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (volume > 1 && !audioSourceMapRef.current.has(v)) {
      ensureAudioGraph();
    }
    if (audioSourceMapRef.current.has(v) && gainNodeRef.current) {
      v.volume = 1;
      gainNodeRef.current.gain.value = muted ? 0 : volume;
    } else {
      v.volume = muted ? 0 : Math.min(1, volume);
    }
  }, [volume, muted, videoSrc, ensureAudioGraph]);

  // Sync EQ gains, Night Compressor, Dialogue Boost, and Audio Sync Delay live
  useEffect(() => {
    const v = videoRef.current;
    const hasCustomAudio =
      audioPreset !== 'flat' ||
      audioEq.some((g) => g !== 0) ||
      dialogueBoost ||
      audioDelayMs > 0;
    if (v && hasCustomAudio && !audioSourceMapRef.current.has(v)) {
      ensureAudioGraph();
    }
    eqNodesRef.current.forEach((node, idx) => {
      const boostOffset = dialogueBoost && (idx === 3 || idx === 4) ? 2.5 : 0;
      node.gain.value = (audioEq[idx] || 0) + boostOffset;
    });
    if (compressorRef.current) {
      if (audioPreset === 'night') {
        compressorRef.current.threshold.value = -28;
        compressorRef.current.knee.value = 18;
        compressorRef.current.ratio.value = 8;
      } else if (dialogueBoost) {
        compressorRef.current.threshold.value = -26;
        compressorRef.current.knee.value = 24;
        compressorRef.current.ratio.value = 6;
        compressorRef.current.attack.value = 0.005;
        compressorRef.current.release.value = 0.18;
      } else {
        compressorRef.current.threshold.value = 0;
        compressorRef.current.knee.value = 18;
        compressorRef.current.ratio.value = 1;
      }
    }
    if (delayNodeRef.current) {
      delayNodeRef.current.delayTime.value = Math.max(0, Math.min(2.5, audioDelayMs / 1000));
    }
  }, [audioEq, audioPreset, dialogueBoost, audioDelayMs, videoSrc, ensureAudioGraph]);

  // Sync playback rate (without clobbering active Hold-to-2x)
  useEffect(() => {
    const v = videoRef.current;
    if (v && !holdActiveRef.current) v.playbackRate = playbackRate;
  }, [playbackRate, videoSrc]);

  // Real-time Subtitle Delay Cue Shifting (instant Z / X sync!)
  const applySubDelayToTrack = useCallback((delayMs: number) => {
    const v = videoRef.current;
    if (!v || !v.textTracks || v.textTracks.length === 0) return;
    const track = v.textTracks[0];
    if (!track) return;
    track.mode = 'showing';
    if (!track.cues) return;
    const shiftSec = delayMs / 1000;
    for (let i = 0; i < track.cues.length; i++) {
      const cue = track.cues[i];
      let orig = origCueTimes.get(cue);
      if (!orig) {
        orig = { start: cue.startTime, end: cue.endTime };
        origCueTimes.set(cue, orig);
      }
      const nextStart = Math.max(0, orig.start + shiftSec);
      const nextEnd = Math.max(nextStart + 0.1, orig.end + shiftSec);
      try {
        cue.startTime = nextStart;
        cue.endTime = nextEnd;
      } catch {
        // ignore immutable cues
      }
    }
  }, []);

  useEffect(() => {
    applySubDelayToTrack(subDelayMs);
  }, [subDelayMs, applySubDelayToTrack]);

  // Real-Time Ambilight Cinema Glow loop (low-overhead 10Hz sampling)
  useEffect(() => {
    if (!settings.ambilightEnabled || wmEditMode || isFileMissing) return;
    const timer = window.setInterval(() => {
      const v = videoRef.current;
      const canvas = ambilightCanvasRef.current;
      if (!v || !canvas || v.paused || v.readyState < 2) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      try {
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      } catch {
        // ignore cross-origin or empty frame
      }
    }, 110);
    return () => window.clearInterval(timer);
  }, [settings.ambilightEnabled, wmEditMode, isFileMissing]);

  // Sleep Timer watcher
  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setSleepTickNow(now);
      if (now >= sleepTimerEndsAt) {
        videoRef.current?.pause();
        setSleepTimerEndsAt(null);
        showSeekFlash('Sleep Timer — Paused');
        onNotify?.('Sleep timer expired — playback paused.');
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimerEndsAt, onNotify]);

  // Progress save & watch-time analytics ticker
  const saveCurrentProgress = useCallback(
    (force = false) => {
      if (isStandalone) return;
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
    [isStandalone, series.id, episode.id, onSeriesUpdated]
  );

  useEffect(() => {
    const saveInt = window.setInterval(() => saveCurrentProgress(false), 3000);
    const watchInt = window.setInterval(() => {
      if (isStandalone) return;
      const v = videoRef.current;
      if (v && !v.paused && !v.ended) {
        watchSecondsAccumRef.current += 5;
        if (watchSecondsAccumRef.current >= 15) {
          const delta = watchSecondsAccumRef.current;
          watchSecondsAccumRef.current = 0;
          window.emberAPI.recordWatchTime(series.id, delta, false).catch(() => {});
        }
      }
    }, 5000);

    const handleUnload = () => saveCurrentProgress(true);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.clearInterval(saveInt);
      window.clearInterval(watchInt);
      window.removeEventListener('beforeunload', handleUnload);
      if (!isStandalone && watchSecondsAccumRef.current > 3) {
        window.emberAPI
          .recordWatchTime(series.id, watchSecondsAccumRef.current, false)
          .catch(() => {});
        watchSecondsAccumRef.current = 0;
      }
      saveCurrentProgress(true);
    };
  }, [saveCurrentProgress, isStandalone, series.id]);

  const showSeekFlash = (label: string) => {
    setSeekBadge(label);
    if (seekBadgeTimerRef.current) window.clearTimeout(seekBadgeTimerRef.current);
    seekBadgeTimerRef.current = window.setTimeout(() => setSeekBadge(null), 800);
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

  const frameStep = useCallback(
    (frames: number) => {
      const v = videoRef.current;
      if (!v) return;
      if (!v.paused) v.pause();
      const fps = mediaInfo?.fps || 23.976;
      const stepSec = frames / fps;
      seekTo(currentTime + stepSec);
      showSeekFlash(frames > 0 ? '+1 Frame' : '-1 Frame');
    },
    [currentTime, mediaInfo?.fps, seekTo]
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

  const togglePiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await v.requestPictureInPicture();
      }
    } catch {
      showSeekFlash('PiP Unavailable');
    }
  }, []);

  // Capture current video frame (with filters!) as DataURL
  const captureFrameDataUrl = useCallback(
    (maxWidth = 0): string | null => {
      const v = videoRef.current;
      if (!v || v.videoWidth === 0 || v.videoHeight === 0) return null;
      const scale = maxWidth > 0 && v.videoWidth > maxWidth ? maxWidth / v.videoWidth : 1;
      const w = Math.round(v.videoWidth * scale);
      const h = Math.round(v.videoHeight * scale);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      const filterCss = buildVideoFilterCss(videoFilters);
      if (filterCss !== 'none') ctx.filter = filterCss;
      ctx.drawImage(v, 0, 0, w, h);
      return c.toDataURL(maxWidth > 0 ? 'image/jpeg' : 'image/png', 0.85);
    },
    [videoFilters]
  );

  const handleTakeScreenshot = useCallback(async () => {
    const dataUrl = captureFrameDataUrl(0);
    if (!dataUrl) return;
    try {
      const res = await window.emberAPI.saveScreenshot({
        dataUrl,
        seriesTitle: series.title,
        episodeNumber: episode.episodeNumber,
        timeSeconds: currentTimeRef.current,
      });
      showSeekFlash('Screenshot Saved');
      onNotify?.(`Screenshot saved to Pictures/Ember Player Screenshots (${res.filePath.split(/[\\/]/).pop()})`);
    } catch {
      showSeekFlash('Screenshot Failed');
    }
  }, [captureFrameDataUrl, series.title, episode.episodeNumber, onNotify]);

  const handleSetFrameAsCover = useCallback(async () => {
    if (isStandalone) return;
    const dataUrl = captureFrameDataUrl(960);
    if (!dataUrl) return;
    const updated = await window.emberAPI.saveSeriesCoverFromDataUrl(series.id, dataUrl);
    if (updated) {
      onSeriesUpdated(updated);
      showSeekFlash('Cover Updated!');
      onNotify?.(`Updated cover artwork for "${series.title}"`);
    }
  }, [captureFrameDataUrl, isStandalone, series.id, series.title, onSeriesUpdated, onNotify]);

  const handleAddBookmark = useCallback(
    async (customLabel?: string) => {
      if (isStandalone) {
        showSeekFlash('Import to save bookmarks');
        return;
      }
      const thumbDataUrl = captureFrameDataUrl(360) || undefined;
      const time = currentTimeRef.current;
      const label =
        (customLabel ?? bookmarkLabel).trim() || `Moment at ${formatTime(time)}`;
      const updated = await window.emberAPI.addBookmark(series.id, episode.id, {
        time,
        label,
        thumbDataUrl,
      });
      if (updated) {
        onSeriesUpdated(updated);
        setBookmarkLabel('');
        showSeekFlash(`Pinned ${formatTime(time)}`);
      }
    },
    [isStandalone, captureFrameDataUrl, bookmarkLabel, series.id, episode.id, onSeriesUpdated]
  );

  // Report live playback snapshot (throttled to whole-second currentTime changes) to Argon Bridge
  const wholeSecond = Math.floor(currentTime);
  useEffect(() => {
    onPlaybackStateChange?.({
      playing,
      currentTime: Math.round(currentTimeRef.current * 10) / 10,
      duration: Math.round((duration || 0) * 10) / 10,
      volume: Math.round(volume * 100) / 100,
      muted,
      playbackRate,
      isFullscreen,
      hasIntro: Boolean(episode.intro),
      hasOutro: Boolean(episode.outro),
      aspectMode,
      videoZoom,
      flipH,
      rotateDeg,
      loopA,
      loopB,
      sleepTimerEndsAt,
      sleepOnEpEnd,
      selectedAudioTrack,
      selectedSubTrack,
      externalSubPath,
      subDelayMs,
      audioPreset,
      videoPreset,
      activePanel,
      showStatsHud,
    });
  }, [
    onPlaybackStateChange,
    playing,
    wholeSecond,
    duration,
    volume,
    muted,
    playbackRate,
    isFullscreen,
    episode.intro,
    episode.outro,
    aspectMode,
    videoZoom,
    flipH,
    rotateDeg,
    loopA,
    loopB,
    sleepTimerEndsAt,
    sleepOnEpEnd,
    selectedAudioTrack,
    selectedSubTrack,
    externalSubPath,
    subDelayMs,
    audioPreset,
    videoPreset,
    activePanel,
    showStatsHud,
  ]);

  // Register live Argon playback, tracks, screenshot, cover, & bookmark command handler
  useEffect(() => {
    if (!onRegisterArgonHandler) return;
    const handler = async (
      action: string,
      payload: Record<string, unknown>
    ): Promise<{
      ok: boolean;
      message?: string;
      data?: Record<string, unknown>;
      error?: string;
      statusCode?: number;
    }> => {
      if (action === 'get_player_tracks') {
        return {
          ok: true,
          message: mediaInfo
            ? `${mediaInfo.audioTracks.length} audio tracks, ${mediaInfo.subtitleTracks.length} embedded subs, ${sidecarSubs.length} sidecar subs.`
            : 'Media info is still loading.',
          data: {
            mediaInfo,
            sidecarSubtitles: sidecarSubs,
            selectedAudioTrack,
            selectedSubTrack,
            externalSubPath,
            subDelayMs,
          },
        };
      }

      if (action === 'add_bookmark') {
        if (isStandalone) {
          return {
            ok: false,
            statusCode: 400,
            error: 'Bookmarks require the video to be part of a library series.',
          };
        }
        const targetTime =
          typeof payload.time === 'number' && Number.isFinite(payload.time) && payload.time >= 0
            ? payload.time
            : currentTimeRef.current;
        const label =
          typeof payload.label === 'string' && payload.label.trim()
            ? payload.label.trim()
            : `Moment at ${formatTime(targetTime)}`;
        const thumbDataUrl = captureFrameDataUrl(360) || undefined;
        const updated = await window.emberAPI.addBookmark(series.id, episode.id, {
          time: targetTime,
          label,
          thumbDataUrl,
        });
        if (!updated) {
          return { ok: false, statusCode: 500, error: 'Failed to save bookmark.' };
        }
        onSeriesUpdated(updated);
        showSeekFlash(`Pinned ${formatTime(targetTime)}`);
        return {
          ok: true,
          message: `Bookmarked "${label}" at ${formatTime(targetTime)}.`,
          data: { seriesId: series.id, episodeId: episode.id, time: targetTime, label },
        };
      }

      if (action !== 'playback_control') {
        return { ok: false, statusCode: 400, error: `Unsupported player action "${action}".` };
      }

      const subAction = String(payload.action || '');
      const v = videoRef.current;

      switch (subAction) {
        case 'play': {
          if (!v) return { ok: false, statusCode: 400, error: 'Video element not ready.' };
          await v.play().catch(() => {});
          return { ok: true, message: 'Playback resumed.', data: { playing: true } };
        }
        case 'pause': {
          if (!v) return { ok: false, statusCode: 400, error: 'Video element not ready.' };
          v.pause();
          return { ok: true, message: 'Playback paused.', data: { playing: false } };
        }
        case 'toggle': {
          if (!v) return { ok: false, statusCode: 400, error: 'Video element not ready.' };
          const willPlay = v.paused;
          if (willPlay) await v.play().catch(() => {});
          else v.pause();
          return {
            ok: true,
            message: willPlay ? 'Playback resumed.' : 'Playback paused.',
            data: { playing: willPlay },
          };
        }
        case 'next_episode': {
          if (!nextEp) {
            return { ok: false, statusCode: 400, error: 'Already on the last episode.' };
          }
          onSelectEpisode(nextEp);
          return {
            ok: true,
            message: `Switched to Episode ${nextEp.episodeNumber}: ${nextEp.title}.`,
            data: { episodeId: nextEp.id, episodeNumber: nextEp.episodeNumber, title: nextEp.title },
          };
        }
        case 'prev_episode': {
          if (!prevEp) {
            return { ok: false, statusCode: 400, error: 'Already on the first episode.' };
          }
          onSelectEpisode(prevEp);
          return {
            ok: true,
            message: `Switched to Episode ${prevEp.episodeNumber}: ${prevEp.title}.`,
            data: { episodeId: prevEp.id, episodeNumber: prevEp.episodeNumber, title: prevEp.title },
          };
        }
        case 'seek': {
          if (typeof payload.seconds !== 'number' || !Number.isFinite(payload.seconds)) {
            return { ok: false, statusCode: 400, error: 'Provide numeric "seconds" for seek.' };
          }
          seekTo(payload.seconds);
          showSeekFlash(formatTime(payload.seconds));
          return {
            ok: true,
            message: `Seeked to ${formatTime(payload.seconds)}.`,
            data: { currentTime: payload.seconds },
          };
        }
        case 'seek_relative': {
          const delta =
            typeof payload.seconds === 'number' && Number.isFinite(payload.seconds)
              ? payload.seconds
              : settings.seekSeconds;
          const target = Math.max(0, Math.min(duration || 999999, currentTimeRef.current + delta));
          seekTo(target);
          showSeekFlash(delta >= 0 ? `+${delta}s` : `${delta}s`);
          return {
            ok: true,
            message: `Seeked ${delta >= 0 ? 'forward' : 'backward'} ${Math.abs(delta)} seconds to ${formatTime(target)}.`,
            data: { currentTime: target, delta },
          };
        }
        case 'frame_forward': {
          frameStep(1);
          return { ok: true, message: 'Stepped forward 1 frame.', data: { frameDelta: 1 } };
        }
        case 'frame_backward': {
          frameStep(-1);
          return { ok: true, message: 'Stepped backward 1 frame.', data: { frameDelta: -1 } };
        }
        case 'skip_intro': {
          if (!episode.intro) {
            return { ok: false, statusCode: 400, error: 'No intro segment detected for this episode.' };
          }
          seekTo(episode.intro.end);
          showSeekFlash('Skipped Intro');
          return {
            ok: true,
            message: `Skipped intro to ${formatTime(episode.intro.end)}.`,
            data: { currentTime: episode.intro.end },
          };
        }
        case 'skip_outro': {
          if (!episode.outro) {
            return { ok: false, statusCode: 400, error: 'No outro segment detected for this episode.' };
          }
          seekTo(episode.outro.end);
          showSeekFlash('Skipped Outro');
          return {
            ok: true,
            message: `Skipped outro to ${formatTime(episode.outro.end)}.`,
            data: { currentTime: episode.outro.end },
          };
        }
        case 'set_volume': {
          if (typeof payload.volume !== 'number' || !Number.isFinite(payload.volume)) {
            return { ok: false, statusCode: 400, error: 'Provide numeric "volume" (0..200 or 0..2).' };
          }
          const normalized = payload.volume > 2 ? payload.volume / 100 : payload.volume;
          const clamped = Math.max(0, Math.min(2, normalized));
          setVolume(clamped);
          if (clamped > 0 && muted) setMuted(false);
          const pct = Math.round(clamped * 100);
          showSeekFlash(`Volume ${pct}%`);
          return { ok: true, message: `Volume set to ${pct}%.`, data: { volume: clamped, percent: pct } };
        }
        case 'mute': {
          setMuted(true);
          showSeekFlash('Muted');
          return { ok: true, message: 'Audio muted.', data: { muted: true } };
        }
        case 'unmute': {
          setMuted(false);
          showSeekFlash('Unmuted');
          return { ok: true, message: 'Audio unmuted.', data: { muted: false } };
        }
        case 'toggle_mute': {
          const nextMuted = !muted;
          setMuted(nextMuted);
          showSeekFlash(nextMuted ? 'Muted' : 'Unmuted');
          return {
            ok: true,
            message: nextMuted ? 'Audio muted.' : 'Audio unmuted.',
            data: { muted: nextMuted },
          };
        }
        case 'set_audio_track': {
          const idx = Number(payload.trackIndex);
          if (!Number.isInteger(idx) || idx < 0) {
            return { ok: false, statusCode: 400, error: 'Provide a non-negative integer "trackIndex".' };
          }
          setSelectedAudioTrack(idx);
          if (idx > 0 && !useStream) {
            setStreamOffset(currentTimeRef.current);
            setUseStream(true);
          }
          showSeekFlash(`Audio Track #${idx + 1}`);
          return { ok: true, message: `Switched to audio track ${idx + 1}.`, data: { trackIndex: idx } };
        }
        case 'set_audio_preset': {
          const preset = String(payload.preset || '') as AudioPreset;
          if (!AUDIO_PRESET_GAINS[preset]) {
            return {
              ok: false,
              statusCode: 400,
              error: `Invalid audio preset "${preset}". Use: flat, cinema, vocal, bass, night.`,
            };
          }
          const gains = [...AUDIO_PRESET_GAINS[preset].gains];
          setAudioPreset(preset);
          setAudioEq(gains);
          onUpdateSettings({ audioPreset: preset, audioEq: gains }).catch(() => {});
          showSeekFlash(`Audio: ${preset}`);
          return { ok: true, message: `Audio preset set to ${preset}.`, data: { audioPreset: preset, audioEq: gains } };
        }
        case 'set_audio_eq': {
          if (!Array.isArray(payload.eq) || payload.eq.length !== 6) {
            return { ok: false, statusCode: 400, error: 'Provide "eq" as an array of 6 numbers (-12..12).' };
          }
          const gains = payload.eq.map((g) => Math.max(-12, Math.min(12, Number(g) || 0)));
          setAudioEq(gains);
          onUpdateSettings({ audioEq: gains }).catch(() => {});
          return { ok: true, message: 'Updated 6-band audio equalizer.', data: { audioEq: gains } };
        }
        case 'set_speed': {
          if (typeof payload.speed !== 'number' || !Number.isFinite(payload.speed)) {
            return { ok: false, statusCode: 400, error: 'Provide numeric "speed" (0.25..4.0).' };
          }
          const clamped = Math.max(0.25, Math.min(4, payload.speed));
          setPlaybackRate(clamped);
          showSeekFlash(`${clamped}x`);
          return { ok: true, message: `Playback speed set to ${clamped}x.`, data: { playbackRate: clamped } };
        }
        case 'set_subtitle_track': {
          const idx = Number(payload.trackIndex);
          if (!Number.isInteger(idx) || idx < -1) {
            return { ok: false, statusCode: 400, error: 'Provide integer "trackIndex" (-1 for off, 0+ for track).' };
          }
          setSelectedSubTrack(idx);
          showSeekFlash(idx === -1 ? 'Subtitles Off' : `Subtitles #${idx + 1}`);
          return {
            ok: true,
            message: idx === -1 ? 'Subtitles disabled.' : `Selected subtitle track ${idx + 1}.`,
            data: { trackIndex: idx },
          };
        }
        case 'load_external_subtitle': {
          const subPath = String(payload.filePath || '').trim();
          if (!subPath) {
            return { ok: false, statusCode: 400, error: 'Provide "filePath" for external subtitle.' };
          }
          setExternalSubPath(subPath);
          setSelectedSubTrack('external');
          showSeekFlash('External Subtitles Loaded');
          return {
            ok: true,
            message: `Loaded external subtitle "${subPath.split(/[\\/]/).pop()}".`,
            data: { externalSubPath: subPath },
          };
        }
        case 'set_subtitle_delay': {
          const ms = Number(payload.delayMs);
          if (!Number.isFinite(ms)) {
            return { ok: false, statusCode: 400, error: 'Provide numeric "delayMs".' };
          }
          setSubDelayMs(Math.round(ms));
          showSeekFlash(`Sub Delay ${ms >= 0 ? '+' : ''}${Math.round(ms)}ms`);
          return { ok: true, message: `Subtitle delay set to ${Math.round(ms)}ms.`, data: { delayMs: Math.round(ms) } };
        }
        case 'set_video_preset': {
          const preset = String(payload.preset || '') as VideoPreset;
          if (!VIDEO_PRESET_FILTERS[preset]) {
            return {
              ok: false,
              statusCode: 400,
              error: `Invalid video preset "${preset}". Use: original, anime-vivid, cinema, oled, night, hdr.`,
            };
          }
          const filters = { ...VIDEO_PRESET_FILTERS[preset].filters };
          setVideoPreset(preset);
          setVideoFilters(filters);
          onUpdateSettings({ videoPreset: preset, videoFilters: filters }).catch(() => {});
          showSeekFlash(`Picture: ${preset}`);
          return { ok: true, message: `Video picture preset set to ${preset}.`, data: { videoPreset: preset, videoFilters: filters } };
        }
        case 'set_video_filters': {
          if (!payload.filters || typeof payload.filters !== 'object' || Array.isArray(payload.filters)) {
            return { ok: false, statusCode: 400, error: 'Provide "filters" object.' };
          }
          const pf = payload.filters as Partial<VideoFilters>;
          const next: VideoFilters = {
            brightness: typeof pf.brightness === 'number' ? pf.brightness : videoFilters.brightness,
            contrast: typeof pf.contrast === 'number' ? pf.contrast : videoFilters.contrast,
            saturate: typeof pf.saturate === 'number' ? pf.saturate : videoFilters.saturate,
            hue: typeof pf.hue === 'number' ? pf.hue : videoFilters.hue,
            warmth: typeof pf.warmth === 'number' ? pf.warmth : videoFilters.warmth,
            sharpen: typeof pf.sharpen === 'number' ? pf.sharpen : videoFilters.sharpen,
          };
          setVideoFilters(next);
          onUpdateSettings({ videoFilters: next }).catch(() => {});
          return { ok: true, message: 'Updated video picture filters.', data: { videoFilters: next } };
        }
        case 'set_aspect_mode': {
          const mode = String(payload.aspectMode || '') as AspectMode;
          if (!['fit', 'fill', 'stretch', '16:9', '21:9'].includes(mode)) {
            return { ok: false, statusCode: 400, error: 'Invalid "aspectMode". Use: fit, fill, stretch, 16:9, 21:9.' };
          }
          setAspectMode(mode);
          showSeekFlash(`Aspect: ${mode}`);
          return { ok: true, message: `Aspect ratio mode set to ${mode}.`, data: { aspectMode: mode } };
        }
        case 'set_zoom': {
          const z = Number(payload.zoom);
          if (!Number.isFinite(z)) {
            return { ok: false, statusCode: 400, error: 'Provide numeric "zoom" (0.5..3.0).' };
          }
          const clamped = Math.max(0.5, Math.min(3, Math.round(z * 100) / 100));
          setVideoZoom(clamped);
          showSeekFlash(`Zoom ${Math.round(clamped * 100)}%`);
          return { ok: true, message: `Video zoom set to ${Math.round(clamped * 100)}%.`, data: { videoZoom: clamped } };
        }
        case 'toggle_flip': {
          const nextFlip = !flipH;
          setFlipH(nextFlip);
          showSeekFlash(nextFlip ? 'Flipped Horizontal' : 'Normal Orientation');
          return { ok: true, message: nextFlip ? 'Flipped video horizontally.' : 'Restored normal orientation.', data: { flipH: nextFlip } };
        }
        case 'rotate': {
          const nextDeg =
            typeof payload.degrees === 'number' && Number.isFinite(payload.degrees)
              ? ((Math.round(payload.degrees / 90) * 90) % 360 + 360) % 360
              : (rotateDeg + 90) % 360;
          setRotateDeg(nextDeg);
          showSeekFlash(`Rotate ${nextDeg}°`);
          return { ok: true, message: `Rotated video to ${nextDeg} degrees.`, data: { rotateDeg: nextDeg } };
        }
        case 'reset_picture': {
          const orig = { ...VIDEO_PRESET_FILTERS.original.filters };
          setVideoPreset('original');
          setVideoFilters(orig);
          setAspectMode('fit');
          setVideoZoom(1);
          setFlipH(false);
          setRotateDeg(0);
          onUpdateSettings({ videoPreset: 'original', videoFilters: orig }).catch(() => {});
          showSeekFlash('Picture Reset');
          return { ok: true, message: 'Reset video picture, zoom, aspect, and rotation to defaults.', data: { reset: true } };
        }
        case 'take_screenshot': {
          const dataUrl = captureFrameDataUrl(0);
          if (!dataUrl) {
            return { ok: false, statusCode: 400, error: 'Video frame is not ready for screenshot.' };
          }
          const res = await window.emberAPI.saveScreenshot({
            dataUrl,
            seriesTitle: series.title,
            episodeNumber: episode.episodeNumber,
            timeSeconds: currentTimeRef.current,
          });
          showSeekFlash('Screenshot Saved');
          onNotify?.(`Screenshot saved (${res.filePath.split(/[\\/]/).pop()})`);
          return {
            ok: true,
            message: `Saved screenshot to "${res.filePath}".`,
            data: { filePath: res.filePath },
          };
        }
        case 'set_frame_as_cover': {
          if (isStandalone) {
            return { ok: false, statusCode: 400, error: 'Cannot set series cover in standalone quick-play mode.' };
          }
          const dataUrl = captureFrameDataUrl(960);
          if (!dataUrl) {
            return { ok: false, statusCode: 400, error: 'Video frame is not ready to capture cover.' };
          }
          const updated = await window.emberAPI.saveSeriesCoverFromDataUrl(series.id, dataUrl);
          if (!updated) {
            return { ok: false, statusCode: 500, error: 'Failed to save cover artwork.' };
          }
          onSeriesUpdated(updated);
          showSeekFlash('Cover Updated!');
          onNotify?.(`Updated cover artwork for "${series.title}"`);
          return {
            ok: true,
            message: `Set current video frame as cover photo for "${series.title}".`,
            data: { seriesId: series.id, customCoverPath: updated.customCoverPath || null },
          };
        }
        case 'toggle_pip': {
          await togglePiP();
          return { ok: true, message: 'Toggled Picture-in-Picture mode.', data: { action: 'toggle_pip' } };
        }
        case 'toggle_fullscreen': {
          const nextFs = await window.emberAPI.toggleFullscreen();
          setIsFullscreen(nextFs);
          return {
            ok: true,
            message: nextFs ? 'Entered fullscreen.' : 'Exited fullscreen.',
            data: { isFullscreen: nextFs },
          };
        }
        case 'toggle_stats_hud': {
          const nextHud = !showStatsHud;
          setShowStatsHud(nextHud);
          return { ok: true, message: nextHud ? 'Opened Stats HUD.' : 'Closed Stats HUD.', data: { showStatsHud: nextHud } };
        }
        case 'toggle_shortcuts': {
          const nextSh = !showShortcuts;
          setShowShortcuts(nextSh);
          return { ok: true, message: nextSh ? 'Opened shortcuts overlay.' : 'Closed shortcuts overlay.', data: { showShortcuts: nextSh } };
        }
        case 'set_ab_loop': {
          if (Boolean(payload.clear)) {
            setLoopA(null);
            setLoopB(null);
            showSeekFlash('A–B Loop Cleared');
            return { ok: true, message: 'Cleared A–B loop.', data: { loopA: null, loopB: null } };
          }
          const a = typeof payload.loopA === 'number' ? payload.loopA : loopA ?? currentTimeRef.current;
          const b = typeof payload.loopB === 'number' ? payload.loopB : loopB;
          setLoopA(a);
          if (typeof b === 'number' && b > a + 0.3) {
            setLoopB(b);
            showSeekFlash(`Loop ${formatTime(a)}–${formatTime(b)}`);
            return { ok: true, message: `Set A–B loop from ${formatTime(a)} to ${formatTime(b)}.`, data: { loopA: a, loopB: b } };
          }
          setLoopB(null);
          showSeekFlash(`Loop A: ${formatTime(a)}`);
          return { ok: true, message: `Set loop start point A at ${formatTime(a)}.`, data: { loopA: a, loopB: null } };
        }
        case 'set_sleep_timer': {
          if (Boolean(payload.clear)) {
            setSleepTimerEndsAt(null);
            setSleepOnEpEnd(false);
            showSeekFlash('Sleep Timer Cleared');
            return { ok: true, message: 'Cleared sleep timer.', data: { active: false } };
          }
          if (Boolean(payload.onEpisodeEnd)) {
            setSleepTimerEndsAt(null);
            setSleepOnEpEnd(true);
            showSeekFlash('Sleep: End of Episode');
            return { ok: true, message: 'Sleep timer set to pause at the end of this episode.', data: { sleepOnEpEnd: true } };
          }
          const mins = Number(payload.minutes);
          if (!Number.isFinite(mins) || mins <= 0) {
            return { ok: false, statusCode: 400, error: 'Provide positive "minutes", "onEpisodeEnd": true, or "clear": true.' };
          }
          const endsAt = Date.now() + mins * 60 * 1000;
          setSleepOnEpEnd(false);
          setSleepTimerEndsAt(endsAt);
          showSeekFlash(`Sleep Timer: ${mins}m`);
          return { ok: true, message: `Sleep timer set for ${mins} minutes.`, data: { sleepTimerEndsAt: endsAt, minutes: mins } };
        }
        case 'open_panel': {
          const panel = String(payload.panel || 'none');
          const nextPanel: ActivePanel =
            panel === 'none' || panel === ''
              ? null
              : ([
                  'watermark',
                  'intro',
                  'episodes',
                  'audio',
                  'subtitles',
                  'picture',
                  'bookmarks',
                  'tools',
                  'speed',
                ].includes(panel)
                  ? (panel as ActivePanel)
                  : null);
          setActivePanel(nextPanel);
          return {
            ok: true,
            message: nextPanel ? `Opened ${nextPanel} panel.` : 'Closed player panel.',
            data: { activePanel: nextPanel },
          };
        }
        default:
          return { ok: false, statusCode: 400, error: `Unknown playback action "${subAction}".` };
      }
    };

    onRegisterArgonHandler(handler);
    return () => onRegisterArgonHandler(null);
  }, [
    onRegisterArgonHandler,
    mediaInfo,
    sidecarSubs,
    selectedAudioTrack,
    selectedSubTrack,
    externalSubPath,
    subDelayMs,
    isStandalone,
    captureFrameDataUrl,
    series.id,
    series.title,
    episode.id,
    episode.episodeNumber,
    episode.intro,
    episode.outro,
    onSeriesUpdated,
    onUpdateSettings,
    onNotify,
    nextEp,
    prevEp,
    onSelectEpisode,
    seekTo,
    frameStep,
    togglePiP,
    settings.seekSeconds,
    duration,
    muted,
    useStream,
    videoFilters,
    flipH,
    rotateDeg,
    showStatsHud,
    showShortcuts,
    loopA,
    loopB,
  ]);

  const handleCycleABLoop = useCallback(() => {
    const t = currentTimeRef.current;
    if (loopA === null) {
      setLoopA(t);
      setLoopB(null);
      showSeekFlash(`Loop A: ${formatTime(t)}`);
    } else if (loopB === null) {
      if (t > loopA + 0.4) {
        setLoopB(t);
        showSeekFlash(`Loop A–B Active`);
      } else {
        setLoopA(t);
        showSeekFlash(`Loop A: ${formatTime(t)}`);
      }
    } else {
      setLoopA(null);
      setLoopB(null);
      showSeekFlash('A–B Loop Cleared');
    }
  }, [loopA, loopB]);

  // Auto-hide controls on mouse inactivity
  const bumpControls = useCallback(() => {
    if (wmEditMode) return;
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!activePanel && !showShortcuts) {
      hideTimerRef.current = window.setTimeout(() => {
        if (videoRef.current && !videoRef.current.paused) {
          setControlsVisible(false);
        }
      }, 2600);
    }
  }, [wmEditMode, activePanel, showShortcuts]);

  useEffect(() => {
    if (wmEditMode) {
      setControlsVisible(false);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else if (activePanel || showShortcuts) {
      setControlsVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    }
  }, [wmEditMode, activePanel, showShortcuts]);

  // Video time updates + A-B Loop + Intro & Outro Auto-Skip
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

    // #09 2-Way AniList & MyAnimeList Auto-Scrobble at 85% watched
    if (
      !isStandalone &&
      scrobbledEpIdRef.current !== episode.id &&
      durationRef.current > 30 &&
      actualTime / durationRef.current >= 0.85 &&
      settings.tracker?.autoScrobble !== false &&
      (settings.tracker?.anilistToken || settings.tracker?.malAccessToken)
    ) {
      scrobbledEpIdRef.current = episode.id;
      window.emberAPI
        .scrobbleEpisode({ seriesId: series.id, episodeId: episode.id })
        .then((res) => {
          if (res?.series) onSeriesUpdated(res.series);
          if (res?.syncedAnilist || res?.syncedMal) {
            setScrobbleToast({
              message: res.message,
              previousAnilistProgress: res.previousAnilistProgress,
            });
            window.setTimeout(() => {
              setScrobbleToast((cur) => (cur?.message === res.message ? null : cur));
            }, 7000);
          }
        })
        .catch(() => {});
    }

    // Track episode completion once when reaching 92%
    if (
      !isStandalone &&
      !completedLoggedRef.current &&
      durationRef.current > 20 &&
      actualTime / durationRef.current >= 0.92
    ) {
      completedLoggedRef.current = true;
      window.emberAPI.recordWatchTime(series.id, 0, true).catch(() => {});
    }

    // A–B Repeat Loop enforcement
    if (loopA !== null && loopB !== null && actualTime >= loopB) {
      seekTo(loopA);
      return;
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
      setSkippedToast({
        from: jumpedFrom,
        label: `${intro.label || 'Intro'} skipped automatically`,
      });
      window.setTimeout(() => {
        setSkippedToast((prev) => (prev?.from === jumpedFrom ? null : prev));
      }, 6000);
    }

    // Automatic Outro Skip -> Post-Credits Scene (if >=12s remains) OR Next Episode
    const outro = episode.outro;
    if (
      outro &&
      settings.outroSkipMode === 'auto' &&
      outroSkippedForEpRef.current !== episode.id &&
      actualTime >= outro.start &&
      actualTime < outro.end - 1.5
    ) {
      outroSkippedForEpRef.current = episode.id;
      const postCredits = durationRef.current > 0 && durationRef.current - outro.end >= 12;
      if (postCredits) {
        const jumpedFrom = actualTime;
        seekTo(outro.end);
        setSkippedToast({
          from: jumpedFrom,
          label: `${outro.label || 'ED'} skipped → Post-credits scene`,
        });
        window.setTimeout(() => {
          setSkippedToast((prev) => (prev?.from === jumpedFrom ? null : prev));
        }, 6000);
      } else if (nextEp) {
        onSelectEpisode(nextEp);
      }
    }
  };

  const handleEnded = () => {
    setPlaying(false);
    currentTimeRef.current = durationRef.current;
    saveCurrentProgress(true);
    if (sleepOnEpEnd) {
      setSleepOnEpEnd(false);
      showSeekFlash('Sleep Timer — Episode Finished');
      onNotify?.('Sleep timer paused playback at the end of the episode.');
      return;
    }
    if (settings.autoPlayNext && nextEp && !upNextDismissed) {
      onSelectEpisode(nextEp);
    }
  };

  // Watermark handlers (100% v1.2.4 behavior preserved)
  const enterWmEditMode = () => {
    setActivePanel(null);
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
    if (isStandalone) {
      setTempRegions(nextRegions);
      return;
    }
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
    if (saveWmToAnime && !isStandalone) {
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
    if (nextSave && tempRegions !== null && !isStandalone) {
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
    if (saveWmToAnime && !isStandalone) {
      setTempRegions(null);
      persistAnimeWatermarks([], series.watermarkRemovalEnabled, wmMode, episode.id);
    } else {
      setTempRegions([]);
    }
  };

  const handleToggleWm = () => {
    if (tempRegions !== null || isStandalone) {
      const list = tempRegions ?? activeRegions;
      const anyEnabled = list.some((r) => r.enabled);
      setTempRegions(list.map((r) => ({ ...r, enabled: !anyEnabled })));
      return;
    }
    persistAnimeWatermarks(series.watermarks, !series.watermarkRemovalEnabled, wmMode);
  };

  const handleCinemaCleanEpisode = async () => {
    if (isCleaning || isStandalone) return;
    if (!activeRegions.some((r) => r.enabled)) {
      alert('Please select at least one watermark box first (Watermark → Select Area).');
      return;
    }
    if (
      !confirm(
        `Cinema Clean "${episode.title}"?\n\nEmber Player will permanently remove your selected watermark box(es).`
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
            : `Cinema Cleaned (${res.detectedCount || 0})!`
        );
      }
    } catch (err: any) {
      alert(`Cinema Clean failed: ${err?.message || err}`);
    }
  };

  const handleCinemaCleanAll = async () => {
    if (isCleaning || isStandalone) return;
    const hasSavedBoxes =
      series.watermarks.some((w) => w.enabled) ||
      series.episodes.some((e) => (e.watermarkOverride || []).some((w) => w.enabled));
    if (!hasSavedBoxes) {
      alert('Please select and save a watermark box for this anime first.');
      return;
    }
    if (
      !confirm(
        `Cinema Clean ALL ${series.episodes.length} episodes in "${series.title}"?\n\nYour saved watermark box(es) will be permanently removed from every episode.`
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

  // Intro & Outro Mark helpers
  const setManualIntroStart = async () => {
    if (isStandalone) return;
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
    if (isStandalone) return;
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
    if (isStandalone) return;
    const updated = await window.emberAPI.updateEpisodeIntro(series.id, episode.id, undefined);
    if (updated) onSeriesUpdated(updated);
  };

  const setManualOutroStart = async () => {
    if (isStandalone) return;
    const end =
      episode.outro && episode.outro.end > currentTime + 5
        ? episode.outro.end
        : duration > currentTime + 5
        ? duration
        : currentTime + 90;
    const updated = await window.emberAPI.updateEpisodeOutro(series.id, episode.id, {
      start: Math.round(currentTime * 10) / 10,
      end: Math.round(end * 10) / 10,
      confidence: 1,
      source: 'manual',
    });
    if (updated) onSeriesUpdated(updated);
  };

  const setManualOutroEnd = async () => {
    if (isStandalone) return;
    const start =
      episode.outro && episode.outro.start < currentTime - 5
        ? episode.outro.start
        : Math.max(0, currentTime - 90);
    const updated = await window.emberAPI.updateEpisodeOutro(series.id, episode.id, {
      start: Math.round(start * 10) / 10,
      end: Math.round(currentTime * 10) / 10,
      confidence: 1,
      source: 'manual',
    });
    if (updated) onSeriesUpdated(updated);
  };

  const clearManualOutro = async () => {
    if (isStandalone) return;
    const updated = await window.emberAPI.updateEpisodeOutro(series.id, episode.id, undefined);
    if (updated) onSeriesUpdated(updated);
  };

  // Smart Outro Skip helper (respects post-credits scene!)
  const hasPostCredits = Boolean(
    episode.outro &&
      duration > 0 &&
      episode.outro.end > episode.outro.start &&
      duration - episode.outro.end >= 12
  );

  const handleSkipOutro = useCallback(() => {
    if (!episode.outro) return;
    if (hasPostCredits) {
      seekTo(episode.outro.end);
      showSeekFlash('ED Skipped → Post-Credits');
    } else if (nextEp) {
      onSelectEpisode(nextEp);
    } else if (episode.outro.end > currentTimeRef.current) {
      seekTo(episode.outro.end);
      showSeekFlash('Skipped Credits');
    }
  }, [episode.outro, hasPostCredits, seekTo, nextEp, onSelectEpisode]);

  // Embedded MKV/MP4 chapters with virtual fallback from OP/ED markers
  const effectiveChapters = useMemo(() => {
    const raw = mediaInfo?.chapters || [];
    if (raw.length > 0) return raw;
    const virtual: Array<{ index: number; start: number; end: number; title: string }> = [];
    if (duration > 0 && (episode.intro || episode.outro)) {
      let idx = 0;
      if (episode.intro && episode.intro.start > 3) {
        virtual.push({ index: idx++, start: 0, end: episode.intro.start, title: 'Prologue' });
      }
      if (episode.intro) {
        virtual.push({
          index: idx++,
          start: episode.intro.start,
          end: episode.intro.end,
          title: episode.intro.label || 'Opening',
        });
        virtual.push({
          index: idx++,
          start: episode.intro.end,
          end: episode.outro ? episode.outro.start : duration,
          title: 'Main Episode',
        });
      }
      if (episode.outro) {
        virtual.push({
          index: idx++,
          start: episode.outro.start,
          end: episode.outro.end,
          title: episode.outro.label || 'Ending',
        });
        if (duration - episode.outro.end >= 12) {
          virtual.push({
            index: idx++,
            start: episode.outro.end,
            end: duration,
            title: 'Post-Credits',
          });
        }
      }
    }
    return virtual;
  }, [mediaInfo?.chapters, episode.intro, episode.outro, duration]);

  const jumpChapter = useCallback(
    (dir: -1 | 1) => {
      if (effectiveChapters.length === 0) {
        showSeekFlash('No Chapters');
        return;
      }
      const now = currentTimeRef.current;
      if (dir > 0) {
        const next = effectiveChapters.find((c) => c.start > now + 0.75);
        if (next) {
          seekTo(next.start);
          showSeekFlash(`Chapter: ${next.title}`);
        } else {
          showSeekFlash('Last Chapter');
        }
      } else {
        let curIdx = 0;
        for (let i = 0; i < effectiveChapters.length; i++) {
          if (effectiveChapters[i].start <= now + 0.25) curIdx = i;
        }
        const target =
          now - effectiveChapters[curIdx].start > 3 || curIdx === 0
            ? effectiveChapters[curIdx]
            : effectiveChapters[curIdx - 1];
        seekTo(target.start);
        showSeekFlash(`Chapter: ${target.title}`);
      }
    },
    [effectiveChapters, seekTo]
  );

  // Hold-to-2x Fast Forward (Spacebar or Mouse press-and-hold > 280ms)
  const startHold2x = useCallback(
    (source: 'space' | 'mouse') => {
      if (wmEditMode || minimized) return;
      if (holdActiveRef.current) return;
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = window.setTimeout(() => {
        holdTimerRef.current = null;
        holdActiveRef.current = source;
        preHoldRateRef.current = playbackRate;
        if (videoRef.current) {
          if (videoRef.current.paused) {
            videoRef.current.play().catch(() => {});
          }
          videoRef.current.playbackRate = 2;
        }
        setIsHold2x(true);
      }, 280);
    },
    [wmEditMode, minimized, playbackRate]
  );

  const endHold2x = useCallback((source: 'space' | 'mouse'): boolean => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdActiveRef.current === source) {
      holdActiveRef.current = null;
      if (videoRef.current) {
        videoRef.current.playbackRate = preHoldRateRef.current;
      }
      setIsHold2x(false);
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const clearAnyHold = () => {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (holdActiveRef.current) {
        holdActiveRef.current = null;
        if (videoRef.current) {
          videoRef.current.playbackRate = preHoldRateRef.current;
        }
        setIsHold2x(false);
      }
    };
    window.addEventListener('blur', clearAnyHold);
    return () => {
      window.removeEventListener('blur', clearAnyHold);
      clearAnyHold();
    };
  }, []);

  // Picture preset & filter persistence
  const applyVideoPreset = (preset: VideoPreset) => {
    const f = { ...VIDEO_PRESET_FILTERS[preset].filters };
    setVideoPreset(preset);
    setVideoFilters(f);
    onUpdateSettings({ videoPreset: preset, videoFilters: f }).catch(() => {});
  };

  const updateSingleFilter = (key: keyof VideoFilters, value: number) => {
    const next = { ...videoFilters, [key]: value };
    setVideoFilters(next);
    onUpdateSettings({ videoFilters: next }).catch(() => {});
  };

  // Audio preset & EQ persistence
  const applyAudioPreset = (preset: AudioPreset) => {
    const gains = [...AUDIO_PRESET_GAINS[preset].gains];
    setAudioPreset(preset);
    setAudioEq(gains);
    onUpdateSettings({ audioPreset: preset, audioEq: gains }).catch(() => {});
  };

  const updateEqBand = (idx: number, db: number) => {
    const next = [...audioEq];
    next[idx] = db;
    setAudioEq(next);
    onUpdateSettings({ audioEq: next }).catch(() => {});
  };

  // Switch audio track & remember preferred language for this series
  const handleSelectAudio = (trackIdx: number) => {
    setSelectedAudioTrack(trackIdx);
    if (!useStream && trackIdx !== 0) {
      setUseStream(true);
      setStreamOffset(currentTime);
    } else if (useStream) {
      setStreamOffset(currentTime);
    }
    if (!isStandalone && mediaInfo) {
      const track = mediaInfo.audioTracks.find((t) => t.index === trackIdx);
      if (track) {
        window.emberAPI
          .updateSeriesMetadata(series.id, {
            preferredAudioLang: track.language || 'und',
            preferredAudioTitle: track.title || '',
          })
          .then((u) => {
            if (u) onSeriesUpdated(u);
          })
          .catch(() => {});
      }
    }
  };

  // Switch subtitle track & remember preferred language for this series
  const handleSelectSubtitle = (
    nextTrack: number | 'external' | -1,
    extPath?: string | null,
    extLabel?: string
  ) => {
    setSelectedSubTrack(nextTrack);
    if (nextTrack === 'external' && extPath) {
      setExternalSubPath(extPath);
    } else if (nextTrack !== 'external') {
      setExternalSubPath(null);
    }
    setSubDelayMs(0);

    if (!isStandalone) {
      if (nextTrack === -1) {
        window.emberAPI
          .updateSeriesMetadata(series.id, {
            preferredSubLang: 'off',
            preferredSubTitle: '',
          })
          .then((u) => u && onSeriesUpdated(u))
          .catch(() => {});
      } else if (nextTrack === 'external') {
        window.emberAPI
          .updateSeriesMetadata(series.id, {
            preferredSubLang: 'external',
            preferredSubTitle:
              extLabel || (extPath ? extPath.split(/[\\/]/).pop() || '' : ''),
          })
          .then((u) => u && onSeriesUpdated(u))
          .catch(() => {});
      } else {
        const track = mediaInfo?.subtitleTracks.find((t) => t.index === nextTrack);
        window.emberAPI
          .updateSeriesMetadata(series.id, {
            preferredSubLang: track?.language || 'und',
            preferredSubTitle: track?.title || '',
          })
          .then((u) => u && onSeriesUpdated(u))
          .catch(() => {});
      }
    }
  };

  const handleLoadExternalSub = async () => {
    const subPath = await window.emberAPI.pickSubtitleFile();
    if (subPath) {
      handleSelectSubtitle('external', subPath, subPath.split(/[\\/]/).pop() || 'External');
    }
  };

  // #07 1-Click Built-In Online Subtitle Search & Download
  const handleSearchOnlineSubs = async () => {
    if (onlineSubLoading) return;
    setOnlineSubLoading(true);
    try {
      const results = await window.emberAPI.searchOnlineSubtitles({
        filePath: episode.filePath,
        seriesTitle: series.title,
        episodeNumber: episode.episodeNumber,
        season: episode.season,
        language: onlineSubLang,
      });
      setOnlineSubResults(results || []);
      if (!results || results.length === 0) {
        onNotify?.('No matching online subtitles found for this episode/language.');
      }
    } catch (err: any) {
      onNotify?.(`Online subtitle search failed: ${err?.message || 'Network error'}`);
    } finally {
      setOnlineSubLoading(false);
    }
  };

  const handleDownloadOnlineSub = async (item: OnlineSubtitleResult) => {
    if (onlineSubDownloadingId) return;
    setOnlineSubDownloadingId(item.id);
    try {
      const res = await window.emberAPI.downloadOnlineSubtitle({
        result: item,
        videoFilePath: episode.filePath,
      });
      if (res?.filePath) {
        const refreshed = await window.emberAPI
          .findSidecarSubtitles(episode.filePath)
          .catch(() => sidecarSubs);
        setSidecarSubs(refreshed);
        const label = res.filePath.split(/[\\/]/).pop() || item.fileName;
        handleSelectSubtitle('external', res.filePath, label);
        showSeekFlash('Subtitle Applied!');
        onNotify?.(`Downloaded & applied "${label}"`);
      }
    } catch (err: any) {
      onNotify?.(`Subtitle download failed: ${err?.message || 'Could not download'}`);
    } finally {
      setOnlineSubDownloadingId(null);
    }
  };

  // Drag-and-drop subtitle directly onto player
  const handleDropSubtitle = async (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const firstPath = window.emberAPI.getPathForFile(files[0]);
    if (!firstPath) return;
    const ext = firstPath.toLowerCase().split('.').pop() || '';
    if (['srt', 'ass', 'ssa', 'vtt'].includes(ext)) {
      e.preventDefault();
      e.stopPropagation();
      setExternalSubPath(firstPath);
      setSelectedSubTrack('external');
      setSubDelayMs(0);
      showSeekFlash(`Loaded Subtitle (.${ext})`);
    }
  };

  // Comprehensive Cinema Keyboard Shortcuts (disabled while minimized so library stays interactive)
  useEffect(() => {
    if (minimized) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') return; // handled globally
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setActivePanel('dialogue-search');
        setControlsVisible(true);
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (!e.repeat) {
            startHold2x('space');
          }
          break;
        case 'k':
        case 'K':
          e.preventDefault();
          togglePlay();
          break;
        case 'PageUp':
          e.preventDefault();
          jumpChapter(-1);
          break;
        case 'PageDown':
          e.preventDefault();
          jumpChapter(1);
          break;
        case 'ArrowRight': {
          e.preventDefault();
          const step = e.ctrlKey ? 30 : e.shiftKey ? 5 : settings.seekSeconds;
          skipBy(step);
          break;
        }
        case 'ArrowLeft': {
          e.preventDefault();
          const step = e.ctrlKey ? 30 : e.shiftKey ? 5 : settings.seekSeconds;
          skipBy(-step);
          break;
        }
        case '.':
          e.preventDefault();
          frameStep(1);
          break;
        case ',':
          e.preventDefault();
          frameStep(-1);
          break;
        case 'ArrowUp':
          e.preventDefault();
          setMuted(false);
          setVolume((v) => {
            const next = Math.min(2, Math.round((v + 0.05) * 100) / 100);
            showSeekFlash(`Volume ${Math.round(next * 100)}%`);
            return next;
          });
          break;
        case 'ArrowDown':
          e.preventDefault();
          setVolume((v) => {
            const next = Math.max(0, Math.round((v - 0.05) * 100) / 100);
            showSeekFlash(`Volume ${Math.round(next * 100)}%`);
            return next;
          });
          break;
        case '[':
          e.preventDefault();
          setPlaybackRate((r) => {
            const next = Math.max(0.25, Math.round((r - 0.25) * 100) / 100);
            showSeekFlash(`Speed ${next}x`);
            return next;
          });
          break;
        case ']':
          e.preventDefault();
          setPlaybackRate((r) => {
            const next = Math.min(4, Math.round((r + 0.25) * 100) / 100);
            showSeekFlash(`Speed ${next}x`);
            return next;
          });
          break;
        case '\\':
          e.preventDefault();
          setPlaybackRate(1);
          showSeekFlash('Speed 1x');
          break;
        case 'm':
        case 'M':
          setMuted((m) => {
            showSeekFlash(!m ? 'Muted' : `Volume ${Math.round(volume * 100)}%`);
            return !m;
          });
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
          showSeekFlash(wmEnabled ? 'Watermark Shield OFF' : 'Watermark Shield ON');
          break;
        case 's':
        case 'S':
          if (!e.ctrlKey) {
            e.preventDefault();
            handleTakeScreenshot();
          }
          break;
        case 'l':
        case 'L':
          e.preventDefault();
          handleCycleABLoop();
          break;
        case 'b':
        case 'B':
          e.preventDefault();
          handleAddBookmark();
          break;
        case 'z':
        case 'Z':
          e.preventDefault();
          setSubDelayMs((d) => {
            const next = Math.max(-5000, d - 100);
            showSeekFlash(`Sub Delay ${next > 0 ? `+${next}` : next}ms`);
            return next;
          });
          break;
        case 'x':
        case 'X':
          e.preventDefault();
          setSubDelayMs((d) => {
            const next = Math.min(5000, d + 100);
            showSeekFlash(`Sub Delay ${next > 0 ? `+${next}` : next}ms`);
            return next;
          });
          break;
        case 't':
        case 'T':
          e.preventDefault();
          onToggleAlwaysOnTop?.();
          showSeekFlash(alwaysOnTop ? 'Unpinned' : 'Always on Top');
          break;
        case 'i':
        case 'I':
          e.preventDefault();
          togglePiP();
          break;
        case 'Tab':
          e.preventDefault();
          setShowStatsHud((s) => !s);
          break;
        case '?':
          e.preventDefault();
          setShowShortcuts((s) => !s);
          break;
        case 'Enter':
          if (wmEditMode) {
            e.preventDefault();
            exitWmEditMode();
          } else if (
            episode.intro &&
            currentTimeRef.current >= episode.intro.start &&
            currentTimeRef.current < episode.intro.end - 1
          ) {
            e.preventDefault();
            seekTo(episode.intro.end);
            showSeekFlash(`Skipped ${episode.intro.label || 'Intro'}`);
          } else if (
            episode.outro &&
            currentTimeRef.current >= episode.outro.start &&
            currentTimeRef.current < episode.outro.end - 1 &&
            (hasPostCredits || Boolean(nextEp))
          ) {
            e.preventDefault();
            handleSkipOutro();
          }
          break;
        case 'Escape':
          if (wmEditMode) exitWmEditMode();
          else if (showShortcuts) setShowShortcuts(false);
          else if (activePanel) setActivePanel(null);
          else if (isFullscreen) toggleFullscreen();
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === ' ') {
        e.preventDefault();
        const wasHold = endHold2x('space');
        if (!wasHold) {
          togglePlay();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    minimized,
    togglePlay,
    startHold2x,
    endHold2x,
    jumpChapter,
    handleSkipOutro,
    hasPostCredits,
    skipBy,
    seekTo,
    frameStep,
    settings.seekSeconds,
    toggleFullscreen,
    togglePiP,
    nextEp,
    prevEp,
    episode.intro,
    episode.outro,
    onSelectEpisode,
    wmEditMode,
    isFullscreen,
    wmEnabled,
    activeRegions,
    wmMode,
    volume,
    handleTakeScreenshot,
    handleCycleABLoop,
    handleAddBookmark,
    onToggleAlwaysOnTop,
    alwaysOnTop,
    showShortcuts,
    activePanel,
  ]);

  const inIntroWindow =
    episode.intro &&
    currentTime >= episode.intro.start &&
    currentTime < episode.intro.end - 1;

  const inOutroWindow =
    episode.outro &&
    settings.outroSkipMode === 'button' &&
    currentTime >= episode.outro.start &&
    currentTime < episode.outro.end - 1 &&
    (hasPostCredits || Boolean(nextEp));

  const hoveredChapter = useMemo(() => {
    if (hoverTime === null || effectiveChapters.length === 0) return null;
    return (
      effectiveChapters.find((c) => hoverTime >= c.start && hoverTime < c.end) ||
      effectiveChapters[effectiveChapters.length - 1]
    );
  }, [hoverTime, effectiveChapters]);

  const remainingSec = Math.max(0, duration - currentTime);
  const showUpNext =
    !wmEditMode &&
    !upNextDismissed &&
    !sleepOnEpEnd &&
    settings.autoPlayNext &&
    Boolean(nextEp) &&
    duration > 30 &&
    remainingSec > 0 &&
    remainingSec <= (settings.upNextCountdownSeconds || 10);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const introStartPct =
    episode.intro && duration > 0 ? (episode.intro.start / duration) * 100 : 0;
  const introWidthPct =
    episode.intro && duration > 0
      ? ((episode.intro.end - episode.intro.start) / duration) * 100
      : 0;
  const outroStartPct =
    episode.outro && duration > 0 ? (episode.outro.start / duration) * 100 : 0;
  const outroWidthPct =
    episode.outro && duration > 0
      ? Math.max(2, ((episode.outro.end - episode.outro.start) / duration) * 100)
      : 0;

  const videoFilterCss = useMemo(() => buildVideoFilterCss(videoFilters), [videoFilters]);
  const videoTransformCss = useMemo(() => {
    const parts: string[] = [];
    if (videoZoom !== 1) parts.push(`scale(${videoZoom})`);
    if (flipH) parts.push('scaleX(-1)');
    if (rotateDeg !== 0) parts.push(`rotate(${rotateDeg}deg)`);
    return parts.length > 0 ? parts.join(' ') : undefined;
  }, [videoZoom, flipH, rotateDeg]);

  const videoAspectClass = useMemo(() => {
    switch (aspectMode) {
      case 'fill':
        return 'w-full h-full object-cover';
      case 'stretch':
        return 'w-full h-full object-fill';
      case '16:9':
        return 'w-full max-h-full aspect-video object-cover';
      case '21:9':
        return 'w-full max-h-full aspect-[21/9] object-cover';
      default:
        return 'w-full h-full object-contain';
    }
  }, [aspectMode]);

  const sleepRemainingMin =
    sleepTimerEndsAt && sleepTimerEndsAt > sleepTickNow
      ? Math.ceil((sleepTimerEndsAt - sleepTickNow) / 60000)
      : 0;

  const filteredDrawerEpisodes = useMemo(() => {
    const q = epDrawerSearch.trim().toLowerCase();
    if (!q) return series.episodes;
    return series.episodes.filter((ep) =>
      `${ep.title} ep ${ep.episodeNumber} ${ep.season || ''}`.toLowerCase().includes(q)
    );
  }, [series.episodes, epDrawerSearch]);

  const scrubPreviewUrl =
    hoverTime !== null && settings.showHoverThumbnails && !isFileMissing
      ? getScrubFrameUrl(serverPort, episode.filePath, hoverTime)
      : undefined;

  return (
    <div
      ref={containerRef}
      onMouseMove={bumpControls}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDropSubtitle}
      className={`relative flex-1 bg-black flex flex-col overflow-hidden select-none group/mini ${
        !minimized && !controlsVisible && !wmEditMode && playing ? 'cursor-none' : ''
      }`}
    >
      {/* Real-Time Ambilight Cinema Glow Canvas */}
      {!minimized && settings.ambilightEnabled && !wmEditMode && !isFileMissing && (
        <canvas
          ref={ambilightCanvasRef}
          width={32}
          height={18}
          className="absolute inset-0 w-full h-full object-cover blur-[78px] saturate-150 opacity-45 scale-110 pointer-events-none transition-opacity duration-500"
        />
      )}

      {/* Video Stage */}
      <div
        className="relative flex-1 flex items-center justify-center overflow-hidden"
        onPointerDown={(e) => {
          if (e.button === 0 && !wmEditMode && !minimized && !activePanel) {
            startHold2x('mouse');
          }
        }}
        onPointerUp={() => {
          if (endHold2x('mouse')) {
            suppressClickRef.current = true;
          }
        }}
        onPointerCancel={() => {
          if (endHold2x('mouse')) {
            suppressClickRef.current = true;
          }
        }}
        onPointerLeave={() => {
          if (endHold2x('mouse')) {
            suppressClickRef.current = true;
          }
        }}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          if (activePanel) {
            setActivePanel(null);
            return;
          }
          if (!wmEditMode) togglePlay();
        }}
        onDoubleClick={() => {
          if (minimized) {
            onToggleMinimize?.();
            return;
          }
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
          style={{
            filter: videoFilterCss !== 'none' ? videoFilterCss : undefined,
            transform: videoTransformCss,
          }}
          onLoadedMetadata={() => {
            const v = videoRef.current;
            if (!v) return;
            if (!useStream && pendingResumeRef.current > 1) {
              v.currentTime = pendingResumeRef.current;
              pendingResumeRef.current = 0;
            }
            if (
              audioPreset !== 'flat' ||
              audioEq.some((g) => g !== 0) ||
              volume > 1 ||
              dialogueBoost ||
              audioDelayMs > 0
            ) {
              ensureAudioGraph();
            }
          }}
          onPlay={() => {
            setPlaying(true);
            if (audioCtxRef.current?.state === 'suspended') {
              audioCtxRef.current.resume().catch(() => {});
            }
          }}
          onPause={() => {
            setPlaying(false);
            saveCurrentProgress(true);
          }}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
          className={`${videoAspectClass} relative z-[2] transition-transform duration-200`}
        >
          {subtitleUrl && !useNativeAss && (
            <track
              key={subtitleUrl}
              kind="subtitles"
              src={subtitleUrl}
              default
              label="Subtitles"
              onLoad={() => applySubDelayToTrack(subDelayMs)}
            />
          )}
        </video>

        {/* Unified WebGL2 GPU Engine: Ghost Erase Watermark Removal + Anime4K Upscaler */}
        {!isFileMissing && (
          <WatermarkCanvas
            videoRef={videoRef}
            serverPort={serverPort}
            regions={activeRegions}
            enabled={wmEnabled}
            mode={wmMode}
            anime4kMode={minimized ? 'off' : anime4kMode}
            anime4kSplitCompare={!minimized && anime4kSplitCompare}
            videoFilterCss={videoFilterCss}
            videoTransformCss={videoTransformCss}
            editMode={wmEditMode}
            currentTime={currentTime}
            onChangeRegions={handleChangeRegions}
            onDraggingChange={setIsDraggingWm}
          />
        )}

        {/* #02 True Native .ASS / .SSA Typesetting Layer (libass WASM) */}
        {useNativeAss && (
          <AssSubtitleLayer
            videoRef={videoRef}
            serverPort={serverPort}
            videoFilePath={episode.filePath}
            trackIndex={typeof selectedSubTrack === 'number' && selectedSubTrack >= 0 ? selectedSubTrack : undefined}
            externalSubPath={selectedSubTrack === 'external' ? externalSubPath : null}
            timeOffsetSeconds={assTimeOffsetSec}
            enabled={useNativeAss}
            onStatusChange={(active, fontCount) => setAssStatus({ active, fontCount })}
            onFallbackToVtt={() => setAssFailedForKey(assKey)}
          />
        )}

        {/* Minimal Floating Bar during Clean Full-Screen Watermark Box Selection */}
        {wmEditMode && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className={`cinema-glass-strong absolute bottom-5 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2 rounded-2xl transition-opacity duration-150 ${
              isDraggingWm ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            {!isStandalone && (
              <label className="flex items-center gap-1.5 text-xs text-zinc-200 cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={saveWmToAnime}
                  onChange={(e) => handleToggleSaveToAnime(e.target.checked)}
                  className="accent-ember-500"
                />
                <span>
                  {saveWmToAnime ? 'Save for this anime' : "Don't save (session only)"}
                </span>
              </label>
            )}

            {activeRegions.length > 0 && (
              <button
                type="button"
                onClick={handleClearBoxes}
                className="tactile px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-xs font-medium text-red-200"
              >
                Clear
              </button>
            )}

            <button
              type="button"
              onClick={exitWmEditMode}
              className="cinema-btn-primary inline-flex items-center gap-1 px-3.5 py-1 rounded-lg text-white text-xs font-semibold"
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
            <h2 className="font-display text-lg font-bold text-white">Video File Dislocated</h2>
            <p className="text-xs text-zinc-400 max-w-md mt-1.5 leading-relaxed">
              Ember Player could not locate this episode at its saved path. Relocate the folder
              to resume seamlessly without losing watch progress.
            </p>
            <div className="flex items-center gap-3 mt-5">
              <button
                type="button"
                onClick={() => onRelocateSeries(series.id)}
                className="cinema-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-semibold"
              >
                <FolderSync className="w-4 h-4" />
                Relocate Folder
              </button>
              <button
                type="button"
                onClick={onBack}
                className="tactile px-4 py-2.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200"
              >
                Back to Series
              </button>
            </div>
          </div>
        )}

        {/* Hold-to-2x Fast Forward Indicator Pill */}
        {!minimized && !wmEditMode && isHold2x && (
          <div className="cinema-glass-strong animate-popover-in absolute top-20 left-1/2 -translate-x-1/2 z-40 pointer-events-none inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-ember-400/50 text-ember-200 font-display font-bold text-xs tracking-wide shadow-2xl">
            <FastForward className="w-3.5 h-3.5 text-ember-400 animate-pulse" />
            <span>2× Speed</span>
          </div>
        )}

        {/* Center Action Feedback Pill */}
        {!minimized && !wmEditMode && seekBadge && (
          <div
            key={seekBadge}
            className="cinema-glass-strong animate-flash-pop absolute z-30 pointer-events-none px-5 py-2.5 rounded-2xl text-ember-200 font-display font-semibold text-base tracking-tight"
          >
            {seekBadge}
          </div>
        )}

        {/* Technical Stats HUD (Tab) */}
        {!minimized && !wmEditMode && showStatsHud && (
          <StatsHud
            episode={episode}
            mediaInfo={mediaInfo}
            useStream={useStream}
            playbackRate={playbackRate}
            volumePercent={Math.round(volume * 100)}
            wmActive={wmEnabled && activeRegions.some((r) => r.enabled)}
            ambilight={settings.ambilightEnabled}
            onClose={() => setShowStatsHud(false)}
          />
        )}

        {/* Up-Next Countdown Card */}
        {!minimized && showUpNext && nextEp && (
          <UpNextOverlay
            nextEpisode={nextEp}
            serverPort={serverPort}
            secondsRemaining={remainingSec}
            onPlayNow={() => onSelectEpisode(nextEp)}
            onCancel={() => setUpNextDismissed(true)}
          />
        )}

        {/* Manual "Skip Intro" Button */}
        {!minimized && !wmEditMode && inIntroWindow && settings.introSkipMode === 'button' && episode.intro && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              seekTo(episode.intro!.end);
            }}
            className="cinema-btn-primary animate-slide-right-in absolute bottom-28 right-7 z-30 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white font-semibold text-sm"
          >
            <Sparkles className="w-4 h-4" />
            Skip {episode.intro.label || 'Intro'}
          </button>
        )}

        {/* Manual "Skip Outro" Button (Post-Credits aware) */}
        {!minimized && !wmEditMode && inOutroWindow && !showUpNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSkipOutro();
            }}
            className="cinema-btn-primary animate-slide-right-in absolute bottom-28 right-7 z-30 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white font-semibold text-sm"
          >
            <FastForward className="w-4 h-4" />
            {hasPostCredits
              ? `Skip ${episode.outro?.label || 'ED'} → Post-Credits`
              : `Skip ${episode.outro?.label || 'Credits'} • Next Ep`}
          </button>
        )}

        {/* Auto-Skip Intro/Outro Toast with Undo */}
        {!minimized && !wmEditMode && skippedToast && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="cinema-glass-strong animate-slide-right-in absolute bottom-28 right-7 z-30 flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs text-zinc-100"
          >
            <Sparkles className="w-4 h-4 text-ember-400" />
            <span>{skippedToast.label}</span>
            <button
              type="button"
              onClick={() => {
                seekTo(skippedToast.from);
                setSkippedToast(null);
              }}
              className="tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-ember-500/20 hover:bg-ember-500/35 text-ember-200 font-medium"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
          </div>
        )}

        {/* #09 AniList / MAL Auto-Scrobble Toast with Undo */}
        {!minimized && !wmEditMode && scrobbleToast && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="cinema-glass-strong animate-slide-right-in absolute bottom-44 right-7 z-30 flex items-center gap-3 px-4 py-2.5 rounded-xl border border-sky-500/35 text-xs text-sky-100"
          >
            <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
            <span>{scrobbleToast.message}</span>
            {typeof scrobbleToast.previousAnilistProgress === 'number' && (
              <button
                type="button"
                onClick={async () => {
                  const prev = scrobbleToast.previousAnilistProgress!;
                  setScrobbleToast(null);
                  const res = await window.emberAPI.scrobbleEpisode({
                    seriesId: series.id,
                    episodeId: episode.id,
                    overrideEpisodeNumber: prev,
                  });
                  if (res?.series) onSeriesUpdated(res.series);
                  onNotify?.(`Reverted AniList progress back to Ep ${prev}`);
                }}
                className="tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 text-sky-200 font-medium"
              >
                <Undo2 className="w-3 h-3" />
                Undo
              </button>
            )}
          </div>
        )}

        {/* FLOATING IN-APP MINI-PLAYER OVERLAY */}
        {minimized && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 z-30 flex flex-col justify-between pointer-events-none"
          >
            {/* Mini Top Strip (revealed on hover) */}
            <div className="pointer-events-auto opacity-0 group-hover/mini:opacity-100 transition-opacity duration-150 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-2.5 pt-2 pb-4 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-ember-400 truncate">
                  {series.title}
                </div>
                <div className="text-[11px] font-semibold text-white truncate">
                  {!isStandalone ? `EP ${episode.episodeNumber} • ` : ''}
                  {episode.title}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {onToggleMinimize && (
                  <button
                    type="button"
                    onClick={onToggleMinimize}
                    className="tactile p-1.5 rounded-lg bg-black/60 hover:bg-ember-500/80 text-white border border-white/15"
                    title="Expand to Full Player"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => (onClosePlayer ? onClosePlayer() : onBack())}
                  className="tactile p-1.5 rounded-lg bg-black/60 hover:bg-red-500/80 text-white border border-white/15"
                  title="Close Player"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Mini Bottom Controls + Persistent Slim Progress Bar */}
            <div className="pointer-events-auto flex flex-col">
              <div className="opacity-0 group-hover/mini:opacity-100 transition-opacity duration-150 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-2.5 pt-4 pb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="tactile w-7 h-7 rounded-full bg-ember-500 hover:bg-ember-400 text-white flex items-center justify-center shadow"
                    title={playing ? 'Pause' : 'Play'}
                  >
                    {playing ? (
                      <Pause className="w-3.5 h-3.5 fill-white" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                    )}
                  </button>
                  {!isStandalone && nextEp && (
                    <button
                      type="button"
                      onClick={() => onSelectEpisode(nextEp)}
                      className="tactile p-1.5 rounded-lg bg-black/50 hover:bg-white/15 text-zinc-200 hover:text-white"
                      title={`Next: Ep ${nextEp.episodeNumber}`}
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    className="tactile p-1.5 rounded-lg bg-black/50 hover:bg-white/15 text-zinc-200 hover:text-white"
                    title={muted ? 'Unmute' : 'Mute'}
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 text-zinc-400" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <span className="font-mono text-[10px] tabular-nums text-zinc-200 drop-shadow">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>
              </div>

              {/* Persistent Slim Progress Bar */}
              <div
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  seekTo(ratio * duration);
                }}
                className="w-full h-1 hover:h-2 bg-white/20 cursor-pointer transition-all"
              >
                <div
                  className="h-full bg-gradient-to-r from-ember-600 to-ember-400"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ====================================================================
          TOP OVERLAY BAR (Cinema Glass Controls)
         ==================================================================== */}
      {!minimized && !wmEditMode && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-0 inset-x-0 z-30 bg-gradient-to-b from-black/90 via-black/45 to-transparent px-5 py-4 flex items-center justify-between gap-4 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="tactile p-2 rounded-xl cinema-glass text-zinc-200 hover:text-white"
              title="Back"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[10.5px] font-bold text-ember-400 uppercase tracking-[0.12em] truncate">
                {series.title}
                {episode.season ? ` • ${episode.season}` : ''}
                {!isStandalone ? ` • EP ${episode.episodeNumber}` : ''}
              </div>
              <div className="font-display text-sm font-semibold text-white truncate max-w-[380px]">
                {episode.title}
              </div>
            </div>
          </div>

          {/* Right Feature Pills */}
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {/* Active Loop / Sleep badges */}
            {loopA !== null && (
              <button
                type="button"
                onClick={handleCycleABLoop}
                className="tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-[11px] font-mono font-semibold"
                title="Click or press L to cycle A–B Loop"
              >
                <Repeat className="w-3 h-3" />
                {loopB !== null
                  ? `A–B ${formatTime(loopA)}–${formatTime(loopB)}`
                  : `Loop A ${formatTime(loopA)}`}
              </button>
            )}

            {(sleepRemainingMin > 0 || sleepOnEpEnd) && (
              <button
                type="button"
                onClick={() => togglePanel('tools')}
                className="tactile inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-500/20 border border-violet-500/40 text-violet-200 text-[11px] font-mono font-semibold"
              >
                <Moon className="w-3 h-3" />
                {sleepOnEpEnd ? 'Sleep: Ep End' : `${sleepRemainingMin}m`}
              </button>
            )}

            {/* #08 Find That Line (Subtitle Dialogue Search Ctrl+F) */}
            <button
              type="button"
              onClick={() => togglePanel('dialogue-search')}
              className={`tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border ${
                activePanel === 'dialogue-search'
                  ? 'bg-ember-500 text-white border-ember-400'
                  : dialogueHits.length > 0
                  ? 'bg-sky-500/20 text-sky-200 border-sky-500/40'
                  : 'cinema-glass text-zinc-200 hover:text-white'
              }`}
              title="Find That Line — Search Subtitle Dialogue (Ctrl+F)"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Find Line</span>
            </button>

            {/* Watermark Studio */}
            <button
              type="button"
              onClick={() => togglePanel('watermark')}
              className={`tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border ${
                activePanel === 'watermark'
                  ? 'bg-ember-500 text-white border-ember-400 shadow-lg shadow-ember-600/30'
                  : wmEnabled && activeRegions.some((r) => r.enabled)
                  ? 'bg-ember-500/20 text-ember-200 border-ember-500/40'
                  : 'cinema-glass text-zinc-200 hover:text-white'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Watermark</span>
              {wmEnabled && activeRegions.some((r) => r.enabled) && (
                <span className="text-[10px] font-bold">ON</span>
              )}
            </button>

            {/* Intro & Outro */}
            {!isStandalone && (
              <button
                type="button"
                onClick={() => togglePanel('intro')}
                className={`tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border ${
                  activePanel === 'intro'
                    ? 'bg-ember-500 text-white border-ember-400'
                    : episode.intro || episode.outro
                    ? 'bg-amber-500/20 text-amber-200 border-amber-500/35'
                    : 'cinema-glass text-zinc-200 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden md:inline">
                  {episode.intro
                    ? `${episode.intro.label || 'OP'} ${formatTime(episode.intro.start)}`
                    : 'OP / ED'}
                </span>
              </button>
            )}

            {/* Picture & Aspect Studio */}
            <button
              type="button"
              onClick={() => togglePanel('picture')}
              className={`tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border ${
                activePanel === 'picture'
                  ? 'bg-ember-500 text-white border-ember-400'
                  : videoPreset !== 'original' || aspectMode !== 'fit'
                  ? 'bg-ember-500/20 text-ember-200 border-ember-500/35'
                  : 'cinema-glass text-zinc-200 hover:text-white'
              }`}
              title="Picture & Aspect Studio"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Picture</span>
            </button>

            {/* Scene Bookmarks */}
            {!isStandalone && (
              <button
                type="button"
                onClick={() => togglePanel('bookmarks')}
                className={`tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border ${
                  activePanel === 'bookmarks'
                    ? 'bg-ember-500 text-white border-ember-400'
                    : (episode.bookmarks?.length || 0) > 0
                    ? 'bg-ember-500/15 text-ember-200 border-ember-500/35'
                    : 'cinema-glass text-zinc-200 hover:text-white'
                }`}
                title="Scene Bookmarks (B)"
              >
                <Bookmark className="w-3.5 h-3.5" />
                {(episode.bookmarks?.length || 0) > 0 && (
                  <span className="font-mono text-[10.5px] tabular-nums">
                    {episode.bookmarks!.length}
                  </span>
                )}
              </button>
            )}

            {/* Episodes Drawer */}
            {!isStandalone && series.episodes.length > 1 && (
              <button
                type="button"
                onClick={() => togglePanel('episodes')}
                className={`tactile inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border ${
                  activePanel === 'episodes'
                    ? 'bg-ember-500 text-white border-ember-400'
                    : 'cinema-glass text-zinc-200 hover:text-white'
                }`}
              >
                <ListVideo className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Episodes</span>
              </button>
            )}

            {/* More Tools (Sleep, Loop, Ambilight, Stats, Cover) */}
            <button
              type="button"
              onClick={() => togglePanel('tools')}
              className={`tactile p-2 rounded-xl border ${
                activePanel === 'tools'
                  ? 'bg-ember-500 text-white border-ember-400'
                  : 'cinema-glass text-zinc-200 hover:text-white'
              }`}
              title="More Tools (Sleep Timer, A–B Loop, Stats, Shortcuts)"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {onToggleMinimize && (
              <button
                type="button"
                onClick={onToggleMinimize}
                className="tactile p-2 rounded-xl cinema-glass text-zinc-300 hover:text-white"
                title="Minimize to Floating Mini-Player (browse library while watching)"
              >
                <Minimize2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSettings}
              className="tactile p-2 rounded-xl cinema-glass text-zinc-300 hover:text-white"
              title="Player Settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          FLOATING STUDIO POPOVERS (Mutually Exclusive)
         ==================================================================== */}

      {/* 1) WATERMARK STUDIO */}
      {!minimized && !wmEditMode && activePanel === 'watermark' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-popover-in absolute top-16 right-5 z-40 w-80 rounded-2xl p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Eraser className="w-4 h-4 text-ember-400" />
              Watermark Studio
            </div>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={enterWmEditMode}
            className="tactile w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-200 text-xs font-semibold"
          >
            <Crosshair className="w-3.5 h-3.5 text-ember-400" />
            {activeRegions.length > 0 ? 'Adjust Watermark Box' : 'Select Watermark Box (Optional)'}
          </button>

          {/* #1 PRIORITY: Instant <=5s Invisible Whole-Anime Ghost Erase */}
          {!isStandalone && onGhostEraseSeries && (
            <button
              type="button"
              disabled={isCleaning || isFileMissing}
              onClick={async () => {
                await onGhostEraseSeries(
                  series.id,
                  activeRegions.some((r) => r.enabled) ? activeRegions : undefined
                );
                setTempRegions(null);
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-bold shadow-lg shadow-emerald-600/30 disabled:opacity-45 transition-all"
              title="Calibrates exact per-pixel watermark alpha matte in <5 seconds and removes the watermark invisibly across ALL episodes in real time (zero blur!)"
            >
              {isCleaning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              {isCleaning
                ? 'Calibrating Ghost Matte…'
                : activeRegions.some((r) => r.enabled && r.matte?.mattePath)
                ? 'Recalibrate Ghost Erase (<5s)'
                : 'Ghost Erase Whole Anime (<5s)'}
            </button>
          )}

          {/* Active Ghost Matte Telemetry Card */}
          {(() => {
            const matteRegion = activeRegions.find((r) => r.enabled && r.matte?.mattePath);
            if (!matteRegion?.matte) return null;
            const m = matteRegion.matte;
            return (
              <div className="px-2.5 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-[10.5px] text-emerald-200 space-y-0.5">
                <div className="flex items-center justify-between font-semibold text-emerald-300">
                  <span>Ghost Matte Active • Auto-Gate ON</span>
                  <span className="font-mono">{(m.elapsedMs / 1000).toFixed(1)}s</span>
                </div>
                <div className="text-emerald-200/80">
                  {Math.round(m.translucentRatio * 100)}% exact inverse-alpha pixel restore •{' '}
                  {m.sampleCount} frames calibrated
                </div>
              </div>
            );
          })()}

          {!isStandalone && (
            <div className="p-2.5 rounded-xl bg-surface-850/90 border border-white/[0.08] space-y-1.5">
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
                  ? 'Remembered automatically across all episodes of this series.'
                  : "Don't save: applies only to this session."}
              </p>
              {tempRegions !== null && (
                <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[11px]">
                  <span className="text-amber-300 font-medium">Unsaved box active</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleSaveToAnime(true)}
                      className="text-ember-300 hover:text-ember-200 font-medium"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setTempRegions(null)}
                      className="text-zinc-400 hover:text-zinc-200"
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="text-[11px] text-zinc-400 mb-1.5">WebGL Removal Mode</div>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'ghost', label: 'Ghost' },
                  { id: 'inpaint', label: 'Inpaint' },
                  { id: 'blur', label: 'Blur' },
                  { id: 'patch', label: 'Patch' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    persistAnimeWatermarks(
                      series.watermarks,
                      series.watermarkRemovalEnabled,
                      m.id
                    )
                  }
                  className={`tactile py-1.5 rounded-lg text-[11px] font-medium border ${
                    wmMode === m.id
                      ? m.id === 'ghost'
                        ? 'bg-emerald-500/20 border-emerald-500 text-emerald-200'
                        : 'bg-ember-500/20 border-ember-500 text-ember-200'
                      : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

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
                type="button"
                onClick={handleClearBoxes}
                className="text-xs text-red-400 hover:text-red-300"
              >
                Clear
              </button>
            )}
          </div>

          {episode.watermarkCleaned && (
            <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] text-emerald-300 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              Episode is permanently Cinema Cleaned
            </div>
          )}

          {!isStandalone && (
            <div className="space-y-2 pt-1 border-t border-white/10">
              {isCleaning ? (
                <button
                  type="button"
                  onClick={onCancelClean}
                  className="tactile w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-red-500/25 hover:bg-red-500/40 border border-red-500/50 text-xs font-semibold text-red-100"
                >
                  <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                  Stop Cinema Clean
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleCinemaCleanEpisode}
                    disabled={isCleaning || isFileMissing}
                    className="cinema-btn-primary w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Cinema Clean This Episode
                  </button>

                  {series.episodes.length > 1 && (
                    <button
                      type="button"
                      onClick={handleCinemaCleanAll}
                      disabled={isCleaning}
                      className="tactile w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-ember-500/15 hover:bg-ember-500/25 border border-ember-500/35 text-xs font-medium text-ember-200 disabled:opacity-40 disabled:pointer-events-none"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-ember-400" />
                      Cinema Clean All ({series.episodes.length} Eps)
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={handleExportClean}
                disabled={exporting || !activeRegions.some((r) => r.enabled)}
                className="tactile w-full inline-flex items-center justify-center gap-2 py-1.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-[11px] font-medium text-zinc-300 disabled:opacity-40"
              >
                {exporting ? (
                  <Loader2 className="w-3 h-3 animate-spin text-ember-400" />
                ) : (
                  <Download className="w-3 h-3 text-ember-400" />
                )}
                {exporting ? 'Exporting Copy...' : 'Export Separate Clean Copy...'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2) INTRO, OUTRO & CHAPTERS STUDIO */}
      {!minimized && !wmEditMode && activePanel === 'intro' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-popover-in absolute top-16 right-5 z-40 w-80 rounded-2xl p-4 space-y-4 max-h-[76vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="w-4 h-4 text-ember-400" />
              OP / ED & Chapters
            </div>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Opening Intro */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              Opening / Intro (OP)
            </div>
            {episode.intro ? (
              <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/25 text-xs text-amber-200 flex items-center justify-between font-mono tabular-nums gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  {(episode.intro.label || episode.intro.source === 'manual') && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-100 text-[10px] font-sans font-semibold shrink-0">
                      {episode.intro.source === 'manual' ? 'Manual' : episode.intro.label}
                    </span>
                  )}
                  <span>
                    {formatTime(episode.intro.start)} → {formatTime(episode.intro.end)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={clearManualIntro}
                  className="text-red-400 hover:text-red-300 text-[11px] font-sans shrink-0"
                >
                  Clear
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-zinc-400">No intro marker set yet.</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={setManualIntroStart}
                className="tactile px-2.5 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200 font-mono tabular-nums"
              >
                Start = {formatTime(currentTime)}
              </button>
              <button
                type="button"
                onClick={setManualIntroEnd}
                className="tactile px-2.5 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200 font-mono tabular-nums"
              >
                End = {formatTime(currentTime)}
              </button>
            </div>
            {!isStandalone && onScanIntros && (
              <button
                type="button"
                disabled={isScanningIntros}
                onClick={() => onScanIntros(series.id, episode.season)}
                className="tactile w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/30 text-amber-200 text-xs font-medium disabled:opacity-45"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                {isScanningIntros
                  ? 'Scan Running…'
                  : episode.season
                  ? `Smart Scan ${episode.season} Intros`
                  : 'Smart Scan Series Intros'}
              </button>
            )}
          </div>

          {/* Ending Outro */}
          <div className="space-y-2 pt-3 border-t border-white/[0.08]">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">
                Ending / Credits (ED)
              </div>
              {hasPostCredits && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9.5px] font-semibold">
                  Post-Credits Safe
                </span>
              )}
            </div>
            {episode.outro ? (
              <div className="p-2.5 rounded-xl bg-violet-500/12 border border-violet-500/25 text-xs text-violet-200 flex items-center justify-between font-mono tabular-nums gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  {(episode.outro.label || episode.outro.source === 'manual') && (
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/25 text-violet-100 text-[10px] font-sans font-semibold shrink-0">
                      {episode.outro.source === 'manual' ? 'Manual' : episode.outro.label}
                    </span>
                  )}
                  <span>
                    {formatTime(episode.outro.start)} → {formatTime(episode.outro.end)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={clearManualOutro}
                  className="text-red-400 hover:text-red-300 text-[11px] font-sans shrink-0"
                >
                  Clear
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-zinc-400">
                Auto-detect repeating ED songs or mark credits manually.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={setManualOutroStart}
                className="tactile px-2.5 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200 font-mono tabular-nums"
              >
                Start = {formatTime(currentTime)}
              </button>
              <button
                type="button"
                onClick={setManualOutroEnd}
                className="tactile px-2.5 py-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200 font-mono tabular-nums"
              >
                End = {formatTime(currentTime)}
              </button>
            </div>
            {!isStandalone && onScanOutros && (
              <button
                type="button"
                disabled={isScanningIntros}
                onClick={() => onScanOutros(series.id, episode.season)}
                className="tactile w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-violet-500/12 hover:bg-violet-500/22 border border-violet-500/30 text-violet-200 text-xs font-medium disabled:opacity-45"
              >
                <FastForward className="w-3.5 h-3.5 text-violet-400" />
                {isScanningIntros
                  ? 'Scan Running…'
                  : episode.season
                  ? `Smart Scan ${episode.season} Outros`
                  : 'Smart Scan Series Outros'}
              </button>
            )}
          </div>

          {/* Chapters List (MKV/MP4 Embedded or Virtual OP/ED Markers) */}
          {effectiveChapters.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                  <ListOrdered className="w-3.5 h-3.5 text-ember-400" />
                  Chapters ({effectiveChapters.length})
                </span>
                <span className="text-[10px] font-mono text-zinc-500">PgUp / PgDn</span>
              </div>
              <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
                {effectiveChapters.map((ch) => {
                  const isCurrent = currentTime >= ch.start && currentTime < ch.end;
                  return (
                    <button
                      key={`${ch.index}-${ch.start}`}
                      type="button"
                      onClick={() => seekTo(ch.start)}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                        isCurrent
                          ? 'bg-ember-500/20 text-ember-200 border border-ember-500/35'
                          : 'bg-surface-850/70 hover:bg-white/10 text-zinc-300 border border-transparent'
                      }`}
                    >
                      <span className="truncate">{ch.title}</span>
                      <span className="font-mono text-[10.5px] tabular-nums text-zinc-400 shrink-0">
                        {formatTime(ch.start)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3) PICTURE & ASPECT STUDIO */}
      {!minimized && !wmEditMode && activePanel === 'picture' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-popover-in absolute top-16 right-5 z-40 w-80 rounded-2xl p-4 space-y-4 max-h-[75vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <SlidersHorizontal className="w-4 h-4 text-ember-400" />
              Picture & Aspect Studio
            </div>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* #01 Real-Time WebGL2 Anime4K Upscaler */}
          <div className="p-2.5 rounded-xl bg-surface-850/90 border border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ember-300">
                <Zap className="w-3.5 h-3.5 text-ember-400" />
                WebGL2 Anime4K Upscaler
              </span>
              {anime4kMode !== 'off' && (
                <span className="px-1.5 py-0.5 rounded bg-ember-500/25 text-ember-200 text-[9.5px] font-mono font-bold uppercase">
                  {anime4kMode}
                </span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'off', label: 'Off' },
                  { id: 'fast', label: 'Fast' },
                  { id: 'hq', label: 'HQ 4K' },
                  { id: 'dehalo', label: 'De-Halo' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setAnime4kMode(m.id);
                    onUpdateSettings({ anime4kMode: m.id }).catch(() => {});
                    showSeekFlash(m.id === 'off' ? 'Anime4K OFF' : `Anime4K: ${m.label}`);
                  }}
                  className={`tactile py-1.5 rounded-lg text-[10.5px] font-semibold border ${
                    anime4kMode === m.id
                      ? 'bg-ember-500/25 border-ember-500 text-ember-100'
                      : 'bg-surface-900 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {anime4kMode !== 'off' && (
              <label className="flex items-center justify-between pt-1 text-[11px] text-zinc-300 cursor-pointer">
                <span>Live Split Compare (Orig | 4K)</span>
                <input
                  type="checkbox"
                  checked={anime4kSplitCompare}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAnime4kSplitCompare(next);
                    onUpdateSettings({ anime4kSplitCompare: next }).catch(() => {});
                  }}
                  className="accent-ember-500"
                />
              </label>
            )}
          </div>

          {/* 1-Click Color Presets */}
          <div>
            <div className="text-[11px] text-zinc-400 mb-1.5">Cinema Presets</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(VIDEO_PRESET_FILTERS) as VideoPreset[]).map((key) => {
                const p = VIDEO_PRESET_FILTERS[key];
                const active = videoPreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyVideoPreset(key)}
                    title={p.desc}
                    className={`tactile py-1.5 px-2 rounded-lg text-[11px] font-medium border truncate ${
                      active
                        ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                        : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Fine Sliders */}
          <div className="space-y-2.5">
            {(
              [
                { key: 'brightness', label: 'Brightness', min: 50, max: 160, unit: '%' },
                { key: 'contrast', label: 'Contrast', min: 50, max: 160, unit: '%' },
                { key: 'saturate', label: 'Saturation', min: 0, max: 200, unit: '%' },
                { key: 'warmth', label: 'Eye-Care Warmth', min: 0, max: 60, unit: '%' },
                { key: 'sharpen', label: 'Anime Crispness', min: 0, max: 100, unit: '%' },
              ] as const
            ).map((s) => (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-300">{s.label}</span>
                  <span className="font-mono tabular-nums text-ember-300">
                    {videoFilters[s.key]}
                    {s.unit}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  value={videoFilters[s.key]}
                  onChange={(e) => updateSingleFilter(s.key, Number(e.target.value))}
                  className="ember-slider w-full"
                />
              </div>
            ))}
          </div>

          {/* Aspect Ratio & Transform */}
          <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
            <div className="text-[11px] text-zinc-400">Aspect Ratio & Crop</div>
            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  { id: 'fit', label: 'Fit' },
                  { id: 'fill', label: 'Crop' },
                  { id: '16:9', label: '16:9' },
                  { id: '21:9', label: '21:9' },
                  { id: 'stretch', label: 'Full' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setAspectMode(m.id)}
                  className={`tactile py-1.5 rounded-lg text-[10.5px] font-medium border ${
                    aspectMode === m.id
                      ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                      : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-300">Zoom</span>
                <span className="font-mono tabular-nums text-ember-300">
                  {Math.round(videoZoom * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={2}
                step={0.05}
                value={videoZoom}
                onChange={(e) => setVideoZoom(parseFloat(e.target.value))}
                className="ember-slider w-full"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFlipH((f) => !f)}
                className={`tactile flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl border text-xs ${
                  flipH
                    ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                    : 'bg-surface-850 border-white/10 text-zinc-300'
                }`}
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                Flip H
              </button>
              <button
                type="button"
                onClick={() => setRotateDeg((d) => (d + 90) % 360)}
                className={`tactile flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl border text-xs ${
                  rotateDeg !== 0
                    ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                    : 'bg-surface-850 border-white/10 text-zinc-300'
                }`}
              >
                <RotateCwSquare className="w-3.5 h-3.5" />
                Rotate {rotateDeg > 0 ? `${rotateDeg}°` : ''}
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                applyVideoPreset('original');
                setAspectMode('fit');
                setVideoZoom(1);
                setFlipH(false);
                setRotateDeg(0);
              }}
              className="w-full py-1.5 text-[11px] text-zinc-400 hover:text-white"
            >
              Reset Picture & Geometry
            </button>
          </div>
        </div>
      )}

      {/* 4) BOOKMARKS STUDIO */}
      {!minimized && !wmEditMode && activePanel === 'bookmarks' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-popover-in absolute top-16 right-5 z-40 w-80 rounded-2xl p-4 space-y-3 max-h-[72vh] flex flex-col"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bookmark className="w-4 h-4 text-ember-400" />
              Scene Bookmarks
            </div>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAddBookmark();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={bookmarkLabel}
              onChange={(e) => setBookmarkLabel(e.target.value)}
              placeholder={`Label at ${formatTime(currentTime)}...`}
              className="flex-1 px-3 py-1.5 rounded-xl bg-surface-850 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
            />
            <button
              type="submit"
              className="cinema-btn-primary px-3 py-1.5 rounded-xl text-white text-xs font-semibold shrink-0"
            >
              Pin
            </button>
          </form>

          <div className="flex-1 overflow-y-auto space-y-1.5">
            {(episode.bookmarks || []).length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500">
                No bookmarks in this episode yet. Press <kbd className="font-mono text-zinc-300">B</kbd> anytime to pin a scene.
              </div>
            ) : (
              (episode.bookmarks || []).map((bm) => (
                <div
                  key={bm.id}
                  onClick={() => seekTo(bm.time)}
                  className="group flex items-center gap-2.5 p-2 rounded-xl bg-surface-850/75 hover:bg-surface-800 border border-white/[0.06] cursor-pointer"
                >
                  {bm.thumbDataUrl && (
                    <img
                      src={bm.thumbDataUrl}
                      alt={bm.label}
                      className="w-14 aspect-video rounded-md object-cover shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-zinc-100 truncate">{bm.label}</div>
                    <div className="text-[10.5px] font-mono tabular-nums text-ember-400">
                      {formatTime(bm.time)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      const updated = await window.emberAPI.removeBookmark(
                        series.id,
                        episode.id,
                        bm.id
                      );
                      if (updated) onSeriesUpdated(updated);
                    }}
                    className="p-1 text-zinc-500 hover:text-red-400 opacity-0 group-hover:opacity-100"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 5) TOOLS & SLEEP TIMER POPOVER */}
      {!minimized && !wmEditMode && activePanel === 'tools' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-popover-in absolute top-16 right-5 z-40 w-72 rounded-2xl p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-white">Cinema Tools</span>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* A-B Repeat */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <Repeat className="w-3.5 h-3.5 text-emerald-400" /> A–B Scene Loop
              </span>
              {loopA !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setLoopA(null);
                    setLoopB(null);
                  }}
                  className="text-red-400 hover:text-red-300"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setLoopA(currentTime)}
                className="tactile py-1.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs font-mono text-zinc-200"
              >
                {loopA !== null ? `A: ${formatTime(loopA)}` : 'Set Point A'}
              </button>
              <button
                type="button"
                onClick={() => setLoopB(currentTime)}
                disabled={loopA === null || currentTime <= loopA}
                className="tactile py-1.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs font-mono text-zinc-200 disabled:opacity-40"
              >
                {loopB !== null ? `B: ${formatTime(loopB)}` : 'Set Point B'}
              </button>
            </div>
          </div>

          {/* Sleep Timer */}
          <div className="space-y-1.5 pt-2 border-t border-white/[0.08]">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <Moon className="w-3.5 h-3.5 text-violet-400" /> Sleep Timer
              </span>
              {(sleepTimerEndsAt || sleepOnEpEnd) && (
                <button
                  type="button"
                  onClick={() => {
                    setSleepTimerEndsAt(null);
                    setSleepOnEpEnd(false);
                  }}
                  className="text-red-400"
                >
                  Off
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[15, 30, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    setSleepOnEpEnd(false);
                    setSleepTimerEndsAt(Date.now() + mins * 60000);
                    showSeekFlash(`Sleep in ${mins}m`);
                  }}
                  className="tactile py-1.5 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs text-zinc-200 font-mono"
                >
                  {mins}m
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSleepTimerEndsAt(null);
                  setSleepOnEpEnd((s) => !s);
                  showSeekFlash(sleepOnEpEnd ? 'Sleep Off' : 'Sleep at Ep End');
                }}
                className={`tactile col-span-2 py-1.5 rounded-xl border text-xs ${
                  sleepOnEpEnd
                    ? 'bg-violet-500/20 border-violet-500 text-violet-200'
                    : 'bg-surface-850 border-white/10 text-zinc-200'
                }`}
              >
                End of Episode
              </button>
            </div>
          </div>

          {/* Quick Utility Buttons */}
          <div className="space-y-1 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({ ambilightEnabled: !settings.ambilightEnabled })
              }
              className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center justify-between text-xs text-zinc-200"
            >
              <span className="inline-flex items-center gap-2">
                <Sun className="w-3.5 h-3.5 text-ember-400" />
                Ambilight Cinema Glow
              </span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                  settings.ambilightEnabled
                    ? 'bg-ember-500/25 text-ember-300'
                    : 'bg-white/10 text-zinc-500'
                }`}
              >
                {settings.ambilightEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            {onToggleAlwaysOnTop && (
              <button
                type="button"
                onClick={onToggleAlwaysOnTop}
                className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center justify-between text-xs text-zinc-200"
              >
                <span className="inline-flex items-center gap-2">
                  <Pin className="w-3.5 h-3.5 text-ember-400" />
                  Always on Top (T)
                </span>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                    alwaysOnTop
                      ? 'bg-ember-500/25 text-ember-300'
                      : 'bg-white/10 text-zinc-500'
                  }`}
                >
                  {alwaysOnTop ? 'ON' : 'OFF'}
                </span>
              </button>
            )}

            {!isStandalone && (
              <button
                type="button"
                onClick={handleSetFrameAsCover}
                className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center gap-2 text-xs text-zinc-200"
              >
                <ImageIcon className="w-3.5 h-3.5 text-ember-400" />
                Use Current Frame as Series Cover
              </button>
            )}

            <button
              type="button"
              onClick={() => window.emberAPI.revealPath(episode.filePath)}
              className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center gap-2 text-xs text-zinc-200"
            >
              <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
              Show File in Explorer
            </button>

            <button
              type="button"
              onClick={() => {
                setShowStatsHud((s) => !s);
                setActivePanel(null);
              }}
              className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center gap-2 text-xs text-zinc-200"
            >
              <Activity className="w-3.5 h-3.5 text-zinc-400" />
              Technical Stats HUD (Tab)
            </button>

            <button
              type="button"
              onClick={() => {
                setShowShortcuts(true);
                setActivePanel(null);
              }}
              className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center gap-2 text-xs text-zinc-200"
            >
              <Keyboard className="w-3.5 h-3.5 text-zinc-400" />
              Keyboard Shortcuts (?)
            </button>
          </div>
        </div>
      )}

      {/* 6) EPISODES DRAWER */}
      {!minimized && !wmEditMode && activePanel === 'episodes' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-slide-right-in absolute top-16 bottom-28 right-5 z-40 w-80 rounded-2xl flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-[0.1em] text-zinc-200">
              Episodes ({series.episodes.length})
            </span>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {series.episodes.length > 8 && (
            <div className="p-2.5 border-b border-white/[0.06]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={epDrawerSearch}
                  onChange={(e) => setEpDrawerSearch(e.target.value)}
                  placeholder="Jump to episode..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-surface-950/80 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-ember-500"
                />
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
            {filteredDrawerEpisodes.map((ep, idx) => {
              const active = ep.id === episode.id;
              const prevSeason = idx > 0 ? filteredDrawerEpisodes[idx - 1].season : undefined;
              const showSeasonHeader = ep.season && ep.season !== prevSeason;
              const pct =
                ep.duration > 0
                  ? Math.min(100, Math.round((ep.lastPosition / ep.duration) * 100))
                  : 0;
              return (
                <React.Fragment key={ep.id}>
                  {showSeasonHeader && (
                    <div className="px-4 py-1.5 bg-surface-950/95 text-[10px] font-bold uppercase tracking-[0.12em] text-ember-400 sticky top-0 z-10">
                      {ep.season}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectEpisode(ep);
                      setActivePanel(null);
                    }}
                    className={`w-full text-left px-4 py-3 flex items-center gap-3 transition-colors ${
                      active
                        ? 'bg-ember-500/20 text-ember-100'
                        : 'hover:bg-white/[0.05] text-zinc-300'
                    }`}
                  >
                    <span
                      className={`font-mono text-xs font-bold shrink-0 tabular-nums ${
                        active ? 'text-ember-400' : 'text-zinc-500'
                      }`}
                    >
                      {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{ep.title}</div>
                      <div className="text-[10px] text-zinc-500 mt-0.5 font-mono tabular-nums">
                        {ep.duration > 0 ? formatTime(ep.duration) : '--:--'}
                        {ep.watermarkCleaned ? ' • Clean' : ''}
                        {ep.intro ? ` • ${ep.intro.label || 'OP'}` : ''}
                      </div>
                      {pct > 0 && !ep.watched && (
                        <div className="mt-1.5 h-0.5 w-full rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full bg-ember-500" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                    {ep.watched && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      {/* 7) #08 SUBTITLE-TEXT SCENE SEARCH ("FIND THAT LINE" — Ctrl+F) */}
      {!minimized && !wmEditMode && activePanel === 'dialogue-search' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="cinema-glass-strong animate-popover-in absolute top-16 right-5 z-40 w-96 rounded-2xl p-4 space-y-3 max-h-[72vh] flex flex-col"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <MessageSquare className="w-4 h-4 text-sky-400" />
              Find That Line
              <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                Ctrl+F
              </kbd>
            </div>
            <button
              type="button"
              onClick={() => setActivePanel(null)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={dialogueInputRef}
                type="text"
                value={dialogueQuery}
                onChange={(e) => setDialogueQuery(e.target.value)}
                placeholder="Type any quote or word..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-surface-900 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500"
              />
            </div>
            {!isStandalone && series.episodes.length > 1 && (
              <div className="flex items-center p-0.5 rounded-xl bg-surface-900 border border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => setDialogueScope('episode')}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-medium ${
                    dialogueScope === 'episode'
                      ? 'bg-sky-500 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Ep
                </button>
                <button
                  type="button"
                  onClick={() => setDialogueScope('series')}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-medium ${
                    dialogueScope === 'series'
                      ? 'bg-sky-500 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Series
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 min-h-[120px]">
            {dialogueLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                Searching subtitle dialogue…
              </div>
            ) : dialogueQuery.trim().length < 2 ? (
              <div className="py-6 text-center text-xs text-zinc-500">
                Enter at least 2 characters to search spoken lines across subtitles and jump straight to the exact second.
              </div>
            ) : dialogueHits.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500">
                No dialogue matches for "{dialogueQuery}".
              </div>
            ) : (
              dialogueHits.map((hit, idx) => (
                <button
                  key={`${hit.episodeId || episode.id}-${hit.start}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (hit.episodeId && hit.episodeId !== episode.id) {
                      const target = series.episodes.find((e) => e.id === hit.episodeId);
                      if (target) {
                        onSelectEpisode(target, hit.start);
                        setActivePanel(null);
                      }
                    } else {
                      seekTo(hit.start);
                    }
                  }}
                  className="w-full text-left p-2.5 rounded-xl bg-surface-850/85 hover:bg-surface-800 border border-white/[0.06] hover:border-sky-500/40 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono">
                    <span className="text-sky-300 font-bold tabular-nums">
                      {hit.episodeNumber ? `EP ${String(hit.episodeNumber).padStart(2, '0')} • ` : ''}
                      {formatTime(hit.start)}
                    </span>
                    <span className="text-zinc-500">Jump →</span>
                  </div>
                  <div className="text-xs text-zinc-100 leading-snug line-clamp-2">
                    {hit.text}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* ====================================================================
          BOTTOM FLOATING CINEMA DOCK
         ==================================================================== */}
      {!minimized && !wmEditMode && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute bottom-0 inset-x-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-5 pt-10 pb-4 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Smart Hover-Expandable Timeline Scrubber with Live Frame Preview & Chapter Ticks */}
          <div className="relative mb-2.5">
            {/* Hover Frame Preview Card */}
            {hoverTime !== null && duration > 0 && (
              <div
                style={{ left: `${Math.max(9, Math.min(91, hoverPct))}%` }}
                className="pointer-events-none absolute bottom-7 -translate-x-1/2 z-40 flex flex-col items-center"
              >
                <div className="cinema-glass-strong rounded-xl overflow-hidden p-1 shadow-2xl max-w-[200px]">
                  {scrubPreviewUrl && (
                    <div className="w-40 aspect-video rounded-lg overflow-hidden bg-surface-950 mb-1">
                      <img
                        src={scrubPreviewUrl}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  {hoveredChapter && (
                    <div className="text-center text-[10.5px] font-medium text-ember-300 truncate px-2">
                      {hoveredChapter.title}
                    </div>
                  )}
                  <div className="text-center font-mono tabular-nums text-[11px] font-semibold text-white px-2 pb-0.5">
                    {formatTime(hoverTime)}
                  </div>
                </div>
              </div>
            )}

            <div
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                setHoverPct(ratio * 100);
                setHoverTime(ratio * duration);
              }}
              onMouseLeave={() => setHoverTime(null)}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                seekTo(ratio * duration);
              }}
              className="group py-2.5 cursor-pointer"
            >
              <div className="relative w-full h-1.5 group-hover:h-2.5 bg-white/20 rounded-full transition-all duration-150 overflow-visible">
                {/* Hover ghost progress */}
                {hoverTime !== null && (
                  <div
                    style={{ width: `${hoverPct}%` }}
                    className="absolute inset-y-0 left-0 bg-white/20 rounded-full pointer-events-none"
                  />
                )}

                {/* Highlighted Intro Region (Amber) */}
                {episode.intro && introWidthPct > 0 && (
                  <div
                    style={{ left: `${introStartPct}%`, width: `${introWidthPct}%` }}
                    className="absolute inset-y-0 bg-amber-400/80 rounded-full pointer-events-none"
                    title={`Intro: ${formatTime(episode.intro.start)} – ${formatTime(episode.intro.end)}`}
                  />
                )}

                {/* Highlighted Outro Region (Violet) */}
                {episode.outro && outroWidthPct > 0 && (
                  <div
                    style={{ left: `${outroStartPct}%`, width: `${outroWidthPct}%` }}
                    className="absolute inset-y-0 bg-violet-400/75 rounded-full pointer-events-none"
                    title={`Credits: ${formatTime(episode.outro.start)} – ${formatTime(episode.outro.end)}`}
                  />
                )}

                {/* Highlighted A-B Loop Range (Emerald) */}
                {loopA !== null && duration > 0 && (
                  <div
                    style={{
                      left: `${(loopA / duration) * 100}%`,
                      width:
                        loopB !== null
                          ? `${Math.max(0.5, ((loopB - loopA) / duration) * 100)}%`
                          : '3px',
                    }}
                    className="absolute inset-y-0 bg-emerald-400/85 rounded-full pointer-events-none"
                  />
                )}

                {/* Played Progress */}
                <div
                  style={{ width: `${progressPct}%` }}
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-ember-600 via-ember-500 to-ember-300 rounded-full pointer-events-none"
                >
                  <div className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-ember-400 shadow-[0_0_12px_rgb(var(--accent-500)/0.95)] opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>

                {/* Chapter Notches */}
                {duration > 0 &&
                  effectiveChapters.map((ch) => {
                    if (ch.start <= 1 || ch.start >= duration - 1) return null;
                    const pct = (ch.start / duration) * 100;
                    return (
                      <div
                        key={`ch-${ch.index}-${ch.start}`}
                        style={{ left: `${pct}%` }}
                        title={`${ch.title} (${formatTime(ch.start)})`}
                        className="absolute inset-y-0 -translate-x-1/2 w-[2px] bg-black/85 ring-1 ring-white/40 pointer-events-none z-[5]"
                      />
                    );
                  })}

                {/* Bookmark Pins */}
                {(episode.bookmarks || []).map((bm) => {
                  if (duration <= 0) return null;
                  const pct = (bm.time / duration) * 100;
                  return (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        seekTo(bm.time);
                      }}
                      style={{ left: `${pct}%` }}
                      title={`${bm.label} (${formatTime(bm.time)})`}
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white ring-2 ring-ember-500 hover:scale-125 transition-transform z-10"
                    />
                  );
                })}

                {/* #08 Dialogue Search Hit Pins */}
                {duration > 0 &&
                  dialogueHits
                    .filter((h) => !h.episodeId || h.episodeId === episode.id)
                    .slice(0, 40)
                    .map((hit, idx) => {
                      const pct = Math.max(0, Math.min(100, (hit.start / duration) * 100));
                      return (
                        <button
                          key={`dhit-${idx}-${hit.start}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            seekTo(hit.start);
                          }}
                          style={{ left: `${pct}%` }}
                          title={`"${hit.text}" (${formatTime(hit.start)})`}
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-sky-300 ring-2 ring-sky-500/80 hover:scale-150 transition-transform z-[11]"
                        />
                      );
                    })}
              </div>
            </div>
          </div>

          {/* Controls Row */}
          <div className="flex items-center justify-between gap-3">
            {/* Left Transport + Volume + Time */}
            <div className="flex items-center gap-1.5">
              {!isStandalone && (
                <button
                  type="button"
                  onClick={() => prevEp && onSelectEpisode(prevEp)}
                  disabled={!prevEp}
                  className="tactile p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-30"
                  title="Previous Episode (P)"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => skipBy(-settings.seekSeconds)}
                className="tactile p-2 rounded-xl text-zinc-200 hover:text-ember-300 hover:bg-white/10 flex items-center gap-0.5"
                title={`Rewind ${settings.seekSeconds}s (←)`}
              >
                <RotateCcw className="w-4 h-4" />
                <span className="text-[10px] font-mono font-bold tabular-nums">
                  {settings.seekSeconds}
                </span>
              </button>

              <button
                type="button"
                onClick={togglePlay}
                className="cinema-btn-primary w-10 h-10 rounded-full text-white flex items-center justify-center"
                title="Play / Pause (Space)"
              >
                {playing ? (
                  <Pause className="w-4 h-4 fill-white" />
                ) : (
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => skipBy(settings.seekSeconds)}
                className="tactile p-2 rounded-xl text-zinc-200 hover:text-ember-300 hover:bg-white/10 flex items-center gap-0.5"
                title={`Forward ${settings.seekSeconds}s (→)`}
              >
                <span className="text-[10px] font-mono font-bold tabular-nums">
                  {settings.seekSeconds}
                </span>
                <RotateCw className="w-4 h-4" />
              </button>

              {!isStandalone && (
                <button
                  type="button"
                  onClick={() => nextEp && onSelectEpisode(nextEp)}
                  disabled={!nextEp}
                  className="tactile p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-30"
                  title="Next Episode (N)"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}

              {/* Volume + 200% Boost Slider */}
              <div className="flex items-center gap-1.5 ml-1.5">
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="tactile p-1.5 rounded-lg text-zinc-300 hover:text-white"
                  title="Mute (M)"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <Volume2 className={`w-4 h-4 ${volume > 1 ? 'text-ember-400' : ''}`} />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    setMuted(false);
                    setVolume(parseFloat(e.target.value));
                  }}
                  className="ember-slider w-20"
                  title={`Volume: ${Math.round((muted ? 0 : volume) * 100)}% (supports up to 200% boost)`}
                />
                {volume > 1 && !muted && (
                  <span className="font-mono text-[10px] font-bold text-ember-400 tabular-nums">
                    {Math.round(volume * 100)}%
                  </span>
                )}
              </div>

              {/* Clickable Time / Remaining Toggle */}
              <button
                type="button"
                onClick={() => setShowRemaining((r) => !r)}
                className="ml-2 px-2 py-1 rounded-lg hover:bg-white/[0.06] text-xs font-mono tabular-nums text-zinc-200"
                title="Click to toggle remaining time"
              >
                <span>{formatTime(currentTime)}</span>
                <span className="text-zinc-500 mx-1">/</span>
                <span className="text-zinc-400">
                  {showRemaining ? `-${formatTime(remainingSec)}` : formatTime(duration)}
                </span>
              </button>
            </div>

            {/* Right Cinema Studio Cluster */}
            <div className="flex items-center gap-1 relative">
              {/* Screenshot */}
              <button
                type="button"
                onClick={handleTakeScreenshot}
                className="tactile p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10"
                title="Capture Full-Res Screenshot (S)"
              >
                <Camera className="w-4 h-4" />
              </button>

              {/* Speed Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => togglePanel('speed')}
                  className={`tactile px-2.5 py-1.5 rounded-xl text-xs font-mono tabular-nums ${
                    activePanel === 'speed' || playbackRate !== 1
                      ? 'bg-ember-500/20 text-ember-300'
                      : 'text-zinc-300 hover:text-white hover:bg-white/10'
                  }`}
                  title="Playback Speed ([ / ])"
                >
                  {playbackRate}x
                </button>
                {activePanel === 'speed' && (
                  <div className="cinema-glass-strong animate-popover-in absolute bottom-12 right-0 w-60 rounded-2xl p-3.5 space-y-3 z-50">
                    <div className="flex items-center justify-between text-xs font-semibold text-white">
                      <span className="inline-flex items-center gap-1.5">
                        <Gauge className="w-3.5 h-3.5 text-ember-400" /> Speed
                      </span>
                      <span className="font-mono text-ember-300 tabular-nums">
                        {playbackRate.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={4}
                      step={0.05}
                      value={playbackRate}
                      onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
                      className="ember-slider w-full"
                    />
                    <div className="grid grid-cols-4 gap-1">
                      {[0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => setPlaybackRate(spd)}
                          className={`tactile py-1 rounded-lg text-[11px] font-mono ${
                            playbackRate === spd
                              ? 'bg-ember-500 text-white'
                              : 'bg-surface-850 text-zinc-300 hover:text-white'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Audio Tracks + Dialogue Boost + Sync Delay + 6-Band Equalizer Studio */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => togglePanel('audio')}
                  className={`tactile p-2 rounded-xl ${
                    activePanel === 'audio' ||
                    audioPreset !== 'flat' ||
                    dialogueBoost ||
                    audioDelayMs > 0
                      ? 'bg-ember-500/20 text-ember-300'
                      : 'text-zinc-300 hover:text-white hover:bg-white/10'
                  }`}
                  title="Audio Tracks, Dialogue Boost, Sync Delay & Equalizer"
                >
                  <AudioLines className="w-4 h-4" />
                </button>
                {activePanel === 'audio' && (
                  <div className="cinema-glass-strong animate-popover-in absolute bottom-12 right-0 w-80 rounded-2xl p-4 space-y-3.5 z-50 max-h-[68vh] overflow-y-auto">
                    <div className="flex items-center justify-between text-xs font-semibold text-white">
                      <span className="inline-flex items-center gap-1.5">
                        <AudioLines className="w-3.5 h-3.5 text-ember-400" />
                        Audio Studio
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          applyAudioPreset('flat');
                          setAudioDelayMs(0);
                          setDialogueBoost(false);
                          onUpdateSettings({ dialogueBoost: false }).catch(() => {});
                        }}
                        className="text-[11px] text-zinc-400 hover:text-white font-normal"
                      >
                        Reset
                      </button>
                    </div>

                    {/* Embedded Audio Tracks (with per-series preference memory) */}
                    {mediaInfo && mediaInfo.audioTracks.length > 1 && (
                      <div className="space-y-1 pb-2.5 border-b border-white/[0.08]">
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500">
                          <span>Audio Track</span>
                          {!isStandalone &&
                            (series.preferredAudioLang || series.preferredAudioTitle) && (
                              <span className="text-emerald-400 normal-case font-medium">
                                Remembered for series
                              </span>
                            )}
                        </div>
                        {mediaInfo.audioTracks.map((t) => (
                          <button
                            key={t.index}
                            type="button"
                            onClick={() => handleSelectAudio(t.index)}
                            className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                          >
                            <span className="truncate">{t.title}</span>
                            {selectedAudioTrack === t.index && (
                              <Check className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Dialogue Boost (Loudness Leveler) */}
                    <button
                      type="button"
                      onClick={() => {
                        const next = !dialogueBoost;
                        setDialogueBoost(next);
                        onUpdateSettings({ dialogueBoost: next }).catch(() => {});
                        showSeekFlash(next ? 'Dialogue Boost ON' : 'Dialogue Boost OFF');
                      }}
                      className={`tactile w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 ${
                        dialogueBoost
                          ? 'bg-ember-500/18 border-ember-500/50 text-ember-100'
                          : 'bg-surface-850/90 border-white/10 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold flex items-center gap-1.5">
                          <Mic className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                          Dialogue Boost
                        </div>
                        <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                          Lifts voices & tames loud explosions
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                          dialogueBoost
                            ? 'bg-ember-500 text-white'
                            : 'bg-white/10 text-zinc-400'
                        }`}
                      >
                        {dialogueBoost ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    {/* Live Audio Sync Delay (0 .. +2000ms) */}
                    <div className="space-y-2 pb-2.5 border-b border-white/[0.08]">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Audio Sync Delay</span>
                        <span className="font-mono text-ember-300 tabular-nums">
                          +{audioDelayMs} ms
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={2000}
                        step={25}
                        value={audioDelayMs}
                        onChange={(e) => setAudioDelayMs(Number(e.target.value))}
                        className="ember-slider w-full"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAudioDelayMs((d) => Math.max(0, d - 50))}
                          className="tactile flex-1 py-1 rounded-lg bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs font-mono text-zinc-200"
                        >
                          -50ms
                        </button>
                        <button
                          type="button"
                          onClick={() => setAudioDelayMs(0)}
                          className="tactile px-2.5 py-1 rounded-lg bg-surface-850 hover:bg-surface-800 border border-white/10 text-[11px] text-zinc-400"
                        >
                          0ms
                        </button>
                        <button
                          type="button"
                          onClick={() => setAudioDelayMs((d) => Math.min(2000, d + 50))}
                          className="tactile flex-1 py-1 rounded-lg bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs font-mono text-zinc-200"
                        >
                          +50ms
                        </button>
                      </div>
                    </div>

                    {/* EQ Presets */}
                    <div className="grid grid-cols-3 gap-1.5">
                      {(Object.keys(AUDIO_PRESET_GAINS) as AudioPreset[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => applyAudioPreset(p)}
                          title={AUDIO_PRESET_GAINS[p].desc}
                          className={`tactile py-1.5 px-1.5 rounded-lg text-[11px] font-medium border truncate ${
                            audioPreset === p
                              ? 'bg-ember-500/20 border-ember-500 text-ember-200'
                              : 'bg-surface-850 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {AUDIO_PRESET_GAINS[p].label}
                        </button>
                      ))}
                    </div>

                    {/* 6-Band EQ Sliders */}
                    <div className="space-y-2 pt-1">
                      {AUDIO_BANDS.map((band, idx) => (
                        <div key={band.freq} className="flex items-center gap-2.5">
                          <span className="w-10 text-[10.5px] font-mono text-zinc-400 tabular-nums">
                            {band.label}
                          </span>
                          <input
                            type="range"
                            min={-12}
                            max={12}
                            step={1}
                            value={audioEq[idx] || 0}
                            onChange={(e) => updateEqBand(idx, Number(e.target.value))}
                            className="ember-slider flex-1"
                          />
                          <span className="w-10 text-right text-[10.5px] font-mono text-ember-300 tabular-nums">
                            {audioEq[idx] > 0 ? `+${audioEq[idx]}` : audioEq[idx]}dB
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Subtitles Studio (Tracks + Sidecar Auto-Detect + Per-Series Memory + Delay + Styling) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => togglePanel('subtitles')}
                  className={`tactile p-2 rounded-xl ${
                    activePanel === 'subtitles' || selectedSubTrack !== -1
                      ? 'bg-ember-500/20 text-ember-300'
                      : 'text-zinc-300 hover:text-white hover:bg-white/10'
                  }`}
                  title="Subtitle Studio (Delay Z/X)"
                >
                  <Subtitles className="w-4 h-4" />
                </button>
                {activePanel === 'subtitles' && (
                  <div className="cinema-glass-strong animate-popover-in absolute bottom-12 right-0 w-72 rounded-2xl p-3.5 space-y-3 z-50 max-h-[65vh] overflow-y-auto">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-white">Subtitle Studio</span>
                        {useNativeAss && assStatus.active && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/35 text-[9.5px] font-bold text-emerald-300">
                            libass{assStatus.fontCount > 0 ? ` • ${assStatus.fontCount}f` : ''}
                          </span>
                        )}
                      </div>
                      {!isStandalone &&
                        (series.preferredSubLang || series.preferredSubTitle) && (
                          <span className="text-[10px] text-emerald-400 font-medium">
                            Remembered
                          </span>
                        )}
                    </div>

                    {isAssTrack && (
                      <label className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-surface-850/90 border border-white/[0.08] text-[11px] text-zinc-200 cursor-pointer">
                        <span>Native .ASS Typesetting (libass)</span>
                        <input
                          type="checkbox"
                          checked={settings.nativeAssEnabled !== false}
                          onChange={(e) =>
                            onUpdateSettings({ nativeAssEnabled: e.target.checked })
                          }
                          className="accent-ember-500"
                        />
                      </label>
                    )}

                    <div className="space-y-0.5">
                      <button
                        type="button"
                        onClick={() => handleSelectSubtitle(-1)}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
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
                            type="button"
                            onClick={() => handleSelectSubtitle(t.index)}
                            className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-zinc-200 hover:bg-white/10 flex items-center justify-between"
                          >
                            <span className="truncate">{t.title}</span>
                            {selectedSubTrack === t.index && (
                              <Check className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                            )}
                          </button>
                        ))}

                      {sidecarSubs.map((sub) => (
                        <button
                          key={sub.filePath}
                          type="button"
                          onClick={() =>
                            handleSelectSubtitle('external', sub.filePath, sub.label)
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-amber-200 hover:bg-white/10 flex items-center justify-between"
                        >
                          <span className="truncate">{sub.label}</span>
                          {selectedSubTrack === 'external' &&
                            externalSubPath === sub.filePath && (
                              <Check className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                            )}
                        </button>
                      ))}

                      <button
                        type="button"
                        onClick={handleLoadExternalSub}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-ember-400 hover:bg-white/10 font-medium"
                      >
                        + Load External (.srt / .ass / .vtt)
                      </button>

                      {/* #07 1-Click Built-In Online Subtitle Downloader */}
                      <button
                        type="button"
                        onClick={() => setShowOnlineSubs((v) => !v)}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-sky-300 hover:bg-white/10 font-medium flex items-center justify-between"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Globe className="w-3.5 h-3.5" />
                          Find Subtitles Online
                        </span>
                        <span className="text-[10px] text-zinc-400">
                          {showOnlineSubs ? 'Hide' : 'Open'}
                        </span>
                      </button>
                    </div>

                    {showOnlineSubs && (
                      <div className="pt-2 border-t border-white/[0.08] space-y-2">
                        <div className="flex items-center gap-1.5">
                          <select
                            value={onlineSubLang}
                            onChange={(e) => setOnlineSubLang(e.target.value)}
                            className="px-2 py-1.5 rounded-lg bg-surface-850 border border-white/10 text-[11px] text-zinc-200 focus:outline-none focus:border-sky-500"
                          >
                            <option value="en">English</option>
                            <option value="ar">Arabic</option>
                            <option value="ja">Japanese</option>
                            <option value="fr">French</option>
                            <option value="es">Spanish</option>
                            <option value="de">German</option>
                            <option value="pt">Portuguese</option>
                          </select>
                          <button
                            type="button"
                            disabled={onlineSubLoading}
                            onClick={handleSearchOnlineSubs}
                            className="flex-1 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-500/40 text-sky-200 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            {onlineSubLoading ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Search className="w-3 h-3" />
                            )}
                            {onlineSubLoading ? 'Searching…' : 'Search'}
                          </button>
                        </div>

                        {onlineSubResults.length > 0 && (
                          <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                            {onlineSubResults.map((item) => (
                              <div
                                key={item.id}
                                className="p-2 rounded-lg bg-surface-850/90 border border-white/[0.06] flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] text-zinc-100 truncate">
                                    {item.fileName}
                                  </div>
                                  <div className="text-[9.5px] text-zinc-400 font-mono uppercase">
                                    {item.provider} • .{item.format}
                                    {item.hearingImpaired ? ' • HI' : ''}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={Boolean(onlineSubDownloadingId)}
                                  onClick={() => handleDownloadOnlineSub(item)}
                                  className="shrink-0 px-2 py-1 rounded-md bg-ember-500/25 hover:bg-ember-500/40 border border-ember-500/45 text-ember-100 text-[10.5px] font-semibold disabled:opacity-50"
                                >
                                  {onlineSubDownloadingId === item.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    'Apply'
                                  )}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Live Subtitle Timing Delay */}
                    <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Timing Delay (Z / X)</span>
                        <span className="font-mono text-ember-300 tabular-nums">
                          {subDelayMs > 0 ? `+${subDelayMs}` : subDelayMs} ms
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSubDelayMs((d) => Math.max(-5000, d - 100))}
                          className="tactile flex-1 py-1 rounded-lg bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs font-mono text-zinc-200"
                        >
                          -100ms
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubDelayMs(0)}
                          className="tactile px-2.5 py-1 rounded-lg bg-surface-850 hover:bg-surface-800 border border-white/10 text-[11px] text-zinc-400"
                        >
                          0
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubDelayMs((d) => Math.min(5000, d + 100))}
                          className="tactile flex-1 py-1 rounded-lg bg-surface-850 hover:bg-surface-800 border border-white/10 text-xs font-mono text-zinc-200"
                        >
                          +100ms
                        </button>
                      </div>
                    </div>

                    {/* Quick Subtitle Size */}
                    <div className="pt-2.5 border-t border-white/[0.08] space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Text Size</span>
                        <span className="font-mono text-ember-300 tabular-nums">
                          {settings.subtitleStyle.fontSize}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={75}
                        max={175}
                        step={5}
                        value={settings.subtitleStyle.fontSize}
                        onChange={(e) =>
                          onUpdateSettings({
                            subtitleStyle: {
                              ...settings.subtitleStyle,
                              fontSize: Number(e.target.value),
                            },
                          })
                        }
                        className="ember-slider w-full"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Picture-in-Picture */}
              <button
                type="button"
                onClick={togglePiP}
                className="tactile p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10"
                title="Picture-in-Picture (I)"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>

              {/* Fullscreen */}
              <button
                type="button"
                onClick={toggleFullscreen}
                className="tactile p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10"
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

      {/* Shortcuts Cheat Sheet Overlay */}
      {!minimized && showShortcuts && (
        <ShortcutsOverlay
          seekSeconds={settings.seekSeconds}
          onClose={() => setShowShortcuts(false)}
        />
      )}
    </div>
  );
};
