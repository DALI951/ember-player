import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { AddressInfo } from 'net';

export type ArgonRisk = 'safe' | 'confirm';

export interface ArgonParameterSchema {
  type: 'object';
  properties: Record<
    string,
    {
      type: string;
      description: string;
      enum?: string[];
      items?: { type: string };
    }
  >;
  required?: string[];
}

export interface ArgonCommandDefinition {
  name: string;
  description: string;
  risk: ArgonRisk;
  parameters: ArgonParameterSchema;
}

export interface ArgonExecuteResult {
  ok: boolean;
  message?: string;
  data?: Record<string, unknown>;
  error?: string;
  statusCode?: number;
}

export interface ArgonCliInvocation {
  command: string;
  args: Record<string, unknown>;
  focus: boolean;
}

export interface ArgonRendererState {
  view: {
    kind: string;
    section?: string;
    seriesId?: string;
    seriesTitle?: string;
    episodeId?: string;
    episodeNumber?: number;
    episodeTitle?: string;
    filePath?: string;
  };
  playback?: {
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
  };
}

export const ARGON_PROTOCOL_VERSION = '1.0';
export const ARGON_APP_ID = 'ember-player';
export const ARGON_DISPLAY_NAME = 'Ember Player';
export const ARGON_DESCRIPTION =
  'Cinema-grade Windows anime and series media player with library management, live playback controls, scene bookmarks, automatic intro detection, and GPU-accelerated Cinema Clean watermark removal.';
export const ARGON_WINDOW_TITLE_HINT = 'Ember Player';

export const ARGON_COMMANDS: ArgonCommandDefinition[] = [
  // ── Core Utilities & Window Controls ─────────────────────────────────────────
  {
    name: 'focus_window',
    description: 'Restore and bring the Ember Player main window to the foreground.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'window_control',
    description:
      'Control the Ember Player window and UI chrome: minimize, maximize, unmaximize, toggle_maximize, fullscreen, exit_fullscreen, toggle_fullscreen, set_always_on_top, toggle_always_on_top, toggle_sidebar, open_settings, close_settings, open_command_palette, close_command_palette, open_add_series_modal, open_series_settings, close_modals, go_back.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'Window or UI chrome action to perform.',
          enum: [
            'minimize',
            'maximize',
            'unmaximize',
            'toggle_maximize',
            'fullscreen',
            'exit_fullscreen',
            'toggle_fullscreen',
            'set_always_on_top',
            'toggle_always_on_top',
            'toggle_sidebar',
            'open_settings',
            'close_settings',
            'open_command_palette',
            'close_command_palette',
            'open_add_series_modal',
            'open_series_settings',
            'close_modals',
            'go_back',
          ],
        },
        alwaysOnTop: {
          type: 'boolean',
          description: 'Target pinned state when action is set_always_on_top.',
        },
        seriesId: {
          type: 'string',
          description: 'Series ID when action is open_series_settings.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Series title (exact or partial match) when action is open_series_settings.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'get_status',
    description:
      'Get current Ember Player state including active view, now playing series/episode/playback state, tracks, transforms, active background task progress, window state, GPU info, and library counts.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'cancel_task',
    description:
      'Immediately cancel any active background job (Cinema Clean watermark removal or Intro Scan) and safely clean up partial temp files without corrupting originals.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },

  // ── Library, Series, Cover Art & Files ───────────────────────────────────────
  {
    name: 'list_library',
    description:
      'List anime and series in the Ember Player library, optionally filtered by query, type, or favorites.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional substring filter matched against series title or tags.',
        },
        type: {
          type: 'string',
          description: 'Optional filter by media type.',
          enum: ['anime', 'series'],
        },
        favoritesOnly: {
          type: 'boolean',
          description: 'If true, return only favorited series.',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_series_details',
    description:
      'Get complete details for a series: all episodes (IDs, numbers, seasons, file paths, durations, watched status, resume positions, intros/outros, bookmarks, cleaned status), watermarks, covers, metadata, and missing file health.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
      },
      required: [],
    },
  },
  {
    name: 'search_library',
    description:
      'Search Ember Player series, episodes, tags, notes, and scene bookmarks for a keyword query.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search text to match against series titles, episode titles, tags, notes, or bookmarks.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'check_library_health',
    description:
      'Check file health (missing or moved video files on disk) across the entire library or a specific series.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'Optional series ID to check.' },
        seriesTitle: { type: 'string', description: 'Optional series title to check.' },
      },
      required: [],
    },
  },
  {
    name: 'import_folder',
    description:
      'Scan a local folder for video files and create a new series in the Ember Player library (or add new episodes to an existing series).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        folderPath: { type: 'string', description: 'Absolute path to the folder containing video files.' },
        title: { type: 'string', description: 'Optional custom series title (auto-guessed from folder name if omitted).' },
        type: { type: 'string', description: 'Media category for the imported series.', enum: ['anime', 'series'] },
        seriesId: { type: 'string', description: 'Optional existing series ID to append discovered videos to.' },
        autoScanIntros: { type: 'boolean', description: 'If true and >=2 episodes, start intro scan after importing.' },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'import_files',
    description:
      'Create a new series from specific local video file paths, or append those video files to an existing series.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        filePaths: {
          type: 'array',
          description: 'Array of absolute paths to local video files.',
          items: { type: 'string' },
        },
        title: { type: 'string', description: 'Optional title when creating a new series.' },
        type: { type: 'string', description: 'Media type when creating a new series.', enum: ['anime', 'series'] },
        seriesId: { type: 'string', description: 'Optional existing series ID to append files to.' },
        seriesTitle: { type: 'string', description: 'Optional existing series title to append files to.' },
      },
      required: ['filePaths'],
    },
  },
  {
    name: 'rescan_series_folder',
    description: 'Rescan a series root folder on disk to import any newly added video files.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to rescan.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to rescan.' },
      },
      required: [],
    },
  },
  {
    name: 'relocate_series',
    description:
      'Relocate a series whose files moved to a new folder on disk, matching existing episodes and optionally importing any new files found there.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to relocate.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to relocate.' },
        folderPath: { type: 'string', description: 'Absolute path to the new folder containing the video files.' },
        includeNewFiles: { type: 'boolean', description: 'Whether to also add unmatched new videos in the folder (default true).' },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'update_series',
    description:
      'Update metadata for a series in the library (title, type, favorite status, 1-5 rating, tags, notes, or customCoverPath).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to update.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to update.' },
        title: { type: 'string', description: 'New title for the series.' },
        type: { type: 'string', description: 'Media type.', enum: ['anime', 'series'] },
        favorite: { type: 'boolean', description: 'Mark or unmark the series as favorite.' },
        rating: { type: 'number', description: 'Rating from 1 to 5 (or 0 to clear).' },
        tags: { type: 'array', description: 'List of string tags to set on the series.', items: { type: 'string' } },
        notes: { type: 'string', description: 'Personal notes for the series.' },
        customCoverPath: {
          type: 'string',
          description: 'Absolute path to a local image file to set as custom cover, or empty string to reset to default.',
        },
      },
      required: [],
    },
  },
  {
    name: 'set_series_cover',
    description:
      'Change or reset the cover photo for a series. Supports setting a local image file (imagePath), capturing the currently playing video frame (useCurrentFrame: true), or resetting to the default thumbnail (reset: true).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series (optional when useCurrentFrame is true).' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        imagePath: { type: 'string', description: 'Absolute path to a local image file (.png, .jpg, .jpeg, .webp).' },
        useCurrentFrame: { type: 'boolean', description: 'If true, capture the current playing video frame as the series cover photo.' },
        reset: { type: 'boolean', description: 'If true, remove custom cover art and restore the default cover.' },
      },
      required: [],
    },
  },
  {
    name: 'set_episode_watched',
    description:
      'Mark a specific episode (or all episodes of a series/season) as watched or unwatched.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Specific episode ID (omit to apply to whole series/season).' },
        episodeNumber: { type: 'number', description: 'Specific 1-based episode number.' },
        season: { type: 'string', description: 'Optional season name when marking multiple episodes.' },
        watched: { type: 'boolean', description: 'True to mark watched, false to mark unwatched.' },
      },
      required: ['watched'],
    },
  },
  {
    name: 'update_episode_progress',
    description: 'Set the saved playback resume position (in seconds) for a specific episode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Specific episode ID.' },
        episodeNumber: { type: 'number', description: 'Specific 1-based episode number.' },
        position: { type: 'number', description: 'Resume position in seconds.' },
      },
      required: ['position'],
    },
  },
  {
    name: 'remove_episode',
    description:
      'Remove a specific episode (or all missing episodes when removeMissing is true) from a series in the library without deleting files on disk.',
    risk: 'confirm',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Specific episode ID to remove.' },
        episodeNumber: { type: 'number', description: 'Specific 1-based episode number to remove.' },
        removeMissing: { type: 'boolean', description: 'If true, remove all episodes whose files are missing on disk.' },
      },
      required: [],
    },
  },
  {
    name: 'delete_series',
    description:
      'Remove a series entry from the Ember Player library (does not delete video files from disk).',
    risk: 'confirm',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to remove.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to remove.' },
      },
      required: [],
    },
  },
  {
    name: 'reveal_in_explorer',
    description:
      'Open a series folder, a specific episode file, or any local path in Windows File Explorer.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Direct file or folder path to reveal.' },
        seriesId: { type: 'string', description: 'Series ID whose folder or episode file should be revealed.' },
        seriesTitle: { type: 'string', description: 'Series title whose folder or episode file should be revealed.' },
        episodeNumber: { type: 'number', description: 'Optional episode number to highlight in Explorer.' },
      },
      required: [],
    },
  },

  // ── Bookmarks & Watch Stats ──────────────────────────────────────────────────
  {
    name: 'list_bookmarks',
    description: 'List saved scene bookmarks across the entire library or filtered to a specific series.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'Optional series ID filter.' },
        seriesTitle: { type: 'string', description: 'Optional series title filter.' },
      },
      required: [],
    },
  },
  {
    name: 'add_bookmark',
    description:
      'Add a scene bookmark to the currently playing episode (at current or specified time) or to any specified series and episode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Short label describing the bookmarked scene.' },
        time: { type: 'number', description: 'Timestamp in seconds (defaults to current playback position when playing).' },
        seriesId: { type: 'string', description: 'Optional series ID if bookmarking outside the active player.' },
        seriesTitle: { type: 'string', description: 'Optional series title if bookmarking outside the active player.' },
        episodeId: { type: 'string', description: 'Optional episode ID.' },
        episodeNumber: { type: 'number', description: 'Optional 1-based episode number.' },
      },
      required: [],
    },
  },
  {
    name: 'remove_bookmark',
    description: 'Remove a saved scene bookmark from an episode.',
    risk: 'confirm',
    parameters: {
      type: 'object',
      properties: {
        bookmarkId: { type: 'string', description: 'ID of the bookmark to remove.' },
        seriesId: { type: 'string', description: 'Optional series ID (auto-located if omitted).' },
        episodeId: { type: 'string', description: 'Optional episode ID (auto-located if omitted).' },
      },
      required: ['bookmarkId'],
    },
  },
  {
    name: 'get_watch_stats',
    description:
      'Get watch statistics: total watch hours, completed episodes, daily watch history, current streak, and most-watched series.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },

  // ── Navigation & Full Live Playback Controls ─────────────────────────────────
  {
    name: 'navigate',
    description:
      'Navigate the Ember Player UI to a top-level section (home, library, favorites, bookmarks, stats) or open a specific series detail page.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description: 'Sidebar section to open.',
          enum: ['home', 'library', 'favorites', 'bookmarks', 'stats'],
        },
        seriesId: { type: 'string', description: 'Series ID to open in detail view.' },
        seriesTitle: { type: 'string', description: 'Series title (exact or partial match) to open in detail view.' },
      },
      required: [],
    },
  },
  {
    name: 'play_series',
    description:
      'Start or resume playing a series in Ember Player. Automatically picks the next unwatched or last-watched episode unless episodeNumber, episodeId, or season is specified.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to play.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to play.' },
        episodeId: { type: 'string', description: 'Optional specific episode ID to play.' },
        episodeNumber: { type: 'number', description: 'Optional 1-based episode number to play.' },
        season: { type: 'string', description: 'Optional season filter when picking episodeNumber.' },
        startAt: { type: 'number', description: 'Optional start timestamp in seconds.' },
      },
      required: [],
    },
  },
  {
    name: 'play_file',
    description: 'Quick-play any local video file directly in Ember Player standalone mode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to a local video file.' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'playback_control',
    description:
      'Control EVERY live video player feature: transport (play, pause, toggle, next_episode, prev_episode, seek, seek_relative, frame_forward, frame_backward, skip_intro, skip_outro), audio (set_volume, mute, unmute, toggle_mute, set_audio_track, set_audio_preset, set_audio_eq), speed (set_speed), subtitles (set_subtitle_track, load_external_subtitle, set_subtitle_delay), picture & transform (set_video_preset, set_video_filters, set_aspect_mode, set_zoom, toggle_flip, rotate, reset_picture), and tools (take_screenshot, set_frame_as_cover, toggle_pip, toggle_fullscreen, toggle_stats_hud, toggle_shortcuts, set_ab_loop, set_sleep_timer, open_panel).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'Player action to perform.',
          enum: [
            'play',
            'pause',
            'toggle',
            'next_episode',
            'prev_episode',
            'seek',
            'seek_relative',
            'frame_forward',
            'frame_backward',
            'skip_intro',
            'skip_outro',
            'set_volume',
            'mute',
            'unmute',
            'toggle_mute',
            'set_audio_track',
            'set_audio_preset',
            'set_audio_eq',
            'set_speed',
            'set_subtitle_track',
            'load_external_subtitle',
            'set_subtitle_delay',
            'set_video_preset',
            'set_video_filters',
            'set_aspect_mode',
            'set_zoom',
            'toggle_flip',
            'rotate',
            'reset_picture',
            'take_screenshot',
            'set_frame_as_cover',
            'toggle_pip',
            'toggle_fullscreen',
            'toggle_stats_hud',
            'toggle_shortcuts',
            'set_ab_loop',
            'set_sleep_timer',
            'open_panel',
          ],
        },
        seconds: { type: 'number', description: 'Timestamp (seek) or delta seconds (seek_relative).' },
        volume: { type: 'number', description: 'Volume 0..200 (%) or 0..2 (gain) for set_volume.' },
        speed: { type: 'number', description: 'Playback speed 0.25..4.0 for set_speed.' },
        trackIndex: { type: 'number', description: 'Audio or subtitle track index (-1 disables subtitles).' },
        filePath: { type: 'string', description: 'External subtitle file path (.srt/.ass/.ssa/.vtt) for load_external_subtitle.' },
        delayMs: { type: 'number', description: 'Subtitle delay offset in milliseconds for set_subtitle_delay.' },
        preset: { type: 'string', description: 'Audio preset (flat/cinema/vocal/bass/night) or video preset (original/anime-vivid/cinema/oled/night/hdr).' },
        eq: { type: 'array', description: '6-band audio EQ gains in dB (-12..12) for set_audio_eq.', items: { type: 'number' } },
        filters: { type: 'object', description: 'Video filter overrides { brightness, contrast, saturate, hue, warmth, sharpen }.' },
        aspectMode: { type: 'string', description: 'Aspect ratio mode.', enum: ['fit', 'fill', 'stretch', '16:9', '21:9'] },
        zoom: { type: 'number', description: 'Video zoom level (0.5..3.0) for set_zoom.' },
        degrees: { type: 'number', description: 'Rotation degrees (0, 90, 180, 270) for rotate; omit to rotate +90.' },
        loopA: { type: 'number', description: 'A-B loop start timestamp in seconds.' },
        loopB: { type: 'number', description: 'A-B loop end timestamp in seconds.' },
        clear: { type: 'boolean', description: 'Clear A-B loop or sleep timer.' },
        minutes: { type: 'number', description: 'Sleep timer duration in minutes for set_sleep_timer.' },
        onEpisodeEnd: { type: 'boolean', description: 'Pause when current episode ends for set_sleep_timer.' },
        panel: {
          type: 'string',
          description: 'Floating player panel to open or close.',
          enum: ['none', 'watermark', 'intro', 'episodes', 'audio', 'subtitles', 'picture', 'bookmarks', 'tools', 'speed'],
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'get_player_tracks',
    description:
      'Get the currently playing video technical info (codec, resolution, fps, bitrate), available audio tracks, embedded subtitle tracks, and discovered sidecar subtitles.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'probe_media',
    description:
      'Probe any local video file on disk to inspect its duration, resolution, codec, audio tracks, subtitle tracks, and matching sidecar subtitle files.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to the video file.' },
      },
      required: ['filePath'],
    },
  },

  // ── Intro / Outro & Watermark Studio ─────────────────────────────────────────
  {
    name: 'scan_series_intros',
    description:
      'Start smart background intro detection for a series (scans each season independently and automatically detects mid-season OP changes between episodes). Optionally pass "season" to scan only one season. Monitor progress with get_status or stop with cancel_task.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to scan.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to scan.' },
        season: {
          type: 'string',
          description: 'Optional season name to scan only that specific season (omit to scan every season independently).',
        },
      },
      required: [],
    },
  },
  {
    name: 'set_episode_intro',
    description: 'Manually set or clear the intro skip segment (start and end seconds) for an episode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Specific episode ID.' },
        episodeNumber: { type: 'number', description: 'Specific 1-based episode number.' },
        start: { type: 'number', description: 'Intro start timestamp in seconds.' },
        end: { type: 'number', description: 'Intro end timestamp in seconds.' },
        clear: { type: 'boolean', description: 'If true, clear the intro segment for this episode.' },
      },
      required: [],
    },
  },
  {
    name: 'set_episode_outro',
    description: 'Manually set or clear the outro skip segment (start and end seconds) for an episode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Specific episode ID.' },
        episodeNumber: { type: 'number', description: 'Specific 1-based episode number.' },
        start: { type: 'number', description: 'Outro start timestamp in seconds.' },
        end: { type: 'number', description: 'Outro end timestamp in seconds.' },
        clear: { type: 'boolean', description: 'If true, clear the outro segment for this episode.' },
      },
      required: [],
    },
  },
  {
    name: 'update_watermarks',
    description:
      'Configure live watermark removal settings and regions (normalized 0..1 boxes) for a series or a specific episode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Optional episode ID to set per-episode override.' },
        episodeNumber: { type: 'number', description: 'Optional episode number to set per-episode override.' },
        enabled: { type: 'boolean', description: 'Enable or disable live watermark removal for the series.' },
        mode: { type: 'string', description: 'Live watermark removal mode.', enum: ['inpaint', 'blur', 'patch'] },
        regions: {
          type: 'array',
          description: 'Array of normalized watermark region objects { x, y, width, height, enabled?, startTime?, endTime? }.',
          items: { type: 'object' },
        },
        clearOverride: { type: 'boolean', description: 'If true with episodeId/episodeNumber, clear episode override back to series default.' },
      },
      required: [],
    },
  },
  {
    name: 'cinema_clean_episode',
    description:
      'Start GPU-accelerated Cinema Clean watermark removal on a single episode. Modifies/replaces the video file when replaceOriginal is true; runs asynchronously and can be cancelled with cancel_task.',
    risk: 'confirm',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series.' },
        episodeId: { type: 'string', description: 'Specific episode ID.' },
        episodeNumber: { type: 'number', description: 'Specific 1-based episode number.' },
        replaceOriginal: { type: 'boolean', description: 'Replace original file in place (default true).' },
      },
      required: [],
    },
  },
  {
    name: 'cinema_clean_series',
    description:
      'Start GPU-accelerated Cinema Clean watermark removal across episodes of a series. Modifies/replaces video files when replaceOriginal is true; runs asynchronously and can be cancelled with cancel_task.',
    risk: 'confirm',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'ID of the series to clean.' },
        seriesTitle: { type: 'string', description: 'Title (exact or partial match) of the series to clean.' },
        replaceOriginal: { type: 'boolean', description: 'Whether to replace original files in place (defaults to true).' },
        forceReclean: { type: 'boolean', description: 'If true, re-clean episodes already marked clean (defaults to false).' },
      },
      required: [],
    },
  },
  {
    name: 'export_clean_video',
    description:
      'Export a watermark-free copy of an episode or video file to a new outputPath without modifying the original file.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: { type: 'string', description: 'Series ID (optional if filePath is provided).' },
        seriesTitle: { type: 'string', description: 'Series title (optional if filePath is provided).' },
        episodeId: { type: 'string', description: 'Episode ID.' },
        episodeNumber: { type: 'number', description: '1-based episode number.' },
        filePath: { type: 'string', description: 'Direct input video path (alternative to series/episode).' },
        outputPath: { type: 'string', description: 'Absolute destination path for the exported clean video (.mp4 or .mkv).' },
        regions: {
          type: 'array',
          description: 'Optional watermark region objects (defaults to the episode/series saved regions).',
          items: { type: 'object' },
        },
      },
      required: ['outputPath'],
    },
  },

  // ── Settings, Backups & App Updates ──────────────────────────────────────────
  {
    name: 'get_settings',
    description: 'Get all current Ember Player settings, backup file paths, and detected GPU hardware encoder info.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'update_settings',
    description:
      'Update any Ember Player setting: theme, seekSeconds, introSkipMode, outroSkipMode, autoPlayNext, upNextCountdownSeconds, defaultVolume, watermarkDefaultMode, introScanMaxMinutes, ambilightEnabled, showHoverThumbnails, subtitleStyle, audioPreset, audioEq, videoPreset, videoFilters.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        theme: { type: 'string', description: 'UI accent theme preset.', enum: ['ember', 'gold', 'crimson', 'cyan', 'oled'] },
        seekSeconds: { type: 'number', description: 'Default seek step in seconds (1..120).' },
        introSkipMode: { type: 'string', description: 'How detected intros are handled.', enum: ['auto', 'button', 'off'] },
        outroSkipMode: { type: 'string', description: 'How detected outros are handled.', enum: ['auto', 'button', 'off'] },
        autoPlayNext: { type: 'boolean', description: 'Automatically play next episode when current finishes.' },
        upNextCountdownSeconds: { type: 'number', description: 'Up Next overlay countdown in seconds (3..30).' },
        defaultVolume: { type: 'number', description: 'Default player volume (0..2.0 or 0..200%).' },
        watermarkDefaultMode: { type: 'string', description: 'Default live watermark mode.', enum: ['inpaint', 'blur', 'patch'] },
        introScanMaxMinutes: { type: 'number', description: 'Max minutes from episode start to scan for intros (2..15).' },
        ambilightEnabled: { type: 'boolean', description: 'Enable or disable Ambilight glow behind video.' },
        showHoverThumbnails: { type: 'boolean', description: 'Show timeline hover preview thumbnails.' },
        subtitleStyle: { type: 'object', description: 'Partial subtitle style { fontSize, color, bgOpacity, fontFamily, bottomOffset }.' },
        audioPreset: { type: 'string', description: 'Audio EQ preset.', enum: ['flat', 'cinema', 'vocal', 'bass', 'night'] },
        audioEq: { type: 'array', description: '6-band audio EQ gains (-12..12 dB).', items: { type: 'number' } },
        videoPreset: { type: 'string', description: 'Video picture preset.', enum: ['original', 'anime-vivid', 'cinema', 'oled', 'night', 'hdr'] },
        videoFilters: { type: 'object', description: 'Partial video filters { brightness, contrast, saturate, hue, warmth, sharpen }.' },
      },
      required: [],
    },
  },
  {
    name: 'export_library_backup',
    description: 'Export a complete JSON backup of the Ember Player library, watch history, and settings to a file.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        destPath: { type: 'string', description: 'Optional destination JSON file path (defaults to Documents/ember-player-library-backup-YYYY-MM-DD.json).' },
      },
      required: [],
    },
  },
  {
    name: 'import_library_backup',
    description: 'Restore and merge a previously exported Ember Player library backup JSON file.',
    risk: 'confirm',
    parameters: {
      type: 'object',
      properties: {
        srcPath: { type: 'string', description: 'Absolute path to the backup JSON file to import.' },
      },
      required: ['srcPath'],
    },
  },
  {
    name: 'check_for_updates',
    description: 'Check GitHub Releases for a newer version of Ember Player.',
    risk: 'safe',
    parameters: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'install_update',
    description: 'Download and launch the latest Ember Player installer from GitHub Releases if an update is available.',
    risk: 'confirm',
    parameters: { type: 'object', properties: {}, required: [] },
  },
];

export function parseArgonCliArgs(argv: string[]): ArgonCliInvocation | null {
  let command: string | null = null;
  let argsRaw: string | null = null;
  let focus = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--argon-cmd' && i + 1 < argv.length) {
      command = argv[++i];
    } else if (token.startsWith('--argon-cmd=')) {
      command = token.slice('--argon-cmd='.length);
    } else if (token === '--argon-args' && i + 1 < argv.length) {
      argsRaw = argv[++i];
    } else if (token.startsWith('--argon-args=')) {
      argsRaw = token.slice('--argon-args='.length);
    } else if (token === '--argon-focus') {
      focus = true;
    }
  }

  if (!command || !command.trim()) {
    return null;
  }

  let args: Record<string, unknown> = {};
  if (argsRaw && argsRaw.trim()) {
    try {
      const parsed = JSON.parse(argsRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      // ignore malformed CLI args JSON; executor will validate required params
    }
  }

  return {
    command: command.trim(),
    args,
    focus,
  };
}

export interface ArgonBridgeOptions {
  userDataDir: string;
  appVersion: string;
  executablePath: string;
  focusWindow: () => void;
  executeCommand: (
    command: string,
    args: Record<string, unknown>,
    focus: boolean
  ) => Promise<ArgonExecuteResult>;
}

export class ArgonBridge {
  private server: http.Server | null = null;
  private port = 0;
  private token: string;
  private manifestPath: string;
  private options: ArgonBridgeOptions;
  private stopped = false;

  constructor(options: ArgonBridgeOptions) {
    this.options = options;
    this.token = this.loadOrCreateToken(options.userDataDir);
    const appDataDir =
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    this.manifestPath = path.join(appDataDir, 'Argon', 'apps', `${ARGON_APP_ID}.json`);
  }

  private loadOrCreateToken(userDataDir: string): string {
    try {
      if (!fs.existsSync(userDataDir)) {
        fs.mkdirSync(userDataDir, { recursive: true });
      }
      const tokenPath = path.join(userDataDir, 'argon-token');
      if (fs.existsSync(tokenPath)) {
        const existing = fs.readFileSync(tokenPath, 'utf-8').trim();
        if (/^[0-9a-f]{64}$/i.test(existing)) {
          return existing;
        }
      }
      const generated = crypto.randomBytes(32).toString('hex');
      const tmp = `${tokenPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, generated, { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, tokenPath);
      return generated;
    } catch (err) {
      console.warn('[ArgonBridge] Failed to persist token, using ephemeral token:', err);
      return crypto.randomBytes(32).toString('hex');
    }
  }

  private isAuthorized(req: http.IncomingMessage): boolean {
    const header = req.headers.authorization;
    if (!header || typeof header !== 'string') return false;
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return false;
    const provided = Buffer.from(match[1].trim(), 'utf-8');
    const expected = Buffer.from(this.token, 'utf-8');
    if (provided.length !== expected.length) return false;
    return crypto.timingSafeEqual(provided, expected);
  }

  private sendJson(
    res: http.ServerResponse,
    statusCode: number,
    payload: Record<string, unknown>
  ): void {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  private readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const MAX_BYTES = 1024 * 1024; // 1 MB safety limit

      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_BYTES) {
          reject(new Error('Request body too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf-8').trim();
        if (!raw) {
          resolve({});
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            reject(new Error('Request body must be a JSON object'));
            return;
          }
          resolve(parsed as Record<string, unknown>);
        } catch {
          reject(new Error('Invalid JSON request body'));
        }
      });

      req.on('error', (err) => reject(err));
    });
  }

  private validateCommandAndArgs(
    command: unknown,
    args: unknown
  ): { ok: true; command: string; args: Record<string, unknown> } | { ok: false; statusCode: number; error: string } {
    if (typeof command !== 'string' || !command.trim()) {
      return { ok: false, statusCode: 400, error: 'Missing or invalid "command" string.' };
    }
    const cmdName = command.trim();
    const def = ARGON_COMMANDS.find((c) => c.name === cmdName);
    if (!def) {
      return {
        ok: false,
        statusCode: 404,
        error: `Unknown command "${cmdName}". Call GET /argon/commands to list supported commands.`,
      };
    }

    if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
      return { ok: false, statusCode: 400, error: '"args" must be a JSON object.' };
    }

    const safeArgs = (args as Record<string, unknown>) || {};
    const required = def.parameters.required || [];
    for (const key of required) {
      const val = safeArgs[key];
      if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
        return {
          ok: false,
          statusCode: 400,
          error: `Missing required argument "${key}" for command "${cmdName}".`,
        };
      }
    }

    return { ok: true, command: cmdName, args: safeArgs };
  }

  public async execute(
    command: unknown,
    args: unknown = {},
    focus = false
  ): Promise<ArgonExecuteResult> {
    const validated = this.validateCommandAndArgs(command, args);
    if (!validated.ok) {
      return {
        ok: false,
        error: validated.error,
        statusCode: validated.statusCode,
      };
    }

    if (focus) {
      try {
        this.options.focusWindow();
      } catch {
        // ignore focus error
      }
    }

    try {
      return await this.options.executeCommand(
        validated.command,
        validated.args,
        Boolean(focus)
      );
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'Internal command execution error',
        statusCode: 500,
      };
    }
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET' && pathname === '/argon/health') {
      this.sendJson(res, 200, {
        ok: true,
        protocolVersion: ARGON_PROTOCOL_VERSION,
        appId: ARGON_APP_ID,
        displayName: ARGON_DISPLAY_NAME,
        version: this.options.appVersion,
        pid: process.pid,
      });
      return;
    }

    if (method === 'GET' && pathname === '/argon/commands') {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing bearer token.' });
        return;
      }
      this.sendJson(res, 200, {
        ok: true,
        commands: ARGON_COMMANDS,
      });
      return;
    }

    if (method === 'POST' && pathname === '/argon/execute') {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing bearer token.' });
        return;
      }

      let body: Record<string, unknown>;
      try {
        body = await this.readJsonBody(req);
      } catch (err: any) {
        this.sendJson(res, 400, { ok: false, error: err?.message || 'Invalid JSON body.' });
        return;
      }

      const result = await this.execute(body.command, body.args, Boolean(body.focus));
      if (result.ok) {
        this.sendJson(res, 200, {
          ok: true,
          message: result.message || 'Done.',
          data: result.data || {},
        });
      } else {
        this.sendJson(res, result.statusCode || 400, {
          ok: false,
          error: result.error || 'Command failed.',
        });
      }
      return;
    }

    this.sendJson(res, 404, { ok: false, error: 'Not found.' });
  }

  public start(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res).catch((err) => {
          console.error('[ArgonBridge] Unhandled request error:', err);
          if (!res.headersSent) {
            this.sendJson(res, 500, { ok: false, error: 'Internal server error.' });
          }
        });
      });

      this.server.on('error', (err) => reject(err));

      // CRITICAL: Bind strictly to 127.0.0.1 on port 0 for collision-free OS-assigned port
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server?.address() as AddressInfo | null;
        this.port = addr?.port || 0;
        this.stopped = false;
        this.writeManifest(true);
        resolve(this.port);
      });
    });
  }

  public getPort(): number {
    return this.port;
  }

  public getManifestPath(): string {
    return this.manifestPath;
  }

  private writeManifest(running: boolean): void {
    try {
      const dir = path.dirname(this.manifestPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const manifest = {
        protocolVersion: ARGON_PROTOCOL_VERSION,
        appId: ARGON_APP_ID,
        displayName: ARGON_DISPLAY_NAME,
        description: ARGON_DESCRIPTION,
        executablePath: this.options.executablePath,
        windowTitleHint: ARGON_WINDOW_TITLE_HINT,
        pid: process.pid,
        running,
        transport: {
          type: 'http',
          baseUrl: `http://127.0.0.1:${this.port}`,
          token: this.token,
          cliArgs: [
            '--argon-cmd',
            '{command}',
            '--argon-args',
            '{args_json}',
            '--argon-focus',
          ],
        },
        commands: ARGON_COMMANDS,
        updatedAt: new Date().toISOString(),
      };

      const serialized = JSON.stringify(manifest, null, 2);
      const tmpPath = `${this.manifestPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      try {
        fs.renameSync(tmpPath, this.manifestPath);
      } catch {
        fs.writeFileSync(this.manifestPath, serialized, 'utf-8');
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    } catch (err) {
      console.error('[ArgonBridge] Failed to write manifest:', err);
    }
  }

  public stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.writeManifest(false);
    try {
      this.server?.close();
    } catch {
      // ignore
    }
    this.server = null;
  }
}
