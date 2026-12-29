/**
 * Subtitle-Text Scene Search ("Find That Line" — #08)
 *
 * Parses .srt, .vtt, and .ass/.ssa subtitle tracks (embedded or sidecar) into searchable
 * timestamped cues with fast LRU caching so Ctrl+F searches feel instant.
 */

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getFfmpegPath } from './binaries';
import { Episode, SubtitleCue } from './types';

const cueCache = new Map<string, SubtitleCue[]>();
const MAX_CACHE = 40;

function parseTimestampToSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return (
      (parseInt(parts[0], 10) || 0) * 3600 +
      (parseInt(parts[1], 10) || 0) * 60 +
      (parseFloat(parts[2]) || 0)
    );
  }
  if (parts.length === 2) {
    return (parseInt(parts[0], 10) || 0) * 60 + (parseFloat(parts[1]) || 0);
  }
  return parseFloat(clean) || 0;
}

function cleanCueText(raw: string): string {
  return raw
    .replace(/\{[^}]*\}/g, '') // Strip ASS override tags {\an8}, {\pos(...)}
    .replace(/\\N|\\n|\\h/g, ' ')
    .replace(/<[^>]+>/g, '') // Strip HTML/VTT styling tags
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSubtitleContent(content: string, formatHint = 'vtt'): SubtitleCue[] {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const cues: SubtitleCue[] = [];

  if (formatHint === 'ass' || formatHint === 'ssa' || text.includes('[Events]')) {
    const lines = text.split('\n');
    for (const line of lines) {
      if (!line.startsWith('Dialogue:')) continue;
      const body = line.slice('Dialogue:'.length).trim();
      const cols = body.split(',');
      if (cols.length < 10) continue;
      const start = parseTimestampToSec(cols[1]);
      const end = parseTimestampToSec(cols[2]);
      const dialogue = cleanCueText(cols.slice(9).join(','));
      if (!dialogue || end <= start) continue;
      // Ignore obvious ASS vector drawings (\p1)
      if (/^m\s+-?\d+\s+-?\d+/i.test(dialogue)) continue;
      cues.push({ start, end, text: dialogue });
    }
    cues.sort((a, b) => a.start - b.start);
    return cues;
  }

  // WebVTT or SRT
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [rawStart, rawEndRest] = lines[timeIdx].split('-->');
    if (!rawStart || !rawEndRest) continue;
    const rawEnd = rawEndRest.trim().split(/\s+/)[0];
    const start = parseTimestampToSec(rawStart);
    const end = parseTimestampToSec(rawEnd);
    const dialogue = cleanCueText(lines.slice(timeIdx + 1).join(' '));
    if (!dialogue || end < start) continue;
    cues.push({ start, end, text: dialogue });
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

function extractEmbeddedTrackAsVtt(filePath: string, trackIndex: number): Promise<string> {
  return new Promise((resolve) => {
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
        `0:s:${trackIndex}`,
        '-f',
        'webvtt',
        'pipe:1',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve('');
    }, 10000);

    proc.stdout?.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
    proc.on('close', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

export async function loadSubtitleCues(params: {
  videoFilePath: string;
  trackIndex?: number;
  externalSubPath?: string | null;
}): Promise<SubtitleCue[]> {
  const { videoFilePath, trackIndex = 0, externalSubPath } = params;

  if (externalSubPath && fs.existsSync(externalSubPath)) {
    const key = `ext:${externalSubPath}`;
    const hit = cueCache.get(key);
    if (hit) return hit;
    const raw = fs.readFileSync(externalSubPath, 'utf8');
    const ext = path.extname(externalSubPath).slice(1).toLowerCase();
    const parsed = parseSubtitleContent(raw, ext);
    if (cueCache.size >= MAX_CACHE) {
      const oldest = cueCache.keys().next().value;
      if (oldest) cueCache.delete(oldest);
    }
    cueCache.set(key, parsed);
    return parsed;
  }

  if (!fs.existsSync(videoFilePath)) return [];
  const key = `emb:${videoFilePath}#${trackIndex}`;
  const hit = cueCache.get(key);
  if (hit) return hit;

  const vtt = await extractEmbeddedTrackAsVtt(videoFilePath, Math.max(0, trackIndex));
  const parsed = vtt ? parseSubtitleContent(vtt, 'vtt') : [];
  if (parsed.length > 0) {
    if (cueCache.size >= MAX_CACHE) {
      const oldest = cueCache.keys().next().value;
      if (oldest) cueCache.delete(oldest);
    }
    cueCache.set(key, parsed);
  }
  return parsed;
}

export async function searchDialogueInEpisode(params: {
  videoFilePath: string;
  query: string;
  trackIndex?: number;
  externalSubPath?: string | null;
  limit?: number;
}): Promise<SubtitleCue[]> {
  const q = params.query.trim().toLowerCase();
  const cues = await loadSubtitleCues(params);
  if (!q) return cues.slice(0, params.limit || 120);
  const matches: SubtitleCue[] = [];
  for (const cue of cues) {
    if (cue.text.toLowerCase().includes(q)) {
      matches.push(cue);
      if (matches.length >= (params.limit || 80)) break;
    }
  }
  return matches;
}

/**
 * Searches spoken lines across cached episodes or sidecar subtitles of an entire series!
 */
export async function searchDialogueAcrossSeries(
  episodes: Episode[],
  query: string,
  limit = 60
): Promise<SubtitleCue[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: SubtitleCue[] = [];

  for (const ep of episodes) {
    if (!fs.existsSync(ep.filePath)) continue;
    // Prefer matching sidecar sub first (instant file read), else embedded track 0
    const dir = path.dirname(ep.filePath);
    const base = path.basename(ep.filePath, path.extname(ep.filePath)).toLowerCase();
    let sidecar: string | null = null;
    try {
      const siblings = fs.readdirSync(dir);
      const found = siblings.find(
        (f) =>
          f.toLowerCase().startsWith(base) && /\.(ass|ssa|srt|vtt)$/i.test(f)
      );
      if (found) sidecar = path.join(dir, found);
    } catch {
      // ignore
    }

    const cues = await loadSubtitleCues({
      videoFilePath: ep.filePath,
      trackIndex: 0,
      externalSubPath: sidecar,
    });
    for (const cue of cues) {
      if (cue.text.toLowerCase().includes(q)) {
        hits.push({
          ...cue,
          episodeId: ep.id,
          episodeNumber: ep.episodeNumber,
          episodeTitle: ep.officialTitle || ep.title,
        });
        if (hits.length >= limit) return hits;
      }
    }
  }
  return hits;
}
