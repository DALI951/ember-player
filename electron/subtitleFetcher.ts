/**
 * 1-Click Built-In Online Subtitle Downloader (#07)
 *
 * Computes the standard 64-bit OpenSubtitles media hash (first 64KB + last 64KB + file size),
 * searches keyless/public subtitle providers (plus optional OpenSubtitles API key),
 * downloads & extracts directly beside the video file so it persists automatically.
 */

import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import zlib from 'zlib';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { OnlineSubtitleResult } from './types';

const execFileAsync = promisify(execFile);

/**
 * Standard OpenSubtitles 64-bit hash (first 64KB + last 64KB + filesize, little-endian uint64 sum).
 */
export function computeOpenSubtitlesHash(filePath: string): string {
  try {
    const stat = fs.statSync(filePath);
    const chunkSize = 65536;
    if (stat.size < chunkSize * 2) return '';

    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(chunkSize);
    const tail = Buffer.alloc(chunkSize);
    try {
      fs.readSync(fd, head, 0, chunkSize, 0);
      fs.readSync(fd, tail, 0, chunkSize, stat.size - chunkSize);
    } finally {
      fs.closeSync(fd);
    }

    const mask = (1n << 64n) - 1n;
    let hash = BigInt(stat.size) & mask;
    for (let i = 0; i < chunkSize; i += 8) {
      hash = (hash + head.readBigUInt64LE(i)) & mask;
      hash = (hash + tail.readBigUInt64LE(i)) & mask;
    }
    return hash.toString(16).padStart(16, '0');
  } catch {
    return '';
  }
}

function httpGetBuffer(
  url: string,
  headers: Record<string, string> = {},
  depth = 0
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error('Too many redirects'));
    const u = new URL(url);
    const client = u.protocol === 'http:' ? http : https;
    const req = client.get(
      u,
      {
        headers: {
          'User-Agent': 'EmberPlayer/2.6 (+https://github.com/DALI951/ember-player)',
          Accept: '*/*',
          ...headers,
        },
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, u).toString();
          return httpGetBuffer(nextUrl, headers, depth + 1).then(resolve, reject);
        }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (enc === 'gzip') buf = zlib.gunzipSync(buf);
            else if (enc === 'deflate') buf = zlib.inflateSync(buf);
          } catch {
            // return raw if already decompressed
          }
          resolve({ status: res.statusCode || 0, headers: res.headers, body: buf });
        });
      }
    );
    req.setTimeout(14000, () => req.destroy(new Error('Subtitle request timed out')));
    req.on('error', reject);
  });
}

function httpPostJson(
  url: string,
  payload: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<any> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const bodyStr = JSON.stringify(payload);
    const client = u.protocol === 'http:' ? http : https;
    const req = client.request(
      u,
      {
        method: 'POST',
        headers: {
          'User-Agent': 'EmberPlayer/2.6',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr),
          Accept: 'application/json',
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c.toString('utf8')));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(14000, () => req.destroy(new Error('Subtitle POST timed out')));
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

function parseSeasonNumber(season?: string): number {
  if (!season) return 1;
  const m = season.match(/(\d+)/);
  return m ? Math.max(1, parseInt(m[1], 10)) : 1;
}

/**
 * Searches OpenSubtitles (when user API key is set) + keyless public AnimeTosho/OpenSubtitles
 * REST mirrors for matching subtitles by file hash, title, season & episode.
 */
export async function searchOnlineSubtitles(params: {
  filePath?: string;
  seriesTitle: string;
  episodeNumber?: number;
  season?: string;
  language?: string; // e.g. 'en', 'ar', 'ja', 'fr', 'es'
  openSubtitlesApiKey?: string;
}): Promise<OnlineSubtitleResult[]> {
  const {
    filePath,
    seriesTitle,
    episodeNumber,
    season,
    language = 'en',
    openSubtitlesApiKey,
  } = params;

  const lang = (language || 'en').trim().toLowerCase().slice(0, 3);
  const seasonNum = parseSeasonNumber(season);
  const cleanTitle = seriesTitle
    .replace(/\bS\d{1,2}\b|\bSeason\s*\d+\b/gi, '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .trim();
  const movieHash = filePath && fs.existsSync(filePath) ? computeOpenSubtitlesHash(filePath) : '';

  const results: OnlineSubtitleResult[] = [];
  const seenUrls = new Set<string>();
  const pushUnique = (item: OnlineSubtitleResult) => {
    if (!item.downloadUrl || seenUrls.has(item.downloadUrl)) return;
    seenUrls.add(item.downloadUrl);
    results.push(item);
  };

  // 1) Official OpenSubtitles REST API v1 (if user provided a free API key in Settings)
  if (openSubtitlesApiKey && openSubtitlesApiKey.trim()) {
    try {
      const qs = new URLSearchParams();
      qs.set('query', cleanTitle);
      qs.set('languages', lang);
      if (movieHash) qs.set('moviehash', movieHash);
      if (typeof episodeNumber === 'number' && episodeNumber > 0) {
        qs.set('season_number', String(seasonNum));
        qs.set('episode_number', String(episodeNumber));
      }
      const res = await httpGetBuffer(
        `https://api.opensubtitles.com/api/v1/subtitles?${qs.toString()}`,
        { 'Api-Key': openSubtitlesApiKey.trim(), Accept: 'application/json' }
      );
      if (res.status === 200) {
        const json = JSON.parse(res.body.toString('utf8'));
        for (const row of json.data || []) {
          const attr = row.attributes || {};
          const file = (attr.files || [])[0];
          if (!file?.file_id) continue;
          pushUnique({
            id: `os:${file.file_id}`,
            provider: attr.moviehash_match ? 'OpenSubtitles (Hash Match)' : 'OpenSubtitles',
            fileName: String(file.file_name || attr.release || `${cleanTitle}.srt`),
            language: String(attr.language || lang),
            format: path.extname(String(file.file_name || '.srt')).replace('.', '') || 'srt',
            downloadUrl: `opensubtitles-file://${file.file_id}`,
            hearingImpaired: Boolean(attr.hearing_impaired),
            score: attr.moviehash_match ? 100 : Math.min(95, 65 + Math.round((attr.download_count || 0) / 200)),
          });
        }
      }
    } catch {
      // fall through to keyless providers
    }
  }

  // 2) Keyless OpenSubtitles Legacy REST Search (hash + query — public read-only)
  const lang3Map: Record<string, string> = {
    en: 'eng',
    ar: 'ara',
    ja: 'jpn',
    fr: 'fre',
    es: 'spa',
    de: 'ger',
    pt: 'por',
    it: 'ita',
    ru: 'rus',
    ko: 'kor',
    zh: 'chi',
  };
  const lang3 = lang3Map[lang] || lang;

  const tryLegacyOpenSub = async (url: string, hashMatched: boolean) => {
    try {
      const res = await httpGetBuffer(url, {
        'X-User-Agent': 'VLSub 0.10.2',
        'User-Agent': 'VLSub 0.10.2',
        Accept: 'application/json',
      });
      if (res.status !== 200) return;
      const arr = JSON.parse(res.body.toString('utf8'));
      if (!Array.isArray(arr)) return;
      for (const item of arr.slice(0, 12)) {
        const dlUrl = String(item.SubDownloadLink || '');
        if (!dlUrl) continue;
        const fmt = String(item.SubFormat || 'srt').toLowerCase();
        pushUnique({
          id: `osleg:${item.IDSubtitleFile || dlUrl}`,
          provider: hashMatched ? 'OpenSubtitles (Exact Hash)' : 'OpenSubtitles',
          fileName: String(item.SubFileName || `${cleanTitle}.${fmt}`),
          language: String(item.ISO639 || lang),
          format: fmt,
          downloadUrl: dlUrl,
          hearingImpaired: item.SubHearingImpaired === '1',
          score: hashMatched
            ? 100
            : Math.min(94, 60 + Math.round((parseInt(item.SubDownloadsCnt, 10) || 0) / 300)),
          isZip: dlUrl.endsWith('.gz') || dlUrl.endsWith('.zip'),
        });
      }
    } catch {
      // ignore if rate-limited
    }
  };

  if (movieHash && filePath) {
    try {
      const fsize = fs.statSync(filePath).size;
      await tryLegacyOpenSub(
        `https://rest.opensubtitles.org/search/moviebytesize-${fsize}/moviehash-${movieHash}/sublanguageid-${lang3}`,
        true
      );
    } catch {
      // ignore
    }
  }

  if (results.length < 5 && cleanTitle) {
    const epPart =
      typeof episodeNumber === 'number' && episodeNumber > 0
        ? `/episode-${episodeNumber}/season-${seasonNum}`
        : '';
    await tryLegacyOpenSub(
      `https://rest.opensubtitles.org/search${epPart}/query-${encodeURIComponent(cleanTitle.toLowerCase())}/sublanguageid-${lang3}`,
      false
    );
  }

  // 3) Keyless AnimeTosho public JSON feed (rich .ASS/.SRT anime release attachments!)
  if (results.length < 6 && cleanTitle) {
    try {
      const epStr =
        typeof episodeNumber === 'number' && episodeNumber > 0
          ? ` ${String(episodeNumber).padStart(2, '0')}`
          : '';
      const q = `${cleanTitle}${epStr}`;
      const res = await httpGetBuffer(
        `https://feed.animetosho.org/json?only_tor=1&q=${encodeURIComponent(q)}`,
        { Accept: 'application/json' }
      );
      if (res.status === 200) {
        const list = JSON.parse(res.body.toString('utf8'));
        if (Array.isArray(list)) {
          for (const entry of list.slice(0, 10)) {
            const subUrl = entry?.nzb_url ? '' : '';
            void subUrl;
            const toshoId = entry?.id;
            const title = String(entry?.title || '');
            // Check direct subtitle attachments when present
            if (Array.isArray(entry?.attachments)) {
              for (const att of entry.attachments) {
                if (att?.url && /\.(ass|srt|vtt|xz|gz)(\?|$)/i.test(String(att.url))) {
                  const ext = String(att.url).toLowerCase().includes('.ass') ? 'ass' : 'srt';
                  pushUnique({
                    id: `tosho:${toshoId}:${att.url}`,
                    provider: 'AnimeTosho (Fansub)',
                    fileName: title || `${cleanTitle}.${ext}`,
                    language: lang,
                    format: ext,
                    downloadUrl: String(att.url),
                    score: ext === 'ass' ? 92 : 82,
                  });
                }
              }
            }
          }
        }
      }
    } catch {
      // ignore fallback errors
    }
  }

  results.sort((a, b) => (b.score || 0) - (a.score || 0));
  return results.slice(0, 15);
}

/**
 * Downloads a chosen subtitle result straight beside the target video file
 * (automatically decompressing .gz / .zip) and returns the saved local path.
 */
export async function downloadOnlineSubtitle(params: {
  result: OnlineSubtitleResult;
  videoFilePath: string;
  openSubtitlesApiKey?: string;
}): Promise<string> {
  const { result, videoFilePath, openSubtitlesApiKey } = params;
  let url = result.downloadUrl;

  if (url.startsWith('opensubtitles-file://')) {
    const fileId = parseInt(url.replace('opensubtitles-file://', ''), 10);
    if (!openSubtitlesApiKey?.trim()) {
      throw new Error('OpenSubtitles API key required for v1 download');
    }
    const resp = await httpPostJson(
      'https://api.opensubtitles.com/api/v1/download',
      { file_id: fileId },
      { 'Api-Key': openSubtitlesApiKey.trim() }
    );
    if (!resp?.link) {
      throw new Error(resp?.message || 'OpenSubtitles did not return a download link');
    }
    url = String(resp.link);
  }

  const res = await httpGetBuffer(url);
  if (res.status < 200 || res.status >= 300 || res.body.length === 0) {
    throw new Error(`Subtitle download failed (HTTP ${res.status})`);
  }

  let contentBuf = res.body;
  // Detect gzip magic bytes (1F 8B)
  if (contentBuf.length >= 2 && contentBuf[0] === 0x1f && contentBuf[1] === 0x8b) {
    contentBuf = zlib.gunzipSync(contentBuf);
  }

  const dir = path.dirname(videoFilePath);
  const base = path.basename(videoFilePath, path.extname(videoFilePath));
  const safeLang = (result.language || 'sub').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'sub';
  let ext = (result.format || 'srt').replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!['srt', 'ass', 'ssa', 'vtt'].includes(ext)) ext = 'srt';

  // Detect zip magic bytes (50 4B 03 04) and extract first subtitle file
  if (
    contentBuf.length >= 4 &&
    contentBuf[0] === 0x50 &&
    contentBuf[1] === 0x4b &&
    contentBuf[2] === 0x03 &&
    contentBuf[3] === 0x04
  ) {
    const tmpZip = path.join(dir, `.ember_sub_${Date.now()}.zip`);
    const tmpDir = path.join(dir, `.ember_sub_ext_${Date.now()}`);
    try {
      fs.writeFileSync(tmpZip, contentBuf);
      fs.mkdirSync(tmpDir, { recursive: true });
      await execFileAsync('tar.exe', ['-xf', tmpZip, '-C', tmpDir], {
        windowsHide: true,
        timeout: 15000,
      });
      const files = fs.readdirSync(tmpDir);
      const subFile = files.find((f) => /\.(ass|ssa|srt|vtt)$/i.test(f));
      if (!subFile) throw new Error('Archive contained no subtitle file');
      ext = path.extname(subFile).slice(1).toLowerCase();
      contentBuf = fs.readFileSync(path.join(tmpDir, subFile));
    } finally {
      try {
        if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
        if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  let outPath = path.join(dir, `${base}.${safeLang}.${ext}`);
  if (fs.existsSync(outPath)) {
    outPath = path.join(dir, `${base}.${safeLang}.${Date.now().toString(36).slice(-4)}.${ext}`);
  }
  fs.writeFileSync(outPath, contentBuf);
  return outPath;
}
