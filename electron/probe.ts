import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getFfmpegPath, getFfprobePath, getThumbnailsDir } from './binaries';
import { AudioTrack, Episode, MediaChapter, MediaInfo, SubtitleTrack } from './types';

const BROWSER_DIRECT_EXTS = new Set(['.mp4', '.m4v', '.webm', '.mov']);
const BROWSER_SAFE_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const BROWSER_SAFE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const TEXT_SUBTITLE_CODECS = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
]);

function parseFrameRate(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = parseFloat(parts[0]);
    const den = parseFloat(parts[1]);
    if (den > 0 && Number.isFinite(num / den)) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const v = parseFloat(raw);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : undefined;
}

export function probeMedia(filePath: string): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    const ffprobe = getFfprobePath();
    const args = [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      '-show_chapters',
      filePath,
    ];

    const proc = spawn(ffprobe, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error('ffprobe timed out'));
    }, 15000);

    proc.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr?.on('data', (chunk) => {
      if (stderr.length < 1024) stderr += chunk.toString();
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !stdout.trim()) {
        return reject(new Error(`ffprobe failed (${code}): ${stderr}`));
      }
      try {
        const json = JSON.parse(stdout);
        const streams: any[] = json.streams || [];
        const format = json.format || {};
        const rawChapters: any[] = Array.isArray(json.chapters) ? json.chapters : [];

        const videoStream = streams.find(
          (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1
        );
        const audioStreams = streams.filter((s) => s.codec_type === 'audio');
        const subStreams = streams.filter((s) => s.codec_type === 'subtitle');

        const duration = parseFloat(format.duration || videoStream?.duration || '0') || 0;
        const width = Number(videoStream?.width || 1280);
        const height = Number(videoStream?.height || 720);
        const videoCodec = String(videoStream?.codec_name || 'unknown').toLowerCase();
        const fileSize = parseInt(format.size || '0', 10) || undefined;
        const bitrate = parseInt(format.bit_rate || '0', 10) || undefined;
        const fps = parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate);

        const audioTracks: AudioTrack[] = audioStreams.map((s, idx) => ({
          index: idx,
          streamIndex: Number(s.index),
          language: s.tags?.language || s.tags?.LANGUAGE || 'und',
          title:
            s.tags?.title ||
            s.tags?.TITLE ||
            `${(s.tags?.language || 'Audio').toUpperCase()} (${s.codec_name || 'audio'})`,
          codec: String(s.codec_name || 'unknown').toLowerCase(),
          channels: Number(s.channels) || undefined,
        }));

        const subtitleTracks: SubtitleTrack[] = subStreams.map((s, idx) => {
          const codec = String(s.codec_name || 'unknown').toLowerCase();
          return {
            index: idx,
            streamIndex: Number(s.index),
            language: s.tags?.language || s.tags?.LANGUAGE || 'und',
            title:
              s.tags?.title ||
              s.tags?.TITLE ||
              `${(s.tags?.language || 'Sub').toUpperCase()} (${codec})`,
            codec,
            isText: TEXT_SUBTITLE_CODECS.has(codec),
          };
        });

        const chapters: MediaChapter[] = rawChapters
          .map((ch, idx) => {
            const start = parseFloat(ch?.start_time);
            const end = parseFloat(ch?.end_time);
            const title = String(
              ch?.tags?.title || ch?.tags?.TITLE || `Chapter ${idx + 1}`
            ).trim();
            if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
            return {
              index: idx,
              start: Math.round(start * 10) / 10,
              end: Math.round(end * 10) / 10,
              title: title || `Chapter ${idx + 1}`,
            };
          })
          .filter((c): c is MediaChapter => Boolean(c))
          .sort((a, b) => a.start - b.start);

        const ext = path.extname(filePath).toLowerCase();
        const defaultAudioCodec = audioTracks[0]?.codec || 'aac';
        const isContainerDirect = BROWSER_DIRECT_EXTS.has(ext);
        const isVideoBrowserSafe = BROWSER_SAFE_VIDEO_CODECS.has(videoCodec);
        const isAudioBrowserSafe = BROWSER_SAFE_AUDIO_CODECS.has(defaultAudioCodec);

        const needsVideoTranscode = !isVideoBrowserSafe;
        const needsRemux = !isContainerDirect || !isVideoBrowserSafe || !isAudioBrowserSafe;

        resolve({
          duration,
          width,
          height,
          videoCodec,
          fileSize,
          bitrate,
          fps,
          audioTracks,
          subtitleTracks,
          chapters,
          needsRemux,
          needsVideoTranscode,
        });
      } catch (err) {
        reject(err);
      }
    });
  });
}

export function generateThumbnail(
  filePath: string,
  userDataPath: string,
  seekSeconds = 12
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const thumbsDir = getThumbnailsDir(userDataPath);
    const hash = crypto.createHash('md5').update(filePath).digest('hex');
    const outPath = path.join(thumbsDir, `${hash}.jpg`);

    if (fs.existsSync(outPath)) {
      return resolve(outPath);
    }

    const ffmpeg = getFfmpegPath();
    const args = [
      '-y',
      '-ss',
      String(Math.max(1, seekSeconds)),
      '-i',
      filePath,
      '-vframes',
      '1',
      '-vf',
      'scale=640:-2',
      '-q:v',
      '3',
      outPath,
    ];

    const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
    proc.on('error', () => resolve(undefined));
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outPath)) {
        resolve(outPath);
      } else {
        const fallback = spawn(
          ffmpeg,
          ['-y', '-i', filePath, '-vframes', '1', '-vf', 'scale=640:-2', '-q:v', '3', outPath],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] }
        );
        fallback.on('close', (c2) => {
          resolve(c2 === 0 && fs.existsSync(outPath) ? outPath : undefined);
        });
        fallback.on('error', () => resolve(undefined));
      }
    });
  });
}

export async function buildEpisodeFromFile(
  filePath: string,
  userDataPath: string,
  index: number,
  extra?: { season?: string; relativePath?: string }
): Promise<Episode> {
  const baseName = path.basename(filePath, path.extname(filePath));
  let duration = 0;
  let width = 1280;
  let height = 720;
  let videoCodec: string | undefined;
  let fileSize: number | undefined;

  try {
    const info = await probeMedia(filePath);
    duration = info.duration;
    width = info.width;
    height = info.height;
    videoCodec = info.videoCodec;
    fileSize = info.fileSize;
  } catch (err) {
    console.warn(`Could not probe ${filePath}:`, err);
  }

  const seekThumb =
    duration > 40 ? Math.min(duration * 0.15, 60) : Math.max(1, duration * 0.2);
  const thumbnailPath = await generateThumbnail(filePath, userDataPath, seekThumb);

  return {
    id: crypto.randomUUID(),
    title: cleanEpisodeTitle(baseName),
    filePath,
    episodeNumber: index + 1,
    season: extra?.season,
    relativePath: extra?.relativePath,
    duration,
    width,
    height,
    videoCodec,
    fileSize,
    thumbnailPath,
    lastPosition: 0,
    watched: false,
  };
}

function cleanEpisodeTitle(raw: string): string {
  return raw
    .replace(/\._/g, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
