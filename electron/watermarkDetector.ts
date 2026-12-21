import { spawn } from 'child_process';
import crypto from 'crypto';
import { getFfmpegPath } from './binaries';
import { probeMedia } from './probe';
import { WatermarkRegion } from './types';

const SAMPLE_WIDTH = 320;

interface RawFramesResult {
  width: number;
  height: number;
  frames: Uint8Array[];
}

function extractSampledGrayFrames(
  filePath: string,
  duration: number,
  origWidth: number,
  origHeight: number,
  frameCount: number
): Promise<RawFramesResult> {
  return new Promise((resolve, reject) => {
    const targetW = SAMPLE_WIDTH;
    const targetH = Math.max(2, Math.round((origHeight / origWidth) * targetW / 2) * 2);
    const frameBytes = targetW * targetH;

    // Sample evenly between 6% and 92% of the video to skip intros/outros/black screens
    const safeDur = Math.max(duration, 10);
    const startSec = Math.min(safeDur * 0.06, 45);
    const spanSec = Math.max(safeDur * 0.84, 5);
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

/**
 * Smart Computer Vision Watermark Detector:
 * Finds static persistent logos/text by analyzing temporal edge consistency
 * (Sobel gradient persistence) and low temporal luminance variance across
 * widely-spaced frames of the video.
 */
export async function detectWatermarks(
  filePath: string,
  onProgress?: (pct: number, msg: string) => void
): Promise<WatermarkRegion[]> {
  onProgress?.(10, 'Inspecting video metadata...');
  const info = await probeMedia(filePath);
  onProgress?.(25, 'Sampling frames across episode...');

  const { width, height, frames } = await extractSampledGrayFrames(
    filePath,
    info.duration,
    info.width,
    info.height,
    24
  );

  if (frames.length < 5) {
    onProgress?.(100, 'Video too short for automatic watermark detection');
    return [];
  }

  onProgress?.(55, 'Analyzing static edge persistence...');

  const totalPixels = width * height;
  const nFrames = frames.length;

  // Compute Sobel gradient magnitude per pixel per frame
  const edgePresenceCount = new Uint16Array(totalPixels);
  const meanGx = new Float32Array(totalPixels);
  const meanGy = new Float32Array(totalPixels);
  const sumLum = new Float32Array(totalPixels);
  const sumLumSq = new Float32Array(totalPixels);

  for (let f = 0; f < nFrames; f++) {
    const frame = frames[f];
    for (let y = 1; y < height - 1; y++) {
      const rowOffset = y * width;
      const prevRow = (y - 1) * width;
      const nextRow = (y + 1) * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = rowOffset + x;
        const val = frame[idx];
        sumLum[idx] += val;
        sumLumSq[idx] += val * val;

        const gx =
          -frame[prevRow + x - 1] +
          frame[prevRow + x + 1] -
          2 * frame[rowOffset + x - 1] +
          2 * frame[rowOffset + x + 1] -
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
        if (mag > 42) {
          edgePresenceCount[idx]++;
          meanGx[idx] += gx;
          meanGy[idx] += gy;
        }
      }
    }
  }

  onProgress?.(75, 'Clustering candidate watermark regions...');

  // Build binary mask of persistently static edge pixels
  const mask = new Uint8Array(totalPixels);
  const minConsistentFrames = Math.max(4, Math.floor(nFrames * 0.62));

  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const idx = y * width + x;
      const count = edgePresenceCount[idx];
      if (count < minConsistentFrames) continue;

      // Check directional consistency of the gradient (a real watermark has the same edge direction!)
      const avgGradMag = Math.hypot(meanGx[idx] / nFrames, meanGy[idx] / nFrames);
      const mean = sumLum[idx] / nFrames;
      const variance = Math.max(0, sumLumSq[idx] / nFrames - mean * mean);
      const stdDev = Math.sqrt(variance);

      if (avgGradMag > 28 && stdDev < 55) {
        mask[idx] = 1;
      }
    }
  }

  // Dilate mask by 4px to merge letters/parts of a single watermark logo
  const dilated = dilateMask(mask, width, height, 4);

  // Connected components labeling
  const visited = new Uint8Array(totalPixels);
  interface BoxCandidate {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    edgePixels: number;
    score: number;
  }

  const candidates: BoxCandidate[] = [];
  const queue = new Int32Array(totalPixels);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (!dilated[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let rawEdgeCount = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % width;
        const cy = (cur - cx) / width;

        if (mask[cur]) rawEdgeCount++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // 4-connected neighbors
        if (cx > 0 && dilated[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx < width - 1 && dilated[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && dilated[cur - width] && !visited[cur - width]) {
          visited[cur - width] = 1;
          queue[tail++] = cur - width;
        }
        if (cy < height - 1 && dilated[cur + width] && !visited[cur + width]) {
          visited[cur + width] = 1;
          queue[tail++] = cur + width;
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const normW = bw / width;
      const normH = bh / height;

      // Filter out noise specks and full-width letterboxing lines
      if (rawEdgeCount < 14) continue;
      if (normW > 0.42 || normH > 0.28) continue;
      if (normW < 0.025 && normH < 0.025) continue;
      // Filter ultra-thin horizontal letterbox border lines
      if (normW > 0.5 && normH < 0.04) continue;

      const centerX = (minX + maxX) / 2 / width;
      const centerY = (minY + maxY) / 2 / height;

      // Watermarks most commonly live near corners or top/bottom edges
      const nearHorizEdge = centerX < 0.3 || centerX > 0.7;
      const nearVertEdge = centerY < 0.28 || centerY > 0.72;
      const positionBonus = (nearHorizEdge ? 1.25 : 1.0) * (nearVertEdge ? 1.3 : 0.9);
      const density = rawEdgeCount / Math.max(1, bw * bh);
      const score = rawEdgeCount * positionBonus * Math.min(1.5, 0.5 + density * 4);

      candidates.push({ minX, maxX, minY, maxY, edgePixels: rawEdgeCount, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Return top 2 strongest watermark regions with clean padding
  const top = candidates.slice(0, 2);
  const padX = 0.012;
  const padY = 0.015;

  const regions: WatermarkRegion[] = top.map((c) => {
    const x = Math.max(0.005, c.minX / width - padX);
    const y = Math.max(0.005, c.minY / height - padY);
    const right = Math.min(0.995, c.maxX / width + padX);
    const bottom = Math.min(0.995, c.maxY / height + padY);
    const conf = Math.min(0.99, Math.max(0.55, c.score / 220));
    return {
      id: crypto.randomUUID(),
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      width: Number(Math.max(0.03, right - x).toFixed(4)),
      height: Number(Math.max(0.03, bottom - y).toFixed(4)),
      enabled: true,
      source: 'ai',
      confidence: Number(conf.toFixed(2)),
    };
  });

  onProgress?.(
    100,
    regions.length > 0
      ? `Detected ${regions.length} watermark region${regions.length > 1 ? 's' : ''}`
      : 'No static watermark detected — you can draw one manually'
  );

  return regions;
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
 * Exports a permanent watermark-free copy of a video using FFmpeg's delogo filter.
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
    // Clamp strictly inside [2, width-2] so FFmpeg delogo never rejects out-of-bounds boxes
    const x = Math.max(2, Math.min(info.width - 10, Math.round(r.x * info.width)));
    const y = Math.max(2, Math.min(info.height - 10, Math.round(r.y * info.height)));
    const w = Math.max(6, Math.min(info.width - x - 2, Math.round(r.width * info.width)));
    const h = Math.max(6, Math.min(info.height - y - 2, Math.round(r.height * info.height)));
    filters.push(`delogo=x=${x}:y=${y}:w=${w}:h=${h}`);
  }

  const args: string[] = ['-y', '-hide_banner', '-i', inputPath];

  if (filters.length > 0) {
    args.push('-vf', filters.join(','));
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '19',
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
