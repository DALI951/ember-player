import { ChildProcess, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getFfmpegPath } from './binaries';
import { CPU_FALLBACK_PROFILE, detectBestGpuProfile, GpuProfile } from './gpuAccel';
import { probeMedia } from './probe';
import { WatermarkRegion } from './types';

const SAMPLE_WIDTH = 420;

export class CancelledError extends Error {
  constructor(message = 'Operation cancelled by user') {
    super(message);
    this.name = 'CancelledError';
  }
}

export interface CancelToken {
  cancelled: boolean;
  registerProcess: (proc: ChildProcess) => void;
  unregisterProcess: (proc: ChildProcess) => void;
  cancel: () => void;
}

export function createCancelToken(): CancelToken {
  const procs = new Set<ChildProcess>();
  const token: CancelToken = {
    cancelled: false,
    registerProcess(proc) {
      if (token.cancelled) {
        killProcTree(proc);
        return;
      }
      procs.add(proc);
    },
    unregisterProcess(proc) {
      procs.delete(proc);
    },
    cancel() {
      token.cancelled = true;
      for (const proc of procs) {
        killProcTree(proc);
      }
      procs.clear();
    },
  };
  return token;
}

function killProcTree(proc: ChildProcess): void {
  try {
    if (process.platform === 'win32' && proc.pid) {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    }
    proc.kill('SIGKILL');
  } catch {
    // ignore
  }
}

interface TimestampedFrame {
  time: number;
  data: Uint8Array;
}

interface SampledFramesResult {
  width: number;
  height: number;
  frames: TimestampedFrame[];
}

interface ScanZone {
  name: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

// Covers all 4 corners + top-center + side edges while strictly excluding bottom-center subtitles (x: 0.24..0.76, y: 0.75..1.0)
const SCAN_ZONES: ScanZone[] = [
  { name: 'top-left', x0: 0.0, x1: 0.32, y0: 0.0, y1: 0.25 },
  { name: 'top-right', x0: 0.68, x1: 1.0, y0: 0.0, y1: 0.25 },
  { name: 'top-center', x0: 0.30, x1: 0.70, y0: 0.0, y1: 0.16 },
  { name: 'bottom-left', x0: 0.0, x1: 0.28, y0: 0.74, y1: 1.0 },
  { name: 'bottom-right', x0: 0.72, x1: 1.0, y0: 0.74, y1: 1.0 },
  { name: 'mid-left', x0: 0.0, x1: 0.14, y0: 0.25, y1: 0.74 },
  { name: 'mid-right', x0: 0.86, x1: 1.0, y0: 0.25, y1: 0.74 },
];

export interface DetectedRegionWithMask extends WatermarkRegion {
  /** Sample-resolution full-frame binary mask (width = sampleW, height = sampleH) */
  sampleW?: number;
  sampleH?: number;
  sampleMask?: Uint8Array;
}

function runFrameExtraction(
  filePath: string,
  startSec: number,
  spanSec: number,
  fps: number,
  targetW: number,
  targetH: number,
  frameCount: number,
  hwaccel: string | null,
  skipNonKey: boolean,
  cancelToken?: CancelToken
): Promise<SampledFramesResult> {
  return new Promise((resolve, reject) => {
    if (cancelToken?.cancelled) return reject(new CancelledError());

    const frameBytes = targetW * targetH;
    const ffmpeg = getFfmpegPath();
    const args: string[] = ['-hide_banner', '-loglevel', 'error'];

    if (hwaccel) {
      args.push('-hwaccel', hwaccel);
    }
    if (skipNonKey) {
      args.push('-skip_frame', 'nokey');
    }

    args.push(
      '-ss',
      startSec.toFixed(2),
      '-t',
      spanSec.toFixed(2),
      '-i',
      filePath,
      '-vf',
      `fps=${fps.toFixed(6)},scale=${targetW}:${targetH},format=gray`,
      '-frames:v',
      String(frameCount),
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      'pipe:1'
    );

    const proc = spawn(ffmpeg, args, { windowsHide: true });
    cancelToken?.registerProcess(proc);
    const chunks: Buffer[] = [];

    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', (err) => {
      cancelToken?.unregisterProcess(proc);
      if (cancelToken?.cancelled) reject(new CancelledError());
      else reject(err);
    });
    proc.on('close', (code) => {
      cancelToken?.unregisterProcess(proc);
      if (cancelToken?.cancelled) return reject(new CancelledError());

      const all = Buffer.concat(chunks);
      const count = Math.floor(all.length / frameBytes);
      if (code !== 0 && count === 0) {
        return reject(new Error(`Frame extraction exited with code ${code}`));
      }
      const frames: TimestampedFrame[] = [];
      for (let i = 0; i < count; i++) {
        const time = startSec + i / fps;
        frames.push({
          time,
          data: new Uint8Array(all.buffer, all.byteOffset + i * frameBytes, frameBytes),
        });
      }
      resolve({ width: targetW, height: targetH, frames });
    });
  });
}

async function extractTimestampedGrayFrames(
  filePath: string,
  duration: number,
  origWidth: number,
  origHeight: number,
  frameCount: number,
  gpuProfile: GpuProfile,
  cancelToken?: CancelToken
): Promise<SampledFramesResult> {
  const targetW = SAMPLE_WIDTH;
  const targetH = Math.max(2, Math.round(((origHeight / Math.max(1, origWidth)) * targetW) / 2) * 2);

  const safeDur = Math.max(duration, 10);
  const startSec = Math.min(safeDur * 0.03, 15);
  const spanSec = Math.max(safeDur - startSec - Math.min(safeDur * 0.03, 15), 5);
  const fps = Math.max(frameCount / spanSec, 0.015);

  // 1) Fastest path: GPU hardware decode + keyframe-only skipping (10x-20x faster!)
  if (gpuProfile.hwaccel) {
    try {
      const fastGpu = await runFrameExtraction(
        filePath,
        startSec,
        spanSec,
        fps,
        targetW,
        targetH,
        frameCount,
        gpuProfile.hwaccel,
        true,
        cancelToken
      );
      if (fastGpu.frames.length >= Math.min(10, Math.floor(frameCount * 0.4))) {
        return fastGpu;
      }
    } catch (err) {
      if (err instanceof CancelledError) throw err;
    }

    // 2) Secondary GPU path: full GPU hardware decode without nokey skip
    try {
      const fullGpu = await runFrameExtraction(
        filePath,
        startSec,
        spanSec,
        fps,
        targetW,
        targetH,
        frameCount,
        gpuProfile.hwaccel,
        false,
        cancelToken
      );
      if (fullGpu.frames.length >= 6) {
        return fullGpu;
      }
    } catch (err) {
      if (err instanceof CancelledError) throw err;
    }
  }

  // 3) Fast CPU fallback (keyframe skip first, then full decode)
  try {
    const fastCpu = await runFrameExtraction(
      filePath,
      startSec,
      spanSec,
      fps,
      targetW,
      targetH,
      frameCount,
      null,
      true,
      cancelToken
    );
    if (fastCpu.frames.length >= Math.min(10, Math.floor(frameCount * 0.4))) {
      return fastCpu;
    }
  } catch (err) {
    if (err instanceof CancelledError) throw err;
  }

  return runFrameExtraction(
    filePath,
    startSec,
    spanSec,
    fps,
    targetW,
    targetH,
    frameCount,
    null,
    false,
    cancelToken
  );
}

interface ZoneComponent {
  zone: string;
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  confidence: number;
  fullMask: Uint8Array;
}

function analyzeZoneWindow(
  frames: Uint8Array[],
  width: number,
  height: number,
  zone: ScanZone,
  strictMode: boolean
): ZoneComponent[] {
  const nFrames = frames.length;
  if (nFrames < 5) return [];

  const px0 = Math.max(2, Math.floor(zone.x0 * width));
  const px1 = Math.min(width - 3, Math.ceil(zone.x1 * width));
  const py0 = Math.max(2, Math.floor(zone.y0 * height));
  const py1 = Math.min(height - 3, Math.ceil(zone.y1 * height));
  const cw = px1 - px0 + 1;
  const ch = py1 - py0 + 1;
  if (cw < 8 || ch < 8) return [];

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
        if (mag > 42) {
          edgePresence[lIdx]++;
          meanGx[lIdx] += gx;
          meanGy[lIdx] += gy;
        }
      }
    }
  }

  const minConsistent = Math.max(4, Math.ceil(nFrames * (strictMode ? 0.72 : 0.65)));
  const minGrad = strictMode ? 36 : 30;
  const maxStd = strictMode ? 48 : 54;

  const mask = new Uint8Array(size);
  let totalStrongEdgePixels = 0;

  for (let i = 0; i < size; i++) {
    if (edgePresence[i] < minConsistent) continue;
    const avgGrad = Math.hypot(meanGx[i] / nFrames, meanGy[i] / nFrames);
    const mean = sumLum[i] / nFrames;
    const stdDev = Math.sqrt(Math.max(0, sumLumSq[i] / nFrames - mean * mean));

    if (avgGrad > minGrad && stdDev < maxStd) {
      mask[i] = 1;
      totalStrongEdgePixels++;
    }
  }

  if (totalStrongEdgePixels < 16) return [];

  const dilated = dilateMask(mask, cw, ch, 4);
  const visited = new Uint8Array(size);
  const queue = new Int32Array(size);

  const components: ZoneComponent[] = [];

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
      const compPixels: number[] = [];

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % cw;
        const cy = (cur - cx) / cw;
        if (mask[cur]) {
          rawCount++;
          compPixels.push(cur);
        }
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

      if (rawCount < 16) continue;
      if (normW < 0.02 || normH < 0.016) continue;
      if (normW > 0.30 || normH > 0.22) continue;
      if (normW > 0.16 && normH < 0.02) continue;

      const density = rawCount / Math.max(1, bw * bh);
      if (density < 0.045) continue;

      const score = rawCount * Math.min(1.7, 0.6 + density * 4.2);
      if (score < (strictMode ? 36 : 28)) continue;

      const padX = 0.008;
      const padY = 0.010;
      const x = Math.max(0.002, (px0 + minX) / width - padX);
      const y = Math.max(0.002, (py0 + minY) / height - padY);
      const right = Math.min(0.998, (px0 + maxX) / width + padX);
      const bottom = Math.min(0.998, (py0 + maxY) / height + padY);

      const centerX = (x + right) / 2;
      const centerY = (y + bottom) / 2;
      if (centerY > 0.74 && centerX > 0.24 && centerX < 0.76) {
        continue;
      }

      const localCompMask = new Uint8Array(size);
      for (const idx of compPixels) localCompMask[idx] = 1;
      const closed = erodeMask(dilateMask(localCompMask, cw, ch, 2), cw, ch, 1);

      const fullMask = new Uint8Array(width * height);
      for (let cy = Math.max(0, minY - 3); cy <= Math.min(ch - 1, maxY + 3); cy++) {
        const dstRow = (py0 + cy) * width;
        const srcRow = cy * cw;
        for (let cx = Math.max(0, minX - 3); cx <= Math.min(cw - 1, maxX + 3); cx++) {
          if (closed[srcRow + cx]) {
            fullMask[dstRow + (px0 + cx)] = 1;
          }
        }
      }

      const confidence = Math.min(0.99, Math.max(0.65, score / 160));
      components.push({
        zone: zone.name,
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        width: Number(Math.max(0.025, right - x).toFixed(4)),
        height: Number(Math.max(0.022, bottom - y).toFixed(4)),
        score,
        confidence: Number(confidence.toFixed(2)),
        fullMask,
      });
    }
  }

  return components.sort((a, b) => b.score - a.score);
}

function boxIoU(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  const inter = (x1 - x0) * (y1 - y0);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function boxesOverlapOrNear(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  if (boxIoU(a, b) >= 0.25) return true;
  const cxA = a.x + a.width / 2;
  const cyA = a.y + a.height / 2;
  const cxB = b.x + b.width / 2;
  const cyB = b.y + b.height / 2;
  return Math.abs(cxA - cxB) < 0.045 && Math.abs(cyA - cyB) < 0.045;
}

/**
 * GPU-accelerated per-episode temporal multi-watermark detector.
 */
export async function detectEpisodeWatermarks(
  filePath: string,
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<DetectedRegionWithMask[]> {
  if (cancelToken?.cancelled) throw new CancelledError();

  const gpu = await detectBestGpuProfile();
  if (cancelToken?.cancelled) throw new CancelledError();

  onProgress?.(8, `Probing episode (${gpu.isGpu ? `GPU: ${gpu.label}` : 'CPU'})...`);
  const info = await probeMedia(filePath);
  if (cancelToken?.cancelled) throw new CancelledError();

  const duration = Math.max(info.duration, 10);
  const targetFrames = duration < 180 ? 28 : 48;
  onProgress?.(
    20,
    `GPU sampling ${targetFrames} frames [${gpu.label}]...`
  );

  const sampled = await extractTimestampedGrayFrames(
    filePath,
    duration,
    info.width,
    info.height,
    targetFrames,
    gpu,
    cancelToken
  );

  if (cancelToken?.cancelled) throw new CancelledError();

  if (sampled.frames.length < 6) {
    onProgress?.(100, 'Not enough frames to detect watermarks');
    return [];
  }

  const { width: sw, height: sh, frames } = sampled;
  const allRawFrames = frames.map((f) => f.data);

  onProgress?.(58, 'Analyzing static & moving watermarks across timeline...');

  const globalDetections: ZoneComponent[] = [];
  for (const zone of SCAN_ZONES) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const hits = analyzeZoneWindow(allRawFrames, sw, sh, zone, false);
    globalDetections.push(...hits);
  }

  const dedupedGlobal: ZoneComponent[] = [];
  for (const cand of globalDetections.sort((a, b) => b.score - a.score)) {
    const existing = dedupedGlobal.find((g) => boxesOverlapOrNear(g, cand));
    if (existing) {
      const x0 = Math.min(existing.x, cand.x);
      const y0 = Math.min(existing.y, cand.y);
      const x1 = Math.max(existing.x + existing.width, cand.x + cand.width);
      const y1 = Math.max(existing.y + existing.height, cand.y + cand.height);
      existing.x = Number(x0.toFixed(4));
      existing.y = Number(y0.toFixed(4));
      existing.width = Number((x1 - x0).toFixed(4));
      existing.height = Number((y1 - y0).toFixed(4));
      for (let i = 0; i < existing.fullMask.length; i++) {
        if (cand.fullMask[i]) existing.fullMask[i] = 1;
      }
    } else {
      dedupedGlobal.push(cand);
    }
  }

  const winSize = Math.max(6, Math.min(10, Math.floor(frames.length / 4)));
  const stepSize = Math.max(3, Math.floor(winSize / 2));

  interface TimedTrack {
    x: number;
    y: number;
    width: number;
    height: number;
    startTime: number;
    endTime: number;
    score: number;
    confidence: number;
    windowCount: number;
    lastWindowIdx: number;
    fullMask: Uint8Array;
  }

  const activeTracks: TimedTrack[] = [];
  let totalWindows = 0;

  for (let startIdx = 0; startIdx + winSize <= frames.length; startIdx += stepSize) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const winIdx = totalWindows++;
    const slice = frames.slice(startIdx, startIdx + winSize);
    const winRaw = slice.map((f) => f.data);
    const winStart = slice[0].time;
    const winEnd = slice[slice.length - 1].time;

    for (const zone of SCAN_ZONES) {
      const hits = analyzeZoneWindow(winRaw, sw, sh, zone, true);
      for (const hit of hits) {
        if (dedupedGlobal.some((g) => boxesOverlapOrNear(g, hit))) continue;
        if (hit.score < 48) continue;

        const match = activeTracks.find(
          (t) => t.lastWindowIdx >= winIdx - 2 && boxesOverlapOrNear(t, hit)
        );
        if (match) {
          const x0 = Math.min(match.x, hit.x);
          const y0 = Math.min(match.y, hit.y);
          const x1 = Math.max(match.x + match.width, hit.x + hit.width);
          const y1 = Math.max(match.y + match.height, hit.y + hit.height);
          match.x = Number(x0.toFixed(4));
          match.y = Number(y0.toFixed(4));
          match.width = Number((x1 - x0).toFixed(4));
          match.height = Number((y1 - y0).toFixed(4));
          match.endTime = Math.max(match.endTime, winEnd);
          match.score = Math.max(match.score, hit.score);
          match.confidence = Math.max(match.confidence, hit.confidence);
          match.windowCount++;
          match.lastWindowIdx = winIdx;
          for (let i = 0; i < match.fullMask.length; i++) {
            if (hit.fullMask[i]) match.fullMask[i] = 1;
          }
        } else {
          activeTracks.push({
            x: hit.x,
            y: hit.y,
            width: hit.width,
            height: hit.height,
            startTime: winStart,
            endTime: winEnd,
            score: hit.score,
            confidence: hit.confidence,
            windowCount: 1,
            lastWindowIdx: winIdx,
            fullMask: new Uint8Array(hit.fullMask),
          });
        }
      }
    }
  }

  const results: DetectedRegionWithMask[] = [];

  for (const g of dedupedGlobal.slice(0, 6)) {
    results.push({
      id: crypto.randomUUID(),
      x: g.x,
      y: g.y,
      width: g.width,
      height: g.height,
      enabled: true,
      source: 'ai',
      confidence: g.confidence,
      sampleW: sw,
      sampleH: sh,
      sampleMask: g.fullMask,
    });
  }

  const padSec = totalWindows > 0 ? Math.max(3, (duration / Math.max(1, targetFrames)) * 1.5) : 3;
  for (const t of activeTracks.sort((a, b) => b.score - a.score).slice(0, 8)) {
    const isNearlyFull = totalWindows > 0 && t.windowCount / totalWindows >= 0.78;
    results.push({
      id: crypto.randomUUID(),
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      enabled: true,
      source: 'ai',
      confidence: t.confidence,
      startTime: isNearlyFull ? undefined : Number(Math.max(0, t.startTime - padSec).toFixed(1)),
      endTime: isNearlyFull ? undefined : Number(Math.min(duration, t.endTime + padSec).toFixed(1)),
      sampleW: sw,
      sampleH: sh,
      sampleMask: t.fullMask,
    });
  }

  onProgress?.(
    100,
    results.length > 0
      ? `Detected ${results.length} watermark${results.length > 1 ? 's' : ''} (${
          results.filter((r) => r.startTime !== undefined).length
        } moving)`
      : 'No watermark detected — episode looks clean!'
  );

  return results;
}

export async function detectWatermarks(
  filePaths: string[],
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<WatermarkRegion[]> {
  const target = filePaths[0];
  if (!target) return [];
  const detected = await detectEpisodeWatermarks(target, onProgress, cancelToken);
  return detected.map(({ sampleMask: _m, sampleW: _w, sampleH: _h, ...region }) => region);
}

function writePgmMaskForRegion(
  region: DetectedRegionWithMask,
  videoW: number,
  videoH: number,
  outPath: string
): boolean {
  const pixels = new Uint8Array(videoW * videoH);
  let whiteCount = 0;

  if (region.sampleMask && region.sampleW && region.sampleH) {
    const sw = region.sampleW;
    const sh = region.sampleH;
    const scaleX = sw / videoW;
    const scaleY = sh / videoH;

    const x0 = Math.max(1, Math.floor(region.x * videoW));
    const y0 = Math.max(1, Math.floor(region.y * videoH));
    const x1 = Math.min(videoW - 2, Math.ceil((region.x + region.width) * videoW));
    const y1 = Math.min(videoH - 2, Math.ceil((region.y + region.height) * videoH));

    const expandedSample = dilateMask(region.sampleMask, sw, sh, 1);

    for (let y = y0; y <= y1; y++) {
      const sy = Math.min(sh - 1, Math.floor(y * scaleY));
      const dstRow = y * videoW;
      const srcRow = sy * sw;
      for (let x = x0; x <= x1; x++) {
        const sx = Math.min(sw - 1, Math.floor(x * scaleX));
        if (expandedSample[srcRow + sx]) {
          pixels[dstRow + x] = 255;
          whiteCount++;
        }
      }
    }
  } else {
    const x0 = Math.max(2, Math.floor(region.x * videoW));
    const y0 = Math.max(2, Math.floor(region.y * videoH));
    const x1 = Math.min(videoW - 3, Math.ceil((region.x + region.width) * videoW));
    const y1 = Math.min(videoH - 3, Math.ceil((region.y + region.height) * videoH));
    for (let y = y0; y <= y1; y++) {
      const row = y * videoW;
      for (let x = x0; x <= x1; x++) {
        pixels[row + x] = 255;
        whiteCount++;
      }
    }
  }

  if (whiteCount < 10) return false;

  const header = Buffer.from(`P5\n${videoW} ${videoH}\n255\n`, 'ascii');
  fs.writeFileSync(outPath, Buffer.concat([header, Buffer.from(pixels)]));
  return true;
}

function escapeFfmpegPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function runFfmpegEncode(
  inputPath: string,
  outputPath: string,
  filters: string[],
  duration: number,
  profile: GpuProfile,
  useHwDecode: boolean,
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (cancelToken?.cancelled) return reject(new CancelledError());

    const ffmpeg = getFfmpegPath();
    const args: string[] = ['-y', '-hide_banner'];

    if (useHwDecode && profile.hwaccel) {
      args.push('-hwaccel', profile.hwaccel);
    }

    args.push('-i', inputPath);
    args.push('-map', '0:v:0', '-map', '0:a?', '-map', '0:s?');

    if (filters.length > 0) {
      args.push('-vf', `${filters.join(',')},unsharp=3:3:0.22:3:3:0.0`);
    }

    const ext = path.extname(outputPath).toLowerCase();
    args.push(
      ...profile.encoderArgs,
      '-c:a',
      'copy',
      '-c:s',
      ext === '.mp4' ? 'mov_text' : 'copy',
      '-progress',
      'pipe:1',
      '-nostats',
      outputPath
    );

    const accelTag = profile.isGpu ? `GPU: ${profile.label}` : 'CPU';
    onProgress?.(2, `Cinema cleaning [${accelTag}]...`);

    const proc = spawn(ffmpeg, args, { windowsHide: true });
    cancelToken?.registerProcess(proc);
    let stderr = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      const match = text.match(/out_time_us=(\d+)/);
      if (match && duration > 0) {
        const secs = parseInt(match[1], 10) / 1_000_000;
        const pct = Math.min(99, Math.max(2, Math.round((secs / duration) * 100)));
        onProgress?.(pct, `Cinema cleaning [${accelTag}] (${pct}%)...`);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on('error', (err) => {
      cancelToken?.unregisterProcess(proc);
      if (cancelToken?.cancelled) reject(new CancelledError());
      else reject(err);
    });

    proc.on('close', (code) => {
      cancelToken?.unregisterProcess(proc);
      if (cancelToken?.cancelled) {
        return reject(new CancelledError());
      }
      if (code === 0) {
        onProgress?.(100, `Cinema clean complete [${accelTag}]!`);
        resolve();
      } else {
        reject(new Error(`FFmpeg (${profile.encoder}) failed (code ${code}): ${stderr.slice(-350)}`));
      }
    });
  });
}

/**
 * GPU-accelerated Cinema-grade permanent watermark removal for a single video file.
 * Uses NVIDIA NVENC / AMD AMF / Intel QSV / Windows MF GPU encoding & hardware decoding,
 * with seamless automatic fallback if a specific video codec isn't supported by HW decode.
 */
export async function exportCleanVideo(
  inputPath: string,
  outputPath: string,
  regions: DetectedRegionWithMask[],
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<void> {
  if (cancelToken?.cancelled) throw new CancelledError();

  const activeRegions = regions.filter((r) => r.enabled);
  const info = await probeMedia(inputPath);
  const gpu = await detectBestGpuProfile();
  if (cancelToken?.cancelled) throw new CancelledError();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-wm-'));
  const filters: string[] = [];

  try {
    for (let i = 0; i < activeRegions.length; i++) {
      const r = activeRegions[i];
      const hasTiming =
        typeof r.startTime === 'number' &&
        typeof r.endTime === 'number' &&
        r.endTime > r.startTime;
      const enableExpr = hasTiming
        ? `:enable='between(t,${r.startTime!.toFixed(2)},${r.endTime!.toFixed(2)})'`
        : '';

      if (r.sampleMask && r.sampleW && r.sampleH) {
        const maskFile = path.join(tempDir, `mask_${i}.pgm`);
        const ok = writePgmMaskForRegion(r, info.width, info.height, maskFile);
        if (ok) {
          filters.push(`removelogo=filename='${escapeFfmpegPath(maskFile)}'${enableExpr}`);
          continue;
        }
      }

      const x = Math.max(2, Math.min(info.width - 10, Math.round(r.x * info.width)));
      const y = Math.max(2, Math.min(info.height - 10, Math.round(r.y * info.height)));
      const w = Math.max(6, Math.min(info.width - x - 2, Math.round(r.width * info.width)));
      const h = Math.max(6, Math.min(info.height - y - 2, Math.round(r.height * info.height)));
      filters.push(`delogo=x=${x}:y=${y}:w=${w}:h=${h}${enableExpr}`);
    }

    if (gpu.isGpu) {
      // 1) Try full GPU pipeline (GPU decode + GPU encode)
      try {
        await runFfmpegEncode(
          inputPath,
          outputPath,
          filters,
          info.duration,
          gpu,
          true,
          onProgress,
          cancelToken
        );
        return;
      } catch (err) {
        if (err instanceof CancelledError) throw err;
        console.warn('GPU decode+encode failed, retrying with software decode + GPU encode:', err);
      }

      // 2) Try software decode + GPU encode (handles 10-bit Hi10P anime while still encoding on GPU!)
      try {
        await runFfmpegEncode(
          inputPath,
          outputPath,
          filters,
          info.duration,
          gpu,
          false,
          onProgress,
          cancelToken
        );
        return;
      } catch (err) {
        if (err instanceof CancelledError) throw err;
        console.warn('GPU encode failed, falling back to CPU x264:', err);
      }
    }

    // 3) Final safety fallback: CPU libx264
    await runFfmpegEncode(
      inputPath,
      outputPath,
      filters,
      info.duration,
      CPU_FALLBACK_PROFILE,
      false,
      onProgress,
      cancelToken
    );
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

/**
 * Auto-detects per-episode watermarks on GPU + permanently renders a cinema-clean video on GPU.
 * Supports instant cancellation via `cancelToken` and safely cleans up temp files on stop.
 */
export async function cinemaCleanEpisodeFile(options: {
  inputPath: string;
  manualRegions?: WatermarkRegion[];
  replaceOriginal: boolean;
  onProgress?: (pct: number, msg: string) => void;
  cancelToken?: CancelToken;
}): Promise<{ outputPath: string; detectedCount: number; skippedClean: boolean }> {
  const { inputPath, manualRegions = [], replaceOriginal, onProgress, cancelToken } = options;

  if (cancelToken?.cancelled) throw new CancelledError();

  const detected = await detectEpisodeWatermarks(
    inputPath,
    (pct, msg) => {
      onProgress?.(Math.round(pct * 0.25), msg);
    },
    cancelToken
  );

  if (cancelToken?.cancelled) throw new CancelledError();

  const enabledManual = manualRegions.filter((r) => r.enabled);
  const combined: DetectedRegionWithMask[] = [...detected];

  for (const m of enabledManual) {
    if (!combined.some((d) => boxesOverlapOrNear(d, m))) {
      combined.push(m);
    }
  }

  if (combined.length === 0) {
    onProgress?.(100, 'Video is already clean — no watermarks found');
    return { outputPath: inputPath, detectedCount: 0, skippedClean: true };
  }

  const dir = path.dirname(inputPath);
  const ext = path.extname(inputPath) || '.mp4';
  const base = path.basename(inputPath, ext);
  const outExt = ext.toLowerCase() === '.mkv' || ext.toLowerCase() === '.mp4' ? ext : '.mp4';
  const tempOutput = path.join(dir, `.${base}.ember_clean_${Date.now()}${outExt}`);
  const finalOutput = replaceOriginal
    ? path.join(dir, `${base}${outExt}`)
    : path.join(dir, `${base}_clean${outExt}`);

  try {
    await exportCleanVideo(
      inputPath,
      tempOutput,
      combined,
      (pct, msg) => {
        onProgress?.(25 + Math.round(pct * 0.72), msg);
      },
      cancelToken
    );

    if (cancelToken?.cancelled) throw new CancelledError();

    if (replaceOriginal) {
      const backupPath = `${inputPath}.ember_bak`;
      if (fs.existsSync(backupPath)) {
        try {
          fs.unlinkSync(backupPath);
        } catch {
          // ignore
        }
      }
      fs.renameSync(inputPath, backupPath);
      try {
        fs.renameSync(tempOutput, finalOutput);
        try {
          fs.unlinkSync(backupPath);
        } catch {
          // ignore
        }
      } catch (swapErr) {
        if (fs.existsSync(backupPath) && !fs.existsSync(inputPath)) {
          fs.renameSync(backupPath, inputPath);
        }
        throw swapErr;
      }
    } else {
      if (fs.existsSync(finalOutput)) {
        fs.unlinkSync(finalOutput);
      }
      fs.renameSync(tempOutput, finalOutput);
    }

    onProgress?.(100, `Cleaned ${combined.length} watermark${combined.length > 1 ? 's' : ''}!`);
    return { outputPath: finalOutput, detectedCount: combined.length, skippedClean: false };
  } catch (err) {
    if (fs.existsSync(tempOutput)) {
      try {
        fs.unlinkSync(tempOutput);
      } catch {
        // ignore
      }
    }
    throw err;
  }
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

function erodeMask(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!src[y * width + x]) continue;
      let allSet = true;
      for (let dy = -radius; dy <= radius && allSet; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) {
          allSet = false;
          break;
        }
        const row = ny * width;
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width || !src[row + nx]) {
            allSet = false;
            break;
          }
        }
      }
      if (allSet) out[y * width + x] = 1;
    }
  }
  return out;
}
