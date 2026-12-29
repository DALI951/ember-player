import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn, ChildProcess } from 'child_process';
import { getFfmpegPath } from './binaries';

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const MAX_FRAME_CACHE = 160;

export class MediaServer {
  private server: http.Server;
  private port = 0;
  private activeStreams = new Set<ChildProcess>();
  private frameCache = new Map<string, Buffer>();
  private activeFrameProcs = new Set<ChildProcess>();

  constructor() {
    this.server = http.createServer((req, res) => this.handleRequest(req, res));
  }

  public start(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
          resolve(this.port);
        } else {
          reject(new Error('Failed to bind local media server'));
        }
      });
    });
  }

  public getPort(): number {
    return this.port;
  }

  public stop(): void {
    for (const proc of this.activeStreams) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.activeStreams.clear();
    for (const proc of this.activeFrameProcs) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.activeFrameProcs.clear();
    this.frameCache.clear();
    this.server.close();
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    const pathname = urlObj.pathname;

    if (pathname === '/video') {
      this.serveDirectFile(req, res, urlObj);
      return;
    }

    if (pathname === '/stream') {
      this.serveFfmpegStream(req, res, urlObj);
      return;
    }

    if (pathname === '/subtitles') {
      this.serveSubtitleTrack(req, res, urlObj);
      return;
    }

    if (pathname === '/external-sub') {
      this.serveExternalSubtitle(req, res, urlObj);
      return;
    }

    if (pathname === '/ass-sub') {
      this.serveRawAssSubtitle(res, urlObj);
      return;
    }

    if (pathname === '/mkv-fonts') {
      this.serveMkvFontList(res, urlObj);
      return;
    }

    if (pathname === '/mkv-font') {
      this.serveMkvFontFile(res, urlObj);
      return;
    }

    if (pathname === '/jassub-assets') {
      this.serveJassubAssetManifest(res);
      return;
    }

    if (pathname.startsWith('/app-assets/')) {
      this.serveDistAsset(res, pathname.slice('/app-assets/'.length));
      return;
    }

    if (pathname === '/matte') {
      this.serveMattePng(res, urlObj);
      return;
    }

    if (pathname === '/thumb') {
      this.serveThumb(res, urlObj);
      return;
    }

    if (pathname === '/frame') {
      this.serveScrubFrame(req, res, urlObj);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  }

  private serveScrubFrame(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    urlObj: URL
  ): void {
    const filePath = urlObj.searchParams.get('path');
    const rawT = parseFloat(urlObj.searchParams.get('t') || '0') || 0;
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end();
      return;
    }

    // Snap to 2-second buckets for instant LRU cache hits during smooth hover scrubbing
    const bucket = Math.max(0, Math.round(rawT / 2) * 2);
    const cacheKey = `${filePath}@${bucket}`;
    const cached = this.frameCache.get(cacheKey);
    if (cached) {
      // Refresh LRU order
      this.frameCache.delete(cacheKey);
      this.frameCache.set(cacheKey, cached);
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=3600',
        'Content-Length': cached.length,
      });
      res.end(cached);
      return;
    }

    // Cap concurrent scrubbers to keep CPU/disk snappy
    if (this.activeFrameProcs.size >= 3) {
      const oldest = this.activeFrameProcs.values().next().value;
      if (oldest) {
        try {
          oldest.kill('SIGKILL');
        } catch {
          // ignore
        }
        this.activeFrameProcs.delete(oldest);
      }
    }

    const ffmpeg = getFfmpegPath();
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      bucket.toFixed(1),
      '-i',
      filePath,
      '-vframes',
      '1',
      '-vf',
      'scale=240:-2',
      '-q:v',
      '6',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1',
    ];

    const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    this.activeFrameProcs.add(proc);
    const chunks: Buffer[] = [];

    proc.stdout.on('data', (c: Buffer) => chunks.push(c));

    const cleanup = () => {
      this.activeFrameProcs.delete(proc);
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    };

    req.on('close', cleanup);

    proc.on('close', (code) => {
      this.activeFrameProcs.delete(proc);
      if (res.writableEnded) return;
      const buf = Buffer.concat(chunks);
      if (code === 0 && buf.length > 0) {
        if (this.frameCache.size >= MAX_FRAME_CACHE) {
          const firstKey = this.frameCache.keys().next().value;
          if (firstKey) this.frameCache.delete(firstKey);
        }
        this.frameCache.set(cacheKey, buf);
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=3600',
          'Content-Length': buf.length,
        });
        res.end(buf);
      } else {
        res.writeHead(204);
        res.end();
      }
    });

    proc.on('error', () => {
      cleanup();
      if (!res.writableEnded) {
        res.writeHead(204);
        res.end();
      }
    });
  }

  private serveDirectFile(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    urlObj: URL
  ): void {
    const filePath = urlObj.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1]
        ? parseInt(parts[1], 10)
        : Math.min(start + 4 * 1024 * 1024, totalSize - 1);
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });

      const stream = fs.createReadStream(filePath, { start, end });
      stream.pipe(res);
      stream.on('error', () => res.end());
    } else {
      res.writeHead(200, {
        'Content-Length': totalSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
      });
      const stream = fs.createReadStream(filePath);
      stream.pipe(res);
      stream.on('error', () => res.end());
    }
  }

  private serveFfmpegStream(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    urlObj: URL
  ): void {
    const filePath = urlObj.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    const start = parseFloat(urlObj.searchParams.get('start') || '0') || 0;
    const audioTrack = parseInt(urlObj.searchParams.get('audioTrack') || '0', 10) || 0;
    const transcodeVideo = urlObj.searchParams.get('transcode') === '1';

    const ffmpeg = getFfmpegPath();
    const args: string[] = ['-hide_banner', '-loglevel', 'error'];

    if (start > 0.1) {
      args.push('-ss', start.toFixed(3));
    }

    args.push('-i', filePath);
    args.push('-map', '0:v:0');
    args.push('-map', `0:a:${audioTrack}?`);

    if (transcodeVideo) {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '48'
      );
    } else {
      args.push('-c:v', 'copy');
    }

    args.push(
      '-c:a',
      'aac',
      '-ac',
      '2',
      '-b:a',
      '192k',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof+faststart',
      '-f',
      'mp4',
      'pipe:1'
    );

    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-cache',
    });

    const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    this.activeStreams.add(proc);

    proc.stdout.pipe(res);

    const cleanup = () => {
      this.activeStreams.delete(proc);
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    };

    req.on('close', cleanup);
    proc.on('close', () => {
      this.activeStreams.delete(proc);
      if (!res.writableEnded) res.end();
    });
    proc.on('error', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });
  }

  private serveSubtitleTrack(
    _req: http.IncomingMessage,
    res: http.ServerResponse,
    urlObj: URL
  ): void {
    const filePath = urlObj.searchParams.get('path');
    const track = parseInt(urlObj.searchParams.get('track') || '0', 10) || 0;
    const offset = parseFloat(urlObj.searchParams.get('offset') || '0') || 0;

    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    const ffmpeg = getFfmpegPath();
    const args: string[] = ['-hide_banner', '-loglevel', 'error'];
    if (offset > 0.1) {
      args.push('-ss', offset.toFixed(3));
    }
    args.push('-i', filePath, '-map', `0:s:${track}`, '-f', 'webvtt', 'pipe:1');

    const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let vtt = '';
    proc.stdout.on('data', (chunk) => {
      vtt += chunk.toString('utf-8');
    });
    proc.on('close', (code) => {
      if (code === 0 && vtt.trim()) {
        res.writeHead(200, {
          'Content-Type': 'text/vtt; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(vtt);
      } else {
        res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
        res.end('WEBVTT\n\n');
      }
    });
    proc.on('error', () => {
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
      res.end('WEBVTT\n\n');
    });
  }

  private serveExternalSubtitle(
    _req: http.IncomingMessage,
    res: http.ServerResponse,
    urlObj: URL
  ): void {
    const filePath = urlObj.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.vtt') {
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const ffmpeg = getFfmpegPath();
    const proc = spawn(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-f', 'webvtt', 'pipe:1'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let vtt = '';
    proc.stdout.on('data', (c) => (vtt += c.toString('utf-8')));
    proc.on('close', () => {
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8' });
      res.end(vtt || 'WEBVTT\n\n');
    });
  }

  private serveThumb(res: http.ServerResponse, urlObj: URL): void {
    const filePath = urlObj.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_MAP[ext] || 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
    });
    fs.createReadStream(filePath).pipe(res);
  }

  private serveMattePng(res: http.ServerResponse, urlObj: URL): void {
    const filePath = urlObj.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=86400',
    });
    fs.createReadStream(filePath).pipe(res);
  }

  /**
   * Serves raw .ASS / .SSA subtitle stream for native libass (JASSUB) typesetting rendering!
   */
  private serveRawAssSubtitle(res: http.ServerResponse, urlObj: URL): void {
    const extPath = urlObj.searchParams.get('externalPath');
    if (extPath && fs.existsSync(extPath)) {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(extPath).pipe(res);
      return;
    }

    const filePath = urlObj.searchParams.get('path');
    const track = parseInt(urlObj.searchParams.get('track') || '0', 10) || 0;
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end();
      return;
    }

    const ffmpeg = getFfmpegPath();
    const proc = spawn(
      ffmpeg,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostdin',
        '-i',
        filePath,
        '-map',
        `0:s:${track}`,
        '-f',
        'ass',
        'pipe:1',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const chunks: Buffer[] = [];
    proc.stdout?.on('data', (c: Buffer) => chunks.push(c));
    proc.on('close', () => {
      const out = Buffer.concat(chunks);
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(out);
    });
    proc.on('error', () => {
      if (!res.writableEnded) {
        res.writeHead(500);
        res.end();
      }
    });
  }

  /**
   * Extracts embedded MKV font attachments (.ttf / .otf / .woff / .ttc) to a temp cache dir
   * and returns local HTTP URLs for JASSUB to load exact fansub typography!
   */
  private serveMkvFontList(res: http.ServerResponse, urlObj: URL): void {
    const filePath = urlObj.searchParams.get('path');
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ fonts: [] }));
      return;
    }

    const key = crypto.createHash('md5').update(filePath).digest('hex').slice(0, 14);
    const fontDir = path.join(os.tmpdir(), 'ember-mkv-fonts', key);
    const listFonts = () => {
      try {
        if (!fs.existsSync(fontDir)) return [];
        return fs
          .readdirSync(fontDir)
          .filter((f) => /\.(ttf|otf|woff2?|ttc)$/i.test(f))
          .map(
            (f) =>
              `http://127.0.0.1:${this.port}/mkv-font?key=${encodeURIComponent(key)}&file=${encodeURIComponent(f)}`
          );
      } catch {
        return [];
      }
    };

    const existing = listFonts();
    if (existing.length > 0 || fs.existsSync(path.join(fontDir, '.extracted'))) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ fonts: existing }));
      return;
    }

    try {
      fs.mkdirSync(fontDir, { recursive: true });
    } catch {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ fonts: [] }));
      return;
    }

    const ffmpeg = getFfmpegPath();
    const proc = spawn(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-nostdin', '-dump_attachment:t', '', '-i', filePath],
      { cwd: fontDir, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] }
    );
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 6000);

    proc.on('close', () => {
      clearTimeout(timer);
      try {
        fs.writeFileSync(path.join(fontDir, '.extracted'), '1');
      } catch {
        // ignore
      }
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ fonts: listFonts() }));
      }
    });
    proc.on('error', () => {
      clearTimeout(timer);
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ fonts: [] }));
      }
    });
  }

  private serveMkvFontFile(res: http.ServerResponse, urlObj: URL): void {
    const key = (urlObj.searchParams.get('key') || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const file = path.basename(urlObj.searchParams.get('file') || '');
    if (!key || !file) {
      res.writeHead(404);
      res.end();
      return;
    }
    const target = path.join(os.tmpdir(), 'ember-mkv-fonts', key, file);
    if (!fs.existsSync(target)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'public, max-age=86400',
    });
    fs.createReadStream(target).pipe(res);
  }

  private getDistAssetsDir(): string {
    return path.join(__dirname, '..', 'dist', 'assets');
  }

  private serveJassubAssetManifest(res: http.ServerResponse): void {
    const dir = this.getDistAssetsDir();
    let files: string[] = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({}));
      return;
    }
    const base = `http://127.0.0.1:${this.port}/app-assets/`;
    const find = (re: RegExp) => {
      const hit = files.find((f) => re.test(f));
      return hit ? `${base}${encodeURIComponent(hit)}` : undefined;
    };
    const payload = {
      workerUrl: find(/^worker-[^.]+\.js$/i),
      modernWasmUrl: find(/^jassub-worker-modern-[^.]+\.wasm$/i),
      wasmUrl: find(/^jassub-worker-(?!modern-)[^.]+\.wasm$/i),
      modernWasmWorkerUrl: find(/^jassub-worker-modern-[^.]+\.js$/i),
      wasmWorkerUrl: find(/^jassub-worker-(?!modern-)[^.]+\.js$/i),
      defaultFontUrl: find(/^default-[^.]+\.woff2$/i),
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  private serveDistAsset(res: http.ServerResponse, rawName: string): void {
    const file = path.basename(decodeURIComponent(rawName || ''));
    if (!file || file.includes('..')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const target = path.join(this.getDistAssetsDir(), file);
    if (!fs.existsSync(target)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const mime =
      ext === '.js' || ext === '.mjs'
        ? 'application/javascript; charset=utf-8'
        : ext === '.wasm'
        ? 'application/wasm'
        : ext === '.woff2'
        ? 'font/woff2'
        : ext === '.css'
        ? 'text/css; charset=utf-8'
        : 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=86400',
    });
    fs.createReadStream(target).pipe(res);
  }
}
