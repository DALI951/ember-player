import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getFfmpegPath } from './binaries';
import { CPU_FALLBACK_PROFILE, detectBestGpuProfile, GpuProfile } from './gpuAccel';
import { probeMedia } from './probe';
import { WatermarkRegion } from './types';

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
  regions: WatermarkRegion[],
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

      const x = Math.max(2, Math.min(info.width - 10, Math.round(r.x * info.width)));
      const y = Math.max(2, Math.min(info.height - 10, Math.round(r.y * info.height)));
      const w = Math.max(6, Math.min(info.width - x - 2, Math.round(r.width * info.width)));
      const h = Math.max(6, Math.min(info.height - y - 2, Math.round(r.height * info.height)));

      // Upgrade: if a pixel-accurate Ghost Erase PGM matte mask exists, place it onto a
      // full-frame mask and use FFmpeg `removelogo` (only inpaints thin logo strokes, NOT the whole box!)
      const pgmSrc = r.matte?.pgmMaskPath || r.maskPath;
      if (pgmSrc && fs.existsSync(pgmSrc)) {
        try {
          const fullMaskPath = path.join(tempDir, `full_mask_${i}.pgm`);
          const raw = fs.readFileSync(pgmSrc);
          // Parse binary PGM P5 header
          let off = 0;
          const tokens: string[] = [];
          while (tokens.length < 4 && off < raw.length) {
            while (off < raw.length && raw[off] <= 32) off++;
            if (raw[off] === 35) {
              while (off < raw.length && raw[off] !== 10) off++;
              continue;
            }
            const startTok = off;
            while (off < raw.length && raw[off] > 32) off++;
            tokens.push(raw.subarray(startTok, off).toString('ascii'));
          }
          if (tokens[0] === 'P5') {
            off++; // single whitespace after maxval
            const mw = parseInt(tokens[1], 10);
            const mh = parseInt(tokens[2], 10);
            const fullBuf = Buffer.alloc(info.width * info.height, 0);
            let nonZero = 0;
            for (let dy = 0; dy < h; dy++) {
              const sy = Math.min(mh - 1, Math.floor((dy / Math.max(1, h)) * mh));
              for (let dx = 0; dx < w; dx++) {
                const sx = Math.min(mw - 1, Math.floor((dx / Math.max(1, w)) * mw));
                const val = raw[off + sy * mw + sx] || 0;
                if (val >= 28) {
                  fullBuf[(y + dy) * info.width + (x + dx)] = val;
                  nonZero++;
                }
              }
            }
            if (nonZero > 16) {
              const hdr = Buffer.from(`P5\n${info.width} ${info.height}\n255\n`, 'ascii');
              fs.writeFileSync(fullMaskPath, Buffer.concat([hdr, fullBuf]));
              const escapedPath = fullMaskPath.replace(/\\/g, '/').replace(/:/g, '\\:');
              filters.push(`removelogo=filename='${escapedPath}'${enableExpr}`);
              continue;
            }
          }
        } catch {
          // fall back to delogo
        }
      }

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
 * Permanently renders a cinema-clean video on GPU using the user's selected watermark regions.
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

  const activeRegions = manualRegions.filter((r) => r.enabled);
  if (activeRegions.length === 0) {
    onProgress?.(100, 'No watermark boxes selected — skipped');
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
      activeRegions,
      (pct, msg) => {
        onProgress?.(Math.min(98, pct), msg);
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

    onProgress?.(
      100,
      `Cleaned ${activeRegions.length} watermark${activeRegions.length > 1 ? 's' : ''}!`
    );
    return { outputPath: finalOutput, detectedCount: activeRegions.length, skippedClean: false };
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
