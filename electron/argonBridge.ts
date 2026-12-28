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
  };
}

export const ARGON_PROTOCOL_VERSION = '1.0';
export const ARGON_APP_ID = 'ember-player';
export const ARGON_DISPLAY_NAME = 'Ember Player';
export const ARGON_DESCRIPTION =
  'Cinema-grade Windows anime and series media player with library management, live playback controls, scene bookmarks, automatic intro detection, and GPU-accelerated Cinema Clean watermark removal.';
export const ARGON_WINDOW_TITLE_HINT = 'Ember Player';

export const ARGON_COMMANDS: ArgonCommandDefinition[] = [
  {
    name: 'focus_window',
    description: 'Restore and bring the Ember Player main window to the foreground.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'get_status',
    description:
      'Get current Ember Player state including active view, now playing series/episode/playback timestamp, active background task progress, and library counts.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'cancel_task',
    description:
      'Immediately cancel any active background job (Cinema Clean watermark removal or Intro Scan) and safely clean up partial temp files without corrupting originals.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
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
    name: 'search_library',
    description:
      'Search Ember Player series, episodes, tags, and notes for a keyword query.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search text to match against series titles, episode titles, tags, or notes.',
        },
      },
      required: ['query'],
    },
  },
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
        seriesId: {
          type: 'string',
          description: 'Series ID to open in detail view (alternative to section).',
        },
        seriesTitle: {
          type: 'string',
          description: 'Series title (exact or partial match) to open in detail view.',
        },
      },
      required: [],
    },
  },
  {
    name: 'play_series',
    description:
      'Start or resume playing a series in Ember Player. Automatically picks the next unwatched or last-watched episode unless episodeNumber or episodeId is specified.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: {
          type: 'string',
          description: 'ID of the series to play.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series to play.',
        },
        episodeId: {
          type: 'string',
          description: 'Optional specific episode ID to play.',
        },
        episodeNumber: {
          type: 'number',
          description: 'Optional 1-based episode number to play.',
        },
        startAt: {
          type: 'number',
          description: 'Optional start timestamp in seconds.',
        },
      },
      required: [],
    },
  },
  {
    name: 'play_file',
    description: 'Quick-play a local video file directly in Ember Player standalone mode.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Absolute path to a local video file.',
        },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'playback_control',
    description:
      'Control active video playback live (play, pause, toggle, next/previous episode, seek, volume, mute, playback speed, fullscreen, skip intro).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'Playback control action to perform.',
          enum: [
            'play',
            'pause',
            'toggle',
            'next_episode',
            'prev_episode',
            'seek',
            'seek_relative',
            'set_volume',
            'mute',
            'unmute',
            'toggle_mute',
            'set_speed',
            'toggle_fullscreen',
            'skip_intro',
          ],
        },
        seconds: {
          type: 'number',
          description: 'Target timestamp in seconds (for seek) or signed delta seconds (for seek_relative).',
        },
        volume: {
          type: 'number',
          description: 'Volume level: 0..200 (percent) or 0..2 (gain multiplier) for set_volume.',
        },
        speed: {
          type: 'number',
          description: 'Playback speed multiplier between 0.25 and 4.0 for set_speed.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'add_bookmark',
    description:
      'Add a scene bookmark to the currently playing episode at the current timestamp (or a specified time).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Short label describing the bookmarked scene.',
        },
        time: {
          type: 'number',
          description: 'Optional timestamp in seconds; defaults to the current playback position.',
        },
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
        folderPath: {
          type: 'string',
          description: 'Absolute path to the folder containing video files.',
        },
        title: {
          type: 'string',
          description: 'Optional custom series title (auto-guessed from folder name if omitted).',
        },
        type: {
          type: 'string',
          description: 'Media category for the imported series.',
          enum: ['anime', 'series'],
        },
        seriesId: {
          type: 'string',
          description: 'Optional existing series ID to append discovered videos to instead of creating a new series.',
        },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'rescan_series_folder',
    description: 'Rescan a series root folder on disk to import any newly added video files.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: {
          type: 'string',
          description: 'ID of the series to rescan.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series to rescan.',
        },
      },
      required: [],
    },
  },
  {
    name: 'update_series',
    description:
      'Update metadata for a series in the library (title, type, favorite status, 1-5 rating, tags, or notes).',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: {
          type: 'string',
          description: 'ID of the series to update.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series to update.',
        },
        title: {
          type: 'string',
          description: 'New title for the series.',
        },
        type: {
          type: 'string',
          description: 'Media type.',
          enum: ['anime', 'series'],
        },
        favorite: {
          type: 'boolean',
          description: 'Mark or unmark the series as favorite.',
        },
        rating: {
          type: 'number',
          description: 'Rating from 1 to 5 (or 0 to clear).',
        },
        tags: {
          type: 'array',
          description: 'List of string tags to set on the series.',
          items: { type: 'string' },
        },
        notes: {
          type: 'string',
          description: 'Personal notes for the series.',
        },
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
        seriesId: {
          type: 'string',
          description: 'ID of the series.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series.',
        },
        episodeId: {
          type: 'string',
          description: 'Specific episode ID (omit to apply to the whole series or season).',
        },
        episodeNumber: {
          type: 'number',
          description: 'Specific 1-based episode number (omit to apply to the whole series or season).',
        },
        season: {
          type: 'string',
          description: 'Optional season name when marking multiple episodes.',
        },
        watched: {
          type: 'boolean',
          description: 'True to mark watched, false to mark unwatched.',
        },
      },
      required: ['watched'],
    },
  },
  {
    name: 'scan_series_intros',
    description:
      'Start background intro detection across episodes of a series. Runs asynchronously; monitor progress with get_status or stop with cancel_task.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        seriesId: {
          type: 'string',
          description: 'ID of the series to scan.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series to scan.',
        },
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
        seriesId: {
          type: 'string',
          description: 'ID of the series to clean.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series to clean.',
        },
        replaceOriginal: {
          type: 'boolean',
          description: 'Whether to replace original files in place (defaults to true).',
        },
        forceReclean: {
          type: 'boolean',
          description: 'If true, re-clean episodes already marked clean (defaults to false).',
        },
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
        seriesId: {
          type: 'string',
          description: 'ID of the series to remove.',
        },
        seriesTitle: {
          type: 'string',
          description: 'Title (exact or partial match) of the series to remove.',
        },
      },
      required: [],
    },
  },
  {
    name: 'update_settings',
    description:
      'Update Ember Player settings such as theme, intro/outro skip mode, auto-play next, ambilight, seek interval, or audio/video presets.',
    risk: 'safe',
    parameters: {
      type: 'object',
      properties: {
        theme: {
          type: 'string',
          description: 'UI accent theme preset.',
          enum: ['ember', 'gold', 'crimson', 'cyan', 'oled'],
        },
        introSkipMode: {
          type: 'string',
          description: 'How detected intros are handled.',
          enum: ['auto', 'button', 'off'],
        },
        outroSkipMode: {
          type: 'string',
          description: 'How detected outros are handled.',
          enum: ['auto', 'button', 'off'],
        },
        autoPlayNext: {
          type: 'boolean',
          description: 'Automatically play next episode when current finishes.',
        },
        ambilightEnabled: {
          type: 'boolean',
          description: 'Enable or disable Ambilight glow behind video.',
        },
        seekSeconds: {
          type: 'number',
          description: 'Default seek step in seconds (1..120).',
        },
        audioPreset: {
          type: 'string',
          description: 'Audio EQ preset.',
          enum: ['flat', 'cinema', 'vocal', 'bass', 'night'],
        },
        videoPreset: {
          type: 'string',
          description: 'Video picture preset.',
          enum: ['original', 'anime-vivid', 'cinema', 'oled', 'night', 'hdr'],
        },
      },
      required: [],
    },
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
