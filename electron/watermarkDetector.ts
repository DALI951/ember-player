import { spawn } from 'child_process';
import crypto from 'crypto';
import { getFfmpegPath } from './binaries';
import { probeMedia } from './probe';
import { WatermarkRegion } from './types';

const SAMPLE_WIDTH = 360;

interface RawFramesResult {
  width: number;
  height: number;
  frames: Uint8Array[];
}

interface CornerDef {
  name: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

// Explicitly scan ONLY the 4 corners and stay clear of bottom-center subtitles (x: 0.28..0.72, y: 0.72..1.0)
const CORNERS: CornerDef[] = [
  { name: 'top-left', x0: 0.0, x1: 0.28, y0: 0.0, y1: 0.24 },
  { name: 'top-right', x0: 0.72, x1: 1.0, y0: 0.0, y1: 0.24 },
  { name: 'bottom-left', x0: 0.0, x1: 0.27, y0: 0.76, y1: 1.0 },
  { name: 'bottom-right', x0: 0.73, x1: 1.0, y0: 0.76, y1: 1.0 },
];

function extractSampledGrayFrames(
  filePath: string,
  duration: number,
  origWidth: number,
  origHeight: number,
  frameCount: number
): Promise<RawFramesResult> {
  return new Promise((resolve, reject) => {
    const targetW = SAMPLE_WIDTH;
    const targetH = Math.max(2, Math.round(((origHeight / origWidth) * targetW) / 2) * 2);
    const frameBytes = targetW * targetH;

    const safeDur = Math.max(duration, 10);
    const startSec = Math.min(safeDur * 0.07, 50);
    const spanSec = Math.max(safeDur * 0.82, 5);
    const fps = Math.max(frameCount / spanSec, 0.02);

    const ffmpeg = getFfmpegPath();
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      startSec.toFixed(2),
      '-t',
      spanSec.toFixed(2),
      '-i',
      filePath,
      '-vf',
      `fps=${fps.toFixed(5)},scale=${targetW}:${targetH},format=gray`,
      '-frames:v',
      String(frameCount),
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      'pipe:1',
    ];

    const proc = spawn(ffmpeg, args, { windowsHide: true });
    const chunks: Buffer[] = [];

    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', reject);
    proc.on('close', () => {
      const all = Buffer.concat(chunks);
      const count = Math.floor(all.length / frameBytes);
      const frames: Uint8Array[] = [];
      for (let i = 0; i < count; i++) {
        frames.push(new Uint8Array(all.buffer, all.byteOffset + i * frameBytes, frameBytes));
      }
      resolve({ width: targetW, height: targetH, frames });
    });
  });
}

interface CornerCandidate {
  corner: CornerDef['name'];
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  confidence: number;
}

/**
 * Analyzes a single corner across a batch of frames (either all frames or a temporal window
 * to catch watermarks that move from one corner to another).
 * Strictly rejects noise, subtitles, and clean videos (never forces a watermark).
 */
function analyzeCornerWindow(
  frames: Uint8Array[],
  width: number,
  height: number,
  corner: CornerDef
): CornerCandidate | null {
  const nFrames = frames.length;
  if (nFrames < 6) return null;

  const px0 = Math.max(2, Math.floor(corner.x0 * width));
  const px1 = Math.min(width - 3, Math.ceil(corner.x1 * width));
  const py0 = Math.max(2, Math.floor(corner.y0 * height));
  const py1 = Math.min(height - 3, Math.ceil(corner.y1 * height));
  const cw = px1 - px0 + 1;
  const ch = py1 - py0 + 1;
  if (cw < 8 || ch < 8) return null;

  const size = cw * ch;
  const edgePresence = new Uint16Array(size);
  const meanGx = new Float32Array(size);
  const meanGy = new Float32Array(size);
  const sumLum = new Float32Array(size);
  const sumLumSq = new Float32Array(size);

  for (let f = 0; f < nFrames; f++) {
    const frame = frames[f];
    for (let y = py0; y <= py1; y++) {
      const row = y * width;
      const prevRow = (y - 1) * width;
      const nextRow = (y + 1) * width;
      const localRow = (y - py0) * cw;

      for (let x = px0; x <= px1; x++) {
        const idx = row + x;
        const lIdx = localRow + (x - px0);
        const val = frame[idx];
        sumLum[lIdx] += val;
        sumLumSq[lIdx] += val * val;

        const gx =
          -frame[prevRow + x - 1] +
          frame[prevRow + x + 1] -
          2 * frame[row + x - 1] +
          2 * frame[row + x + 1] -
          frame[nextRow + x - 1] +
          frame[nextRow + x + 1];

        const gy =
          -frame[prevRow + x - 1] -
          2 * frame[prevRow + x] -
          frame[prevRow + x + 1] +
          frame[nextRow + x - 1] +
          2 * frame[nextRow + x] +
          frame[nextRow + x + 1];

        const mag = Math.hypot(gx, gy);
        if (mag > 48) {
          edgePresence[lIdx]++;
          meanGx[lIdx] += gx;
          meanGy[lIdx] += gy;
        }
      }
    }
  }

  // Strict persistence criteria: a real corner watermark has consistent edge direction & low variance
  const minConsistent = Math.max(5, Math.ceil(nFrames * 0.68));
  const mask = new Uint8Array(size);
  let totalStrongEdgePixels = 0;

  for (let i = 0; i < size; i++) {
    if (edgePresence[i] < minConsistent) continue;
    const avgGrad = Math.hypot(meanGx[i] / nFrames, meanGy[i] / nFrames);
    const mean = sumLum[i] / nFrames;
    const stdDev = Math.sqrt(Math.max(0, sumLumSq[i] / nFrames - mean * mean));

    if (avgGrad > 36 && stdDev < 48) {
      mask[i] = 1;
      totalStrongEdgePixels++;
    }
  }

  // If very few persistent edge pixels exist in this corner, there is NO watermark here
  if (totalStrongEdgePixels < 18) return null;

  const dilated = dilateMask(mask, cw, ch, 4);
  const visited = new Uint8Array(size);
  const queue = new Int32Array(size);

  let bestComp: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    rawCount: number;
    score: number;
  } | null = null;

  for (let ly = 0; ly < ch; ly++) {
    for (let lx = 0; lx < cw; lx++) {
      const start = ly * cw + lx;
      if (!dilated[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;

      let minX = lx;
      let maxX = lx;
      let minY = ly;
      let maxY = ly;
      let rawCount = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % cw;
        const cy = (cur - cx) / cw;
        if (mask[cur]) rawCount++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && dilated[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx < cw - 1 && dilated[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && dilated[cur - cw] && !visited[cur - cw]) {
          visited[cur - cw] = 1;
          queue[tail++] = cur - cw;
        }
        if (cy < ch - 1 && dilated[cur + cw] && !visited[cur + cw]) {
          visited[cur + cw] = 1;
          queue[tail++] = cur + cw;
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const normW = bw / width;
      const normH = bh / height;

      // Reject tiny noise specks, ultra-thin letterbox lines, or oversized scene backgrounds
      if (rawCount < 18) continue;
      if (normW < 0.025 || normH < 0.02) continue;
      if (normW > 0.26 || normH > 0.2) continue;
      if (normW > 0.18 && normH < 0.022) continue; // letterbox edge line

      const density = rawCount / Math.max(1, bw * bh);
      if (density < 0.05) continue;

      const score = rawCount * Math.min(1.6, 0.6 + density * 4);
      if (!bestComp || score > bestComp.score) {
        bestComp = { minX, maxX, minY, maxY, rawCount, score };
      }
    }
  }

  if (!bestComp || bestComp.score < 32) return null;

  const padX = 0.01;
  const padY = 0.012;
  const x = Math.max(0.004, (px0 + bestComp.minX) / width - padX);
  const y = Math.max(0.004, (py0 + bestComp.minY) / height - padY);
  const right = Math.min(0.996, (px0 + bestComp.maxX) / width + padX);
  const bottom = Math.min(0.996, (py0 + bestComp.maxY) / height + padY);

  // Double-check subtitle exclusion safety (never touch bottom-center subtitle band)
  const centerX = (x + right) / 2;
  const centerY = (y + bottom) / 2;
  if (centerY > 0.72 && centerX > 0.28 && centerX < 0.72) {
    return null;
  }

  const confidence = Math.min(0.99, Math.max(0.65, bestComp.score / 180));
  return {
    corner: corner.name,
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(Math.max(0.03, right - x).toFixed(4)),
    height: Number(Math.max(0.028, bottom - y).toFixed(4)),
    score: bestComp.score,
    confidence: Number(confidence.toFixed(2)),
  };
}

/**
 * Corner-Focused Multi-Episode Watermark Detector:
 * - Scans ONLY the 4 corners (subtitles in bottom-center are never touched).
 * - Samples across multiple episodes of the series when available (shared watermark verification).
 * - Also checks temporal windows so watermarks that move between corners are detected.
 * - Never forces a watermark when a video is clean (returns [] if none pass strict checks).
 */
export async function detectWatermarks(
  filePaths: string[],
  onProgress?: (pct: number, msg: string) => void
): Promise<WatermarkRegion[]> {
  const uniquePaths = Array.from(new Set(filePaths)).slice(0, 3);
  if (uniquePaths.length === 0) return [];

  onProgress?.(10, 'Inspecting episode metadata...');

  const allFrames: Uint8Array[] = [];
  const perEpisodeFrames: Uint8Array[][] = [];
  let sampleW = SAMPLE_WIDTH;
  let sampleH = 202;

  const framesPerEp = uniquePaths.length === 1 ? 24 : 12;

  for (let i = 0; i < uniquePaths.length; i++) {
    const pct = 15 + Math.round(((i + 1) / uniquePaths.length) * 40);
    onProgress?.(
      pct,
      uniquePaths.length > 1
        ? `Sampling corners from episode ${i + 1} of ${uniquePaths.length}...`
        : 'Sampling frames across episode corners...'
    );
    try {
      const info = await probeMedia(uniquePaths[i]);
      const res = await extractSampledGrayFrames(
        uniquePaths[i],
        info.duration,
        info.width,
        info.height,
        framesPerEp
      );
      if (i === 0) {
        sampleW = res.width;
        sampleH = res.height;
      }
      if (res.width === sampleW && res.height === sampleH && res.frames.length >= 4) {
        allFrames.push(...res.frames);
        perEpisodeFrames.push(res.frames);
      }
    } catch (err) {
      console.warn('Watermark frame sampling failed:', err);
    }
  }

  if (allFrames.length < 6) {
    onProgress?.(100, 'Not enough frames to detect watermarks');
    return [];
  }

  onProgress?.(68, 'Analyzing all 4 corners (excluding subtitle zone)...');

  const detectedByCorner = new Map<CornerDef['name'], CornerCandidate>();

  for (const corner of CORNERS) {
    // 1) Full cross-episode persistence check (catches standard static watermarks)
    const globalHit = analyzeCornerWindow(allFrames, sampleW, sampleH, corner);
    if (globalHit) {
      detectedByCorner.set(corner.name, globalHit);
      continue;
    }

    // 2) Moving-watermark check: check temporal halves / per-episode windows
    // If a watermark jumps between corners across the episode or between episodes,
    // it will be strongly static in at least one sustained window.
    const windows: Uint8Array[][] = [];
    if (perEpisodeFrames.length >= 2) {
      windows.push(...perEpisodeFrames);
    } else if (allFrames.length >= 16) {
      const mid = Math.floor(allFrames.length / 2);
      windows.push(allFrames.slice(0, mid), allFrames.slice(mid));
    }

    let bestWindowHit: CornerCandidate | null = null;
    for (const winFrames of windows) {
      const hit = analyzeCornerWindow(winFrames, sampleW, sampleH, corner);
      // Higher confidence bar for moving/partial-window watermarks to avoid false positives
      if (hit && hit.score >= 55 && (!bestWindowHit || hit.score > bestWindowHit.score)) {
        bestWindowHit = hit;
      }
    }

    if (bestWindowHit) {
      detectedByCorner.set(corner.name, bestWindowHit);
    }
  }

  const sorted = Array.from(detectedByCorner.values()).sort((a, b) => b.score - a.score);

  // Return up to 2 strongest corner watermarks (or [] if clean!)
  const finalRegions: WatermarkRegion[] = sorted.slice(0, 2).map((c) => ({
    id: crypto.randomUUID(),
    x: c.x,
    y: c.y,
    width: c.width,
    height: c.height,
    enabled: true,
    source: 'ai',
    confidence: c.confidence,
  }));

  onProgress?.(
    100,
    finalRegions.length > 0
      ? `Detected ${finalRegions.length} corner watermark${finalRegions.length > 1 ? 's' : ''}`
      : 'No corner watermark detected — video looks clean!'
  );

  return finalRegions;
}

function dilateMask(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const horiz = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!src[row + x]) continue;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let nx = x0; nx <= x1; nx++) horiz[row + nx] = 1;
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!horiz[y * width + x]) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let ny = y0; ny <= y1; ny++) out[ny * width + x] = 1;
    }
  }

  return out;
}

/**
 * Exports a permanent watermark-free copy of a video using FFmpeg's delogo filter
 * plus subtle localized micro-texture restoration so it doesn't look blurry.
 */
export async function exportCleanVideo(
  inputPath: string,
  outputPath: string,
  regions: WatermarkRegion[],
  onProgress?: (pct: number, msg: string) => void
): Promise<void> {
  const activeRegions = regions.filter((r) => r.enabled);
  const info = await probeMedia(inputPath);
  const ffmpeg = getFfmpegPath();

  const filters: string[] = [];
  for (const r of activeRegions) {
    const x = Math.max(2, Math.min(info.width - 10, Math.round(r.x * info.width)));
    const y = Math.max(2, Math.min(info.height - 10, Math.round(r.y * info.height)));
    const w = Math.max(6, Math.min(info.width - x - 2, Math.round(r.width * info.width)));
    const h = Math.max(6, Math.min(info.height - y - 2, Math.round(r.height * info.height)));
    filters.push(`delogo=x=${x}:y=${y}:w=${w}:h=${h}`);
  }

  const args: string[] = ['-y', '-hide_banner', '-i', inputPath];

  if (filters.length > 0) {
    // Apply delogo + gentle unsharp pass to preserve crisp edges around the cleaned area
    args.push('-vf', `${filters.join(',')},unsharp=3:3:0.35:3:3:0.0`);
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-c:a',
    'copy',
    '-c:s',
    'copy',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath
  );

  onProgress?.(2, 'Starting clean video export...');

  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { windowsHide: true });
    let stderr = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      const match = text.match(/out_time_us=(\d+)/);
      if (match && info.duration > 0) {
        const secs = parseInt(match[1], 10) / 1_000_000;
        const pct = Math.min(99, Math.max(2, Math.round((secs / info.duration) * 100)));
        onProgress?.(pct, `Exporting clean video (${pct}%)...`);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) {
        onProgress?.(100, 'Export complete!');
        resolve();
      } else {
        reject(new Error(`FFmpeg export failed (code ${code}): ${stderr.slice(-400)}`));
      }
    });
  });
}
