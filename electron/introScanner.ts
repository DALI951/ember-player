import { ChildProcess, spawn } from 'child_process';
import os from 'os';
import { getFfmpegPath, getFfprobePath } from './binaries';
import { probeMedia } from './probe';
import {
  Episode,
  IntroBlueprintInfo,
  IntroEpisodeScanStatus,
  IntroScanDetails,
  IntroSegment,
} from './types';
import { CancelToken, CancelledError } from './watermarkDetector';

const SAMPLE_RATE = 8000; // 8 kHz mono: captures 80Hz–3800Hz melody, vocals & percussion
const FFT_SIZE = 2048; // 256ms window
const HOP_SIZE = 800; // 100ms hop (10 fps fine resolution -> ±50ms worst-case shift, 80.5% overlap)
const FINE_FPS = SAMPLE_RATE / HOP_SIZE; // 10 fps
const COARSE_STRIDE = 5; // 0.5s coarse step (2 fps)
const COARSE_WINDOW = 10; // 1.0s pooled coarse window (75% overlap at worst-case shift)
const COARSE_FPS = FINE_FPS / COARSE_STRIDE; // 2 fps
const NUM_BANDS = 24;

const MIN_INTRO_SECONDS = 22;
const MIN_RESCUE_SECONDS = 18;
const MAX_INTRO_SECONDS = 165;
const MAX_GAP_SECONDS = 5.0;

const BLUEPRINT_LOCK_THRESHOLD = 5; // Once found in 5+ episodes, lock blueprint in Fast Mode
const SEED_BATCH_SIZE = 6; // Initial batch to quickly build the first blueprint
const STREAM_BATCH_SIZE = 3; // Rolling parallel extraction batch size
const MAX_UNMATCHED_POOL = 14; // Cap retained fingerprints so memory stays tiny
const EXTRACT_TIMEOUT_MS = 25000; // Hard per-episode ffmpeg timeout so broken files never hang
const CHAPTER_TIMEOUT_MS = 8000; // Hard per-episode ffprobe chapter timeout

// Precompute Hann window
const HANN = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

// Precompute 24 mel-spaced frequency bin edges covering 80 Hz .. 3800 Hz
const BAND_EDGES = (() => {
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const invMel = (m: number) => 700 * (Math.pow(10, m / 2595) - 1);
  const half = FFT_SIZE / 2;
  const minMel = mel(80);
  const maxMel = mel(3800);
  const edges = new Int32Array(NUM_BANDS + 1);
  for (let b = 0; b <= NUM_BANDS; b++) {
    const freq = invMel(minMel + (b / NUM_BANDS) * (maxMel - minMel));
    let bin = Math.round((freq * FFT_SIZE) / SAMPLE_RATE);
    if (b > 0) {
      bin = Math.max(edges[b - 1] + 1, bin);
    }
    edges[b] = Math.min(half - 1, Math.max(1, bin));
  }
  return edges;
})();

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function killProcessSafe(proc: ChildProcess): void {
  try {
    if (process.platform === 'win32' && proc.pid) {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    }
    proc.kill('SIGKILL');
  } catch {
    // ignore
  }
}

export interface AudioFingerprint {
  fineFrames: number;
  fineVectors: Float32Array; // flat [fineFrames * NUM_BANDS]
  fineActive: Uint8Array;
  fineFlux: Float32Array;
  coarseFrames: number;
  coarseVectors: Float32Array; // flat [coarseFrames * NUM_BANDS]
  coarseActive: Uint8Array;
  /** Absolute timeline offset in seconds (0 for intro; epDuration - tailLen for outro) */
  offsetSec?: number;
}

interface BackgroundStats {
  mean: number;
  std: number;
  coarseMean: number;
}

interface PairMatch {
  startA: number;
  endA: number;
  startB: number;
  endB: number;
  avgSim: number;
  snrMargin: number;
  hitRatio: number;
  avgFlux: number;
  score: number;
}

interface TemplateMatch {
  start: number;
  end: number;
  avgSim: number;
  snrMargin: number;
  hitRatio: number;
  score: number;
}

interface SeasonBucket {
  name: string;
  episodes: Episode[];
}

export interface IntroScanSummary {
  intros: Record<string, IntroSegment | undefined>;
  seasonsScanned: number;
  distinctIntrosFound: number;
  episodesDetected: number;
  totalEpisodes: number;
  details: IntroScanDetails;
}

export interface ScanSeriesOptions {
  seriesId?: string;
  seriesTitle?: string;
  scanKind?: 'intro' | 'outro';
  scopeSeason?: string;
  /** Optional mutable map populated incrementally as segments are found (preserved even if cancelled) */
  partialIntros?: Record<string, IntroSegment | undefined>;
}

/**
 * Extracts mono 8 kHz PCM audio for either the first `maxSeconds` (intro) or the
 * last `maxSeconds` via `-sseof` (outro).
 * - Drains stderr so Windows OS pipe buffers can NEVER deadlock.
 * - Enforces a hard per-file timeout and max byte cap so corrupt streams never hang.
 */
function extractAudioPcm(
  filePath: string,
  maxSeconds: number,
  cancelToken?: CancelToken,
  fromTail = false
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    if (cancelToken?.cancelled) return reject(new CancelledError());
    const ffmpeg = getFfmpegPath();
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      ...(fromTail ? ['-sseof', `-${maxSeconds}`] : []),
      '-i',
      filePath,
      ...(fromTail ? [] : ['-t', String(maxSeconds)]),
      '-map',
      '0:a:0?',
      '-vn',
      '-sn',
      '-dn',
      '-ac',
      '1',
      '-ar',
      String(SAMPLE_RATE),
      '-f',
      's16le',
      'pipe:1',
    ];

    const proc = spawn(ffmpeg, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    cancelToken?.registerProcess(proc);

    const maxBytes = (maxSeconds + 15) * SAMPLE_RATE * 2;
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let stderrTail = '';
    let settled = false;

    const finish = (err: Error | null, data?: Float32Array) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cancelToken?.unregisterProcess(proc);
      if (err) reject(err);
      else resolve(data || new Float32Array(0));
    };

    const timer = setTimeout(() => {
      killProcessSafe(proc);
      finish(new Error('Audio extraction timed out (slow or corrupt file)'));
    }, EXTRACT_TIMEOUT_MS);

    proc.stdout?.on('data', (c: Buffer) => {
      if (settled) return;
      totalBytes += c.length;
      if (totalBytes <= maxBytes) {
        chunks.push(c);
      } else {
        // Safety cap reached; stop ffmpeg cleanly
        killProcessSafe(proc);
      }
    });

    // Always drain stderr so the OS pipe buffer can never fill and hang ffmpeg
    proc.stderr?.on('data', (c: Buffer) => {
      if (stderrTail.length < 400) {
        stderrTail += c.toString('utf-8').slice(0, 400 - stderrTail.length);
      }
    });

    proc.on('error', (err) => {
      finish(err);
    });

    proc.on('close', (code) => {
      if (cancelToken?.cancelled) return finish(new CancelledError());
      if (chunks.length === 0) {
        const reason = stderrTail.trim() || `No audio stream decoded (exit ${code})`;
        return finish(new Error(reason));
      }
      const buf = Buffer.concat(chunks);
      const samples = Math.floor(buf.length / 2);
      const out = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        out[i] = buf.readInt16LE(i * 2) / 32768;
      }
      finish(null, out);
    });
  });
}

const INTRO_CHAPTER_PATTERNS = [
  /^(?:op|opening)(?:\s*#?\d+)?$/i,
  /^opening\s*(?:theme|song|credits|sequence|title|animation|movie)(?:\s*#?\d+)?$/i,
  /^intro(?:duction)?(?:\s*(?:sequence|credits|theme|song))?$/i,
  /^(?:main\s*)?title\s*(?:sequence|credits)?$/i,
  /^theme\s*song$/i,
];

const OUTRO_CHAPTER_PATTERNS = [
  /^(?:ed|ending|outro|closing)(?:\s*#?\d+)?$/i,
  /^(?:ending|closing|end)\s*(?:theme|song|credits|sequence|title|animation|movie)(?:\s*#?\d+)?$/i,
  /^(?:end\s*)?credits$/i,
];

function isIntroChapterTitle(rawTitle: string): boolean {
  const cleaned = rawTitle
    .replace(/[\[\]()]/g, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 40) return false;
  return INTRO_CHAPTER_PATTERNS.some((re) => re.test(cleaned));
}

function isOutroChapterTitle(rawTitle: string): boolean {
  const cleaned = rawTitle
    .replace(/[\[\]()]/g, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 40) return false;
  return OUTRO_CHAPTER_PATTERNS.some((re) => re.test(cleaned));
}

function probeSegmentChapter(
  filePath: string,
  maxSeconds: number,
  scanKind: 'intro' | 'outro',
  episodeDuration = 0,
  cancelToken?: CancelToken
): Promise<IntroSegment | undefined> {
  return new Promise((resolve) => {
    if (cancelToken?.cancelled) return resolve(undefined);
    const ffprobe = getFfprobePath();
    const args = ['-v', 'quiet', '-print_format', 'json', '-show_chapters', filePath];
    const proc = spawn(ffprobe, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    cancelToken?.registerProcess(proc);

    let stdout = '';
    let settled = false;
    const finish = (seg?: IntroSegment) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cancelToken?.unregisterProcess(proc);
      resolve(seg);
    };

    const timer = setTimeout(() => {
      killProcessSafe(proc);
      finish(undefined);
    }, CHAPTER_TIMEOUT_MS);

    proc.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.on('error', () => finish(undefined));
    proc.on('close', (code) => {
      if (cancelToken?.cancelled || code !== 0 || !stdout.trim()) {
        return finish(undefined);
      }
      try {
        const parsed = JSON.parse(stdout);
        const chapters: any[] = Array.isArray(parsed?.chapters) ? parsed.chapters : [];
        for (const ch of chapters) {
          const title = String(ch?.tags?.title || ch?.tags?.TITLE || '').trim();
          const matchedTitle =
            scanKind === 'outro' ? isOutroChapterTitle(title) : isIntroChapterTitle(title);
          if (!matchedTitle) continue;
          const start = parseFloat(ch.start_time);
          const end = parseFloat(ch.end_time);
          if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
          const dur = end - start;
          if (dur < 15 || dur > 200) continue;
          if (scanKind === 'intro' && start >= 0 && start < maxSeconds) {
            return finish({
              start: Math.round(start * 10) / 10,
              end: Math.round(end * 10) / 10,
              confidence: 0.9,
              source: 'auto',
              label: 'Chapter',
            });
          }
          if (scanKind === 'outro') {
            const minOutroStart =
              episodeDuration > maxSeconds + 60 ? episodeDuration - maxSeconds - 60 : 0;
            if (start >= minOutroStart) {
              return finish({
                start: Math.round(start * 10) / 10,
                end: Math.round(end * 10) / 10,
                confidence: 0.9,
                source: 'auto',
                label: 'Chapter',
              });
            }
          }
        }
      } catch {
        // ignore parse errors
      }
      finish(undefined);
    });
  });
}

function fft(real: Float32Array, imag: Float32Array): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wStepR = Math.cos(ang);
    const wStepI = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < half; j++) {
        const uR = real[i + j];
        const uI = imag[i + j];
        const vR = real[i + j + half] * wr - imag[i + j + half] * wi;
        const vI = real[i + j + half] * wi + imag[i + j + half] * wr;
        real[i + j] = uR + vR;
        imag[i + j] = uI + vI;
        real[i + j + half] = uR - vR;
        imag[i + j + half] = uI - vI;
        const nextWr = wr * wStepR - wi * wStepI;
        wi = wr * wStepI + wi * wStepR;
        wr = nextWr;
      }
    }
  }
}

/**
 * Computes volume-invariant, CMN-whitened 24-band mel-spectral fingerprints at 10 fps
 * plus pooled 2 fps coarse vectors for ultra-fast full-window diagonal search.
 */
export function computeFingerprint(pcm: Float32Array): AudioFingerprint {
  const fineFrames =
    pcm.length >= FFT_SIZE ? Math.floor((pcm.length - FFT_SIZE) / HOP_SIZE) + 1 : 0;

  if (fineFrames === 0) {
    return {
      fineFrames: 0,
      fineVectors: new Float32Array(0),
      fineActive: new Uint8Array(0),
      fineFlux: new Float32Array(0),
      coarseFrames: 0,
      coarseVectors: new Float32Array(0),
      coarseActive: new Uint8Array(0),
    };
  }

  const rawBands = new Float32Array(fineFrames * NUM_BANDS);
  const rmsArr = new Float32Array(fineFrames);
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);

  for (let t = 0; t < fineFrames; t++) {
    const offset = t * HOP_SIZE;
    let rmsSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = pcm[offset + i];
      rmsSq += s * s;
      real[i] = s * HANN[i];
      imag[i] = 0;
    }
    rmsArr[t] = Math.sqrt(rmsSq / FFT_SIZE);

    fft(real, imag);

    const base = t * NUM_BANDS;
    for (let b = 0; b < NUM_BANDS; b++) {
      const startBin = BAND_EDGES[b];
      const endBin = BAND_EDGES[b + 1];
      let energy = 0;
      for (let k = startBin; k < endBin; k++) {
        energy += real[k] * real[k] + imag[k] * imag[k];
      }
      const meanPower = energy / Math.max(1, endBin - startBin);
      rawBands[base + b] = Math.log(meanPower + 1e-7);
    }
  }

  // Adaptive non-silence threshold so quietly mastered tracks aren't falsely marked silent
  const sampledRms: number[] = [];
  const sampleStep = Math.max(1, Math.floor(fineFrames / 300));
  for (let t = 0; t < fineFrames; t += sampleStep) {
    if (rmsArr[t] > 0.0005) sampledRms.push(rmsArr[t]);
  }
  sampledRms.sort((a, b) => a - b);
  const p60Rms =
    sampledRms.length > 0 ? sampledRms[Math.floor(sampledRms.length * 0.6)] : 0.03;
  const activeThreshold = Math.max(0.002, Math.min(0.012, p60Rms * 0.08));

  const fineActive = new Uint8Array(fineFrames);
  let activeTotal = 0;
  for (let t = 0; t < fineFrames; t++) {
    if (rmsArr[t] > activeThreshold) {
      fineActive[t] = 1;
      activeTotal++;
    }
  }

  // Cepstral/Spectral Mean Normalization (CMN) across active frames
  const bandMean = new Float32Array(NUM_BANDS);
  const useOnlyActive = activeTotal >= 20;
  const denom = useOnlyActive ? activeTotal : fineFrames;
  for (let t = 0; t < fineFrames; t++) {
    if (useOnlyActive && !fineActive[t]) continue;
    const base = t * NUM_BANDS;
    for (let b = 0; b < NUM_BANDS; b++) {
      bandMean[b] += rawBands[base + b];
    }
  }
  for (let b = 0; b < NUM_BANDS; b++) {
    bandMean[b] /= Math.max(1, denom);
  }

  const fineVectors = new Float32Array(fineFrames * NUM_BANDS);
  for (let t = 0; t < fineFrames; t++) {
    const base = t * NUM_BANDS;
    let frameMean = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const v = rawBands[base + b] - bandMean[b];
      fineVectors[base + b] = v;
      frameMean += v;
    }
    frameMean /= NUM_BANDS;

    let normSq = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const v = fineVectors[base + b] - frameMean;
      fineVectors[base + b] = v;
      normSq += v * v;
    }
    const norm = Math.sqrt(normSq);
    if (norm > 1e-6) {
      const inv = 1 / norm;
      for (let b = 0; b < NUM_BANDS; b++) {
        fineVectors[base + b] *= inv;
      }
    } else {
      for (let b = 0; b < NUM_BANDS; b++) {
        fineVectors[base + b] = 0;
      }
    }
  }

  // Temporal spectral flux (L2 distance over 200ms)
  const fineFlux = new Float32Array(fineFrames);
  for (let t = 2; t < fineFrames; t++) {
    const b1 = t * NUM_BANDS;
    const b0 = (t - 2) * NUM_BANDS;
    let distSq = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const d = fineVectors[b1 + b] - fineVectors[b0 + b];
      distSq += d * d;
    }
    fineFlux[t] = Math.sqrt(distSq);
  }

  // Build 2 fps coarse vectors (1.0s overlapping windows stepped every 0.5s)
  const coarseFrames =
    fineFrames >= COARSE_WINDOW
      ? Math.floor((fineFrames - COARSE_WINDOW) / COARSE_STRIDE) + 1
      : 0;
  const coarseVectors = new Float32Array(coarseFrames * NUM_BANDS);
  const coarseActive = new Uint8Array(coarseFrames);

  for (let c = 0; c < coarseFrames; c++) {
    const startT = c * COARSE_STRIDE;
    const endT = Math.min(fineFrames, startT + COARSE_WINDOW);
    const cBase = c * NUM_BANDS;
    let act = 0;
    for (let t = startT; t < endT; t++) {
      if (!fineActive[t]) continue;
      act++;
      const fBase = t * NUM_BANDS;
      for (let b = 0; b < NUM_BANDS; b++) {
        coarseVectors[cBase + b] += fineVectors[fBase + b];
      }
    }
    if (act >= 4) {
      coarseActive[c] = 1;
      let mean = 0;
      for (let b = 0; b < NUM_BANDS; b++) mean += coarseVectors[cBase + b];
      mean /= NUM_BANDS;
      let normSq = 0;
      for (let b = 0; b < NUM_BANDS; b++) {
        const v = coarseVectors[cBase + b] - mean;
        coarseVectors[cBase + b] = v;
        normSq += v * v;
      }
      const norm = Math.sqrt(normSq);
      if (norm > 1e-6) {
        const inv = 1 / norm;
        for (let b = 0; b < NUM_BANDS; b++) coarseVectors[cBase + b] *= inv;
      }
    }
  }

  return {
    fineFrames,
    fineVectors,
    fineActive,
    fineFlux,
    coarseFrames,
    coarseVectors,
    coarseActive,
  };
}

function dotFlat(a: Float32Array, idxA: number, b: Float32Array, idxB: number): number {
  const offA = idxA * NUM_BANDS;
  const offB = idxB * NUM_BANDS;
  let s = 0;
  for (let k = 0; k < NUM_BANDS; k++) {
    s += a[offA + k] * b[offB + k];
  }
  return s;
}

function simWithJitter(
  fpA: AudioFingerprint,
  i: number,
  fpB: AudioFingerprint,
  j: number
): number {
  let best = dotFlat(fpA.fineVectors, i, fpB.fineVectors, j);
  if (j > 0 && fpB.fineActive[j - 1]) {
    const s = dotFlat(fpA.fineVectors, i, fpB.fineVectors, j - 1);
    if (s > best) best = s;
  }
  if (j + 1 < fpB.fineFrames && fpB.fineActive[j + 1]) {
    const s = dotFlat(fpA.fineVectors, i, fpB.fineVectors, j + 1);
    if (s > best) best = s;
  }
  return best;
}

function estimateBackground(fpA: AudioFingerprint, fpB: AudioFingerprint): BackgroundStats {
  const lenA = fpA.fineFrames;
  const lenB = fpB.fineFrames;
  if (lenA < 60 || lenB < 60) {
    return { mean: 0.1, std: 0.15, coarseMean: 0.02 };
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  const stepA = Math.max(10, Math.floor(lenA / 24));
  const stepB = Math.max(10, Math.floor(lenB / 24));

  for (let i = 5; i < lenA - 5; i += stepA) {
    if (!fpA.fineActive[i]) continue;
    for (let j = 5; j < lenB - 5; j += stepB) {
      if (!fpB.fineActive[j]) continue;
      if (Math.abs(i - j) < 60) continue;
      const s = simWithJitter(fpA, i, fpB, j);
      sum += s;
      sumSq += s * s;
      count++;
    }
  }

  let coarseSum = 0;
  let coarseCount = 0;
  const cStepA = Math.max(2, Math.floor(fpA.coarseFrames / 20));
  const cStepB = Math.max(2, Math.floor(fpB.coarseFrames / 20));
  for (let i = 0; i < fpA.coarseFrames; i += cStepA) {
    if (!fpA.coarseActive[i]) continue;
    for (let j = 0; j < fpB.coarseFrames; j += cStepB) {
      if (!fpB.coarseActive[j]) continue;
      if (Math.abs(i - j) < 12) continue;
      coarseSum += dotFlat(fpA.coarseVectors, i, fpB.coarseVectors, j);
      coarseCount++;
    }
  }

  const mean = count > 0 ? sum / count : 0.1;
  const variance = count > 1 ? Math.max(0.005, sumSq / count - mean * mean) : 0.022;
  const std = Math.sqrt(variance);
  const coarseMean = coarseCount > 0 ? coarseSum / coarseCount : 0.02;

  return { mean, std, coarseMean };
}

function evaluateFineDiagonal(
  fpA: AudioFingerprint,
  fpB: AudioFingerprint,
  deltaF: number,
  bg: BackgroundStats,
  minSeconds: number,
  relaxedTemplateMode = false
): PairMatch | null {
  const iStart = Math.max(0, -deltaF);
  const iEnd = Math.min(fpA.fineFrames, fpB.fineFrames - deltaF);
  const span = iEnd - iStart;
  const minFrames = Math.round(minSeconds * FINE_FPS);
  const maxFrames = Math.round(MAX_INTRO_SECONDS * FINE_FPS);
  const maxGapFrames = Math.round(MAX_GAP_SECONDS * FINE_FPS);

  if (span < minFrames) return null;

  // Cap bg.std influence so intense anime orchestral/rock BGM never inflates thresholds
  const cappedStd = Math.min(0.18, Math.max(0.08, bg.std));
  const frameThresh = relaxedTemplateMode
    ? Math.min(0.44, Math.max(0.33, bg.mean + Math.max(0.2, 1.22 * cappedStd)))
    : Math.min(0.48, Math.max(0.37, bg.mean + Math.max(0.22, 1.38 * cappedStd)));

  const sims = new Float32Array(span);
  const hits = new Uint8Array(span);
  const actives = new Uint8Array(span);

  for (let k = 0; k < span; k++) {
    const i = iStart + k;
    const j = i + deltaF;
    if (fpA.fineActive[i] && fpB.fineActive[j]) {
      actives[k] = 1;
      const s = simWithJitter(fpA, i, fpB, j);
      sims[k] = s;
      if (s >= frameThresh) {
        hits[k] = 1;
      }
    }
  }

  let best: PairMatch | null = null;
  let runStart = -1;
  let lastHit = -1;
  let gap = 0;

  const finalizeRun = () => {
    if (runStart === -1 || lastHit === -1) return;

    // Adaptive boundary sharpening via 85th-percentile threshold + Kadane maximum subarray:
    // cleanly strips pre/post dialogue tails (even with lucky 2s blips!) while bridging
    // real mid-OP voiceovers or quiet breaks.
    const rawLen = lastHit - runStart + 1;
    let edgeThresh = frameThresh;
    if (rawLen >= 40) {
      const coreSims: number[] = [];
      for (let k = runStart; k <= lastHit; k++) {
        if (actives[k]) coreSims.push(sims[k]);
      }
      if (coreSims.length >= 15) {
        coreSims.sort((a, b) => a - b);
        const coreP85 = coreSims[Math.floor(coreSims.length * 0.85)];
        edgeThresh = Math.max(frameThresh, bg.mean + (coreP85 - bg.mean) * 0.58);
      }
    }

    const isEdgeHit = (k: number): number => (actives[k] && sims[k] >= edgeThresh ? 1 : 0);

    // Kadane maximum-sum contiguous sub-interval over (sim - edgeThresh)
    let bestSubSum = -Infinity;
    let bestSubStart = runStart;
    let bestSubEnd = lastHit;
    let curSubSum = 0;
    let curSubStart = runStart;

    for (let k = runStart; k <= lastHit; k++) {
      // Inactive/silent frames get a tiny penalty so short dramatic silences bridge cleanly
      const w = actives[k] ? sims[k] - edgeThresh : -0.04;
      if (curSubSum <= 0) {
        curSubSum = w;
        curSubStart = k;
      } else {
        curSubSum += w;
      }
      if (curSubSum > bestSubSum) {
        bestSubSum = curSubSum;
        bestSubStart = curSubStart;
        bestSubEnd = k;
      }
    }

    let trimmedStart = bestSubSum > 0 ? bestSubStart : runStart;
    let trimmedEnd = bestSubSum > 0 ? bestSubEnd : lastHit;

    // Fine 0.5s edge snap so start/end land right on the first/last strong music frames
    while (trimmedStart + 4 <= trimmedEnd) {
      const wHits =
        isEdgeHit(trimmedStart) +
        isEdgeHit(trimmedStart + 1) +
        isEdgeHit(trimmedStart + 2) +
        isEdgeHit(trimmedStart + 3) +
        isEdgeHit(trimmedStart + 4);
      if (wHits >= 3) break;
      trimmedStart++;
    }
    while (trimmedEnd - 4 >= trimmedStart) {
      const wHits =
        isEdgeHit(trimmedEnd) +
        isEdgeHit(trimmedEnd - 1) +
        isEdgeHit(trimmedEnd - 2) +
        isEdgeHit(trimmedEnd - 3) +
        isEdgeHit(trimmedEnd - 4);
      if (wHits >= 3) break;
      trimmedEnd--;
    }

    while (trimmedStart < trimmedEnd && !isEdgeHit(trimmedStart)) trimmedStart++;
    while (trimmedEnd > trimmedStart && !isEdgeHit(trimmedEnd)) trimmedEnd--;

    const runLen = trimmedEnd - trimmedStart + 1;
    if (runLen >= minFrames && runLen <= maxFrames) {
      let activeCount = 0;
      let hitCount = 0;
      let simSumAllActive = 0;
      let fluxSum = 0;

      for (let k = trimmedStart; k <= trimmedEnd; k++) {
        if (!actives[k]) continue;
        activeCount++;
        simSumAllActive += sims[k];
        if (hits[k]) hitCount++;
        const i = iStart + k;
        const j = i + deltaF;
        fluxSum += 0.5 * (fpA.fineFlux[i] + fpB.fineFlux[j]);
      }

      const activeRatio = activeCount / runLen;
      const hitRatio = hitCount / Math.max(1, activeCount);
      const avgSim = simSumAllActive / Math.max(1, activeCount);
      const snrMargin = avgSim - bg.mean;
      const zScore = snrMargin / cappedStd;
      const avgFlux = fluxSum / Math.max(1, activeCount);
      const runSec = runLen / FINE_FPS;

      const isShort = runSec < 40;
      const minActiveRatio = relaxedTemplateMode ? 0.44 : 0.5;
      const minHitRatio = relaxedTemplateMode
        ? isShort
          ? 0.55
          : 0.48
        : isShort
        ? 0.62
        : 0.54;
      const minAvgSim = relaxedTemplateMode
        ? isShort
          ? 0.41
          : 0.36
        : isShort
        ? 0.46
        : 0.4;
      const minSnr = relaxedTemplateMode
        ? isShort
          ? 0.29
          : 0.24
        : isShort
        ? 0.34
        : 0.28;
      const minZ = relaxedTemplateMode ? 1.65 : 1.9;
      const minFlux = 0.14;

      if (
        activeRatio >= minActiveRatio &&
        hitRatio >= minHitRatio &&
        avgSim >= minAvgSim &&
        snrMargin >= minSnr &&
        zScore >= minZ &&
        avgFlux >= minFlux
      ) {
        // Diagonal ridge sharpness & 1s macro-temporal diversity (rejects static rain/hum/drone)
        const fineStartA = iStart + trimmedStart;
        const fineEndA = iStart + trimmedEnd;
        const fineStartB = fineStartA + deltaF;
        const fineEndB = fineEndA + deltaF;
        const offShifts = [-45, -25, 25, 45];
        let offSum = 0;
        let offCount = 0;
        const offStep = Math.max(2, Math.floor(runLen / 55));
        for (let k = trimmedStart; k <= trimmedEnd; k += offStep) {
          if (!actives[k]) continue;
          const i = iStart + k;
          const jBase = i + deltaF;
          for (const sh of offShifts) {
            const j2 = jBase + sh;
            if (j2 < fineStartB || j2 > fineEndB || !fpB.fineActive[j2]) continue;
            offSum += dotFlat(fpA.fineVectors, i, fpB.fineVectors, j2);
            offCount++;
          }
        }
        const offDiagSim = offCount > 0 ? offSum / offCount : bg.mean;
        const ridgeContrast = avgSim - offDiagSim;

        const cStartA = Math.max(0, Math.floor(fineStartA / COARSE_STRIDE));
        const cEndA = Math.min(fpA.coarseFrames - 1, Math.floor(fineEndA / COARSE_STRIDE));
        let selfSimSum = 0;
        let selfSimCount = 0;
        const coarseShifts = [4, 8, 14];
        for (let c = cStartA; c <= cEndA; c += 2) {
          if (!fpA.coarseActive[c]) continue;
          for (const sh of coarseShifts) {
            const c2 = c + sh;
            if (c2 > cEndA || !fpA.coarseActive[c2]) continue;
            selfSimSum += dotFlat(fpA.coarseVectors, c, fpA.coarseVectors, c2);
            selfSimCount++;
          }
        }
        const avgCoarseSelfSim = selfSimCount > 0 ? selfSimSum / selfSimCount : 0;
        const coarseDiversity = 1 - avgCoarseSelfSim;

        const minRidge = relaxedTemplateMode ? 0.16 : 0.19;
        const minDiversity = relaxedTemplateMode ? 0.16 : 0.18;

        if (ridgeContrast >= minRidge && coarseDiversity >= minDiversity) {
          const durationBonus = runSec >= 45 && runSec <= 135 ? 1.15 : 1.0;
          const effectiveSeconds = hitCount / FINE_FPS;
          const score = effectiveSeconds * avgSim * snrMargin * durationBonus;
          const halfWinSec = FFT_SIZE / (2 * SAMPLE_RATE);

          if (!best || score > best.score) {
            best = {
              startA: (iStart + trimmedStart) / FINE_FPS + halfWinSec,
              endA: (iStart + trimmedEnd) / FINE_FPS + halfWinSec,
              startB: (iStart + trimmedStart + deltaF) / FINE_FPS + halfWinSec,
              endB: (iStart + trimmedEnd + deltaF) / FINE_FPS + halfWinSec,
              avgSim,
              snrMargin,
              hitRatio,
              avgFlux,
              score,
            };
          }
        }
      }
    }

    runStart = -1;
    lastHit = -1;
    gap = 0;
  };

  for (let k = 0; k < span; k++) {
    if (hits[k]) {
      if (runStart === -1) runStart = k;
      lastHit = k;
      gap = 0;
    } else if (runStart !== -1) {
      gap++;
      if (gap > maxGapFrames) {
        finalizeRun();
      }
    }
  }
  finalizeRun();

  return best;
}

export function findSharedIntroBetweenPair(
  fpA: AudioFingerprint,
  fpB: AudioFingerprint,
  minSeconds = MIN_INTRO_SECONDS
): PairMatch | null {
  const minFineFrames = Math.round(minSeconds * FINE_FPS);
  if (fpA.fineFrames < minFineFrames || fpB.fineFrames < minFineFrames) return null;

  const minCoarseOverlap = Math.round(minSeconds * COARSE_FPS);
  if (fpA.coarseFrames < minCoarseOverlap || fpB.coarseFrames < minCoarseOverlap) return null;

  const bg = estimateBackground(fpA, fpB);
  const coarseThresh = Math.max(0.24, bg.coarseMean + 0.19);
  const minCoarseHits = Math.max(8, Math.round(minSeconds * 0.4));

  const maxShiftC = Math.max(fpA.coarseFrames, fpB.coarseFrames) - minCoarseOverlap;
  const topCandidates: Array<{ deltaC: number; coarseScore: number }> = [];

  for (let deltaC = -maxShiftC; deltaC <= maxShiftC; deltaC++) {
    const iStart = Math.max(0, -deltaC);
    const iEnd = Math.min(fpA.coarseFrames, fpB.coarseFrames - deltaC);
    if (iEnd - iStart < minCoarseOverlap) continue;

    let runHits = 0;
    let runSum = 0;
    let bestRunHits = 0;
    let bestRunSum = 0;
    let gap = 0;

    for (let i = iStart; i < iEnd; i += 2) {
      const j = i + deltaC;
      if (fpA.coarseActive[i] && fpB.coarseActive[j]) {
        const s = dotFlat(fpA.coarseVectors, i, fpB.coarseVectors, j);
        if (s >= coarseThresh) {
          runHits++;
          runSum += s;
          gap = 0;
          if (runSum > bestRunSum) {
            bestRunSum = runSum;
            bestRunHits = runHits;
          }
          continue;
        }
      }
      if (runHits > 0) {
        gap++;
        if (gap > 5) {
          runHits = 0;
          runSum = 0;
          gap = 0;
        }
      }
    }

    if (bestRunHits >= minCoarseHits) {
      topCandidates.push({ deltaC, coarseScore: bestRunSum });
    }
  }

  if (topCandidates.length === 0) return null;

  topCandidates.sort((a, b) => b.coarseScore - a.coarseScore);
  const selectedDeltas: number[] = [];
  for (const cand of topCandidates) {
    if (selectedDeltas.every((d) => Math.abs(d - cand.deltaC) >= 8)) {
      selectedDeltas.push(cand.deltaC);
      if (selectedDeltas.length >= 5) break;
    }
  }

  let bestMatch: PairMatch | null = null;
  for (const deltaC of selectedDeltas) {
    const centerDeltaF = deltaC * COARSE_STRIDE;
    let bestDeltaF = centerDeltaF;
    let bestProbeScore = -Infinity;
    for (let dF = centerDeltaF - COARSE_STRIDE; dF <= centerDeltaF + COARSE_STRIDE; dF++) {
      const iStart = Math.max(0, -dF);
      const iEnd = Math.min(fpA.fineFrames, fpB.fineFrames - dF);
      if (iEnd - iStart < minFineFrames) continue;

      let probeScore = 0;
      for (let i = iStart; i < iEnd; i += 5) {
        const j = i + dF;
        if (!fpA.fineActive[i] || !fpB.fineActive[j]) continue;
        const s = dotFlat(fpA.fineVectors, i, fpB.fineVectors, j);
        if (s > 0.28) probeScore += s;
      }
      if (probeScore > bestProbeScore) {
        bestProbeScore = probeScore;
        bestDeltaF = dF;
      }
    }

    const match = evaluateFineDiagonal(fpA, fpB, bestDeltaF, bg, minSeconds, false);
    if (match && (!bestMatch || match.score > bestMatch.score)) {
      bestMatch = match;
    }
  }

  return bestMatch;
}

function sliceFingerprint(
  fp: AudioFingerprint,
  startSec: number,
  endSec: number
): AudioFingerprint {
  const fStart = Math.max(0, Math.min(fp.fineFrames - 1, Math.round(startSec * FINE_FPS)));
  const fEnd = Math.max(fStart + 1, Math.min(fp.fineFrames, Math.round(endSec * FINE_FPS)));
  const fineFrames = fEnd - fStart;

  // Copy slices so parent episode's full 6-minute fingerprint can be garbage-collected immediately!
  const fineVectors = new Float32Array(
    fp.fineVectors.subarray(fStart * NUM_BANDS, fEnd * NUM_BANDS)
  );
  const fineActive = new Uint8Array(fp.fineActive.subarray(fStart, fEnd));
  const fineFlux = new Float32Array(fp.fineFlux.subarray(fStart, fEnd));

  const coarseFrames =
    fineFrames >= COARSE_WINDOW
      ? Math.floor((fineFrames - COARSE_WINDOW) / COARSE_STRIDE) + 1
      : 0;
  const coarseVectors = new Float32Array(coarseFrames * NUM_BANDS);
  const coarseActive = new Uint8Array(coarseFrames);

  for (let c = 0; c < coarseFrames; c++) {
    const startT = c * COARSE_STRIDE;
    const endT = Math.min(fineFrames, startT + COARSE_WINDOW);
    const cBase = c * NUM_BANDS;
    let act = 0;
    for (let t = startT; t < endT; t++) {
      if (!fineActive[t]) continue;
      act++;
      const fBase = t * NUM_BANDS;
      for (let b = 0; b < NUM_BANDS; b++) {
        coarseVectors[cBase + b] += fineVectors[fBase + b];
      }
    }
    if (act >= 4) {
      coarseActive[c] = 1;
      let mean = 0;
      for (let b = 0; b < NUM_BANDS; b++) mean += coarseVectors[cBase + b];
      mean /= NUM_BANDS;
      let normSq = 0;
      for (let b = 0; b < NUM_BANDS; b++) {
        const v = coarseVectors[cBase + b] - mean;
        coarseVectors[cBase + b] = v;
        normSq += v * v;
      }
      const norm = Math.sqrt(normSq);
      if (norm > 1e-6) {
        const inv = 1 / norm;
        for (let b = 0; b < NUM_BANDS; b++) coarseVectors[cBase + b] *= inv;
      }
    }
  }

  return {
    fineFrames,
    fineVectors,
    fineActive,
    fineFlux,
    coarseFrames,
    coarseVectors,
    coarseActive,
  };
}

function matchTemplateInEpisode(
  templateFp: AudioFingerprint,
  targetFp: AudioFingerprint
): TemplateMatch | null {
  const minMatchSec = Math.max(
    MIN_RESCUE_SECONDS,
    Math.min(MIN_INTRO_SECONDS, (templateFp.fineFrames / FINE_FPS) * 0.55)
  );
  const minFineFrames = Math.round(minMatchSec * FINE_FPS);
  if (templateFp.fineFrames < minFineFrames || targetFp.fineFrames < minFineFrames) {
    return null;
  }

  const bg = estimateBackground(targetFp, templateFp);
  const coarseThresh = Math.max(0.22, bg.coarseMean + 0.17);
  const minCoarseOverlap = Math.round(minMatchSec * COARSE_FPS);
  const minCoarseHits = Math.max(7, Math.round(minMatchSec * 0.35));

  const minDeltaC = -(targetFp.coarseFrames - minCoarseOverlap);
  const maxDeltaC = templateFp.coarseFrames - minCoarseOverlap;

  const topCandidates: Array<{ deltaC: number; coarseScore: number }> = [];
  for (let deltaC = minDeltaC; deltaC <= maxDeltaC; deltaC++) {
    const iStart = Math.max(0, -deltaC);
    const iEnd = Math.min(targetFp.coarseFrames, templateFp.coarseFrames - deltaC);
    if (iEnd - iStart < minCoarseOverlap) continue;

    let hits = 0;
    let score = 0;
    for (let i = iStart; i < iEnd; i += 2) {
      const j = i + deltaC;
      if (!targetFp.coarseActive[i] || !templateFp.coarseActive[j]) continue;
      const s = dotFlat(targetFp.coarseVectors, i, templateFp.coarseVectors, j);
      if (s >= coarseThresh) {
        hits++;
        score += s;
      }
    }
    if (hits >= minCoarseHits) {
      topCandidates.push({ deltaC, coarseScore: score });
    }
  }

  if (topCandidates.length === 0) return null;

  topCandidates.sort((a, b) => b.coarseScore - a.coarseScore);
  const selectedDeltas: number[] = [];
  for (const cand of topCandidates) {
    if (selectedDeltas.every((d) => Math.abs(d - cand.deltaC) >= 6)) {
      selectedDeltas.push(cand.deltaC);
      if (selectedDeltas.length >= 4) break;
    }
  }

  let best: TemplateMatch | null = null;
  for (const deltaC of selectedDeltas) {
    const centerDeltaF = deltaC * COARSE_STRIDE;
    let bestDeltaF = centerDeltaF;
    let bestProbe = -Infinity;
    for (let dF = centerDeltaF - COARSE_STRIDE; dF <= centerDeltaF + COARSE_STRIDE; dF++) {
      const iStart = Math.max(0, -dF);
      const iEnd = Math.min(targetFp.fineFrames, templateFp.fineFrames - dF);
      if (iEnd - iStart < minFineFrames) continue;

      let probe = 0;
      for (let i = iStart; i < iEnd; i += 4) {
        const j = i + dF;
        if (!targetFp.fineActive[i] || !templateFp.fineActive[j]) continue;
        const s = dotFlat(targetFp.fineVectors, i, templateFp.fineVectors, j);
        if (s > 0.25) probe += s;
      }
      if (probe > bestProbe) {
        bestProbe = probe;
        bestDeltaF = dF;
      }
    }

    const match = evaluateFineDiagonal(
      targetFp,
      templateFp,
      bestDeltaF,
      bg,
      minMatchSec,
      true
    );
    if (match && (!best || match.score > best.score)) {
      best = {
        start: match.startA,
        end: match.endA,
        avgSim: match.avgSim,
        snrMargin: match.snrMargin,
        hitRatio: match.hitRatio,
        score: match.score,
      };
    }
  }

  return best;
}

function inferSeasonFromTitle(title: string): string | null {
  const m1 = title.match(/\bS(\d{1,2})\s*E\d{1,4}\b/i);
  if (m1) return `Season ${parseInt(m1[1], 10)}`;
  const m2 = title.match(/\b(\d{1,2})x\d{1,4}\b/i);
  if (m2) return `Season ${parseInt(m2[1], 10)}`;
  const m3 = title.match(/\bSeason\s*(\d{1,2})\b/i);
  if (m3) return `Season ${parseInt(m3[1], 10)}`;
  return null;
}

export function partitionEpisodesBySeason(episodes: Episode[]): SeasonBucket[] {
  if (episodes.length === 0) return [];

  const explicitSeasons = new Set(
    episodes.map((e) => e.season?.trim()).filter((s): s is string => Boolean(s))
  );

  if (explicitSeasons.size >= 2) {
    const map = new Map<string, Episode[]>();
    for (const ep of episodes) {
      const key = ep.season?.trim() || 'Main Folder';
      const list = map.get(key) || [];
      list.push(ep);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([name, eps]) => ({ name, episodes: eps }));
  }

  if (explicitSeasons.size === 0) {
    const inferred = episodes.map((ep) => inferSeasonFromTitle(ep.title));
    const distinctInferred = new Set(inferred.filter((s): s is string => Boolean(s)));
    const labelledCount = inferred.filter(Boolean).length;
    if (distinctInferred.size >= 2 && labelledCount / episodes.length >= 0.8) {
      const map = new Map<string, Episode[]>();
      for (let i = 0; i < episodes.length; i++) {
        const key = inferred[i] || 'Other';
        const list = map.get(key) || [];
        list.push(episodes[i]);
        map.set(key, list);
      }
      return Array.from(map.entries()).map(([name, eps]) => ({ name, episodes: eps }));
    }
  }

  const singleName = Array.from(explicitSeasons)[0] || '';
  return [{ name: singleName, episodes }];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function weightedMedian(values: Array<{ value: number; weight: number }>): number {
  if (values.length === 0) return 0;
  if (values.length === 1) return values[0].value;
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((acc, v) => acc + Math.max(0.001, v.weight), 0);
  let acc = 0;
  for (const item of sorted) {
    acc += Math.max(0.001, item.weight);
    if (acc >= totalWeight * 0.5) return item.value;
  }
  return sorted[sorted.length - 1].value;
}

function intervalsOverlapEnough(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  const overlap = Math.min(endA, endB) - Math.max(startA, startB);
  const minDur = Math.max(1, Math.min(endA - startA, endB - startB));
  if (overlap / minDur >= 0.45) return true;
  return Math.abs(startA - startB) <= 10 && Math.abs(endA - endB) <= 10;
}

interface SeasonBlueprint {
  id: number;
  label: string;
  season?: string;
  templates: AudioFingerprint[];
  matchedEpIds: Set<string>;
  earliestOrderIndex: number;
  durations: number[];
  rawSims: number[];
  confidences: number[];
  sourceEpisodeNumber: number;
  locked: boolean;
}

function toBlueprintInfo(bp: SeasonBlueprint): IntroBlueprintInfo {
  const avgConf =
    bp.confidences.length > 0
      ? bp.confidences.reduce((a, c) => a + c, 0) / bp.confidences.length
      : 0.85;
  return {
    id: bp.id,
    label: bp.label,
    season: bp.season,
    duration: Math.round(median(bp.durations) * 10) / 10,
    matchCount: bp.matchedEpIds.size,
    avgConfidence: Math.round(avgConf * 100) / 100,
    locked: bp.locked,
    sourceEpisodeNumber: bp.sourceEpisodeNumber,
  };
}

class UnionFind {
  private parent: number[] = [];
  public makeSet(): number {
    const id = this.parent.length;
    this.parent.push(id);
    return id;
  }
  public find(x: number): number {
    let r = x;
    while (this.parent[r] !== r) r = this.parent[r];
    let cur = x;
    while (this.parent[cur] !== r) {
      const next = this.parent[cur];
      this.parent[cur] = r;
      cur = next;
    }
    return r;
  }
  public union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

/**
 * Extracts a small rolling batch of episodes concurrently (concurrency <= 3),
 * immediately updating live per-episode status as each starts & finishes.
 */
async function extractBatchParallel(
  batch: Episode[],
  maxSeconds: number,
  scanKind: 'intro' | 'outro',
  onStart: (ep: Episode) => void,
  onSuccess: (ep: Episode, fp: AudioFingerprint) => void,
  onError: (ep: Episode, reason: string) => void,
  cancelToken?: CancelToken
): Promise<Array<{ ep: Episode; fp: AudioFingerprint }>> {
  const out: Array<{ ep: Episode; fp: AudioFingerprint } | null> = new Array(batch.length).fill(
    null
  );
  const concurrency = Math.min(
    STREAM_BATCH_SIZE,
    Math.max(1, Math.floor(os.cpus().length / 2)),
    batch.length
  );
  let cursor = 0;
  const fromTail = scanKind === 'outro';

  const worker = async () => {
    while (true) {
      if (cancelToken?.cancelled) throw new CancelledError();
      const idx = cursor++;
      if (idx >= batch.length) break;
      const ep = batch[idx];
      onStart(ep);
      try {
        let epDuration = ep.duration || 0;
        if (fromTail && epDuration <= 0) {
          try {
            const info = await probeMedia(ep.filePath);
            epDuration = info.duration || 0;
          } catch {
            epDuration = 0;
          }
        }
        const pcm = await extractAudioPcm(ep.filePath, maxSeconds, cancelToken, fromTail);
        if (cancelToken?.cancelled) throw new CancelledError();
        await yieldToEventLoop();
        const fp = computeFingerprint(pcm);
        const extractedSec = pcm.length / SAMPLE_RATE;
        fp.offsetSec = fromTail && epDuration > 0 ? Math.max(0, epDuration - extractedSec) : 0;
        if (fp.fineFrames < Math.round(MIN_RESCUE_SECONDS * FINE_FPS)) {
          onError(ep, 'Audio track too short or empty');
        } else {
          out[idx] = { ep, fp };
          onSuccess(ep, fp);
        }
      } catch (err: any) {
        if (err instanceof CancelledError || cancelToken?.cancelled) {
          throw new CancelledError();
        }
        onError(ep, err?.message || 'Could not decode audio');
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return out.filter((x): x is { ep: Episode; fp: AudioFingerprint } => Boolean(x));
}

/**
 * Matches a single episode against all currently discovered blueprints for this season.
 */
async function matchAgainstBlueprints(
  fp: AudioFingerprint,
  blueprints: SeasonBlueprint[],
  cancelToken?: CancelToken
): Promise<{ bp: SeasonBlueprint; match: TemplateMatch } | null> {
  if (blueprints.length === 0) return null;

  // Check locked & most-frequent blueprints first for fastest hits
  const ordered = [...blueprints].sort((a, b) => {
    if (a.locked !== b.locked) return a.locked ? -1 : 1;
    return b.matchedEpIds.size - a.matchedEpIds.size;
  });

  let best: { bp: SeasonBlueprint; match: TemplateMatch } | null = null;
  for (const bp of ordered) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const bpMedianSim = bp.rawSims.length > 0 ? median(bp.rawSims) : 0.55;
    const bpMedianDur = bp.durations.length > 0 ? median(bp.durations) : 60;
    // Prevent a different OP song by the same band/composer from falsely leaking into this blueprint
    const minSelfConsistentSim = Math.max(0.38, bpMedianSim * 0.58);

    let bestForBp: TemplateMatch | null = null;
    for (const tmpl of bp.templates) {
      await yieldToEventLoop();
      if (cancelToken?.cancelled) throw new CancelledError();
      const m = matchTemplateInEpisode(tmpl, fp);
      if (!m) continue;
      const matchDur = m.end - m.start;
      // Reject weak timbre leaks that don't match this blueprint's own acoustic strength or length
      if (m.avgSim < minSelfConsistentSim) continue;
      if (Math.abs(matchDur - bpMedianDur) > 22 && m.avgSim < Math.max(0.62, bpMedianSim * 0.72)) {
        continue;
      }
      if (!bestForBp || m.score > bestForBp.score) {
        bestForBp = m;
      }
      // Early exit if we already hit an unmistakable high-confidence blueprint match!
      if (bestForBp && bestForBp.avgSim >= 0.72 && bestForBp.snrMargin >= 0.45) {
        break;
      }
    }
    if (bestForBp && (!best || bestForBp.score > best.match.score)) {
      best = { bp, match: bestForBp };
      if (bp.locked && bestForBp.avgSim >= 0.72 && bestForBp.snrMargin >= 0.45) {
        break;
      }
    }
  }
  return best;
}

/**
 * Blueprint-First Streaming Single-Season Scanner.
 * 1. Seeds quickly on the first ~6 episodes to lock Blueprint #1 (OP 1).
 * 2. Streams remaining episodes in small parallel batches, matching directly against
 *    active blueprints (and locking any blueprint once confirmed in 5+ episodes!).
 * 3. Automatically discovers mid-season OP changes (OP 2, OP 3...) whenever unmatched
 *    episodes match each other, then back-matches earlier unmatched episodes too.
 * 4. Runs chapter fallback for remaining unmatched/single-episode items.
 * 5. Never freezes the event loop, never deadlocks ffmpeg, and saves partial matches on Stop.
 */
async function scanSingleSeasonStreaming(params: {
  episodes: Episode[];
  seasonName: string;
  seasonBadge: string;
  maxSeconds: number;
  scanKind: 'intro' | 'outro';
  globalOrderByEpId: Map<string, number>;
  epStatusMap: Map<string, IntroEpisodeScanStatus>;
  allBlueprints: SeasonBlueprint[];
  nextBlueprintIdRef: { current: number };
  partialIntros: Record<string, IntroSegment | undefined>;
  emitUpdate: (
    phase: IntroScanDetails['phase'],
    seasonPct: number,
    message: string
  ) => void;
  cancelToken?: CancelToken;
}): Promise<{
  intros: Record<string, IntroSegment | undefined>;
  distinctGroups: number;
}> {
  const {
    episodes,
    seasonName,
    seasonBadge,
    maxSeconds,
    scanKind,
    globalOrderByEpId,
    epStatusMap,
    allBlueprints,
    nextBlueprintIdRef,
    partialIntros,
    emitUpdate,
    cancelToken,
  } = params;

  const isOutro = scanKind === 'outro';
  const tagPrefix = isOutro ? 'ED' : 'OP';
  const noun = isOutro ? 'outro' : 'intro';

  const intros: Record<string, IntroSegment | undefined> = {};
  const seasonBlueprints: SeasonBlueprint[] = [];
  const prefix = seasonBadge ? `[${seasonBadge}] ` : '';

  if (episodes.length === 0) {
    return { intros, distinctGroups: 0 };
  }

  // Respect existing user-set manual markers
  const toScan: Episode[] = [];
  for (const ep of episodes) {
    const existingManual = isOutro ? ep.outro : ep.intro;
    if (existingManual?.source === 'manual') {
      intros[ep.id] = existingManual;
      partialIntros[ep.id] = existingManual;
      const st = epStatusMap.get(ep.id);
      if (st) {
        st.status = 'matched';
        st.intro = existingManual;
        st.method = 'manual';
        st.note = 'Manual marker preserved';
      }
    } else {
      intros[ep.id] = undefined;
      toScan.push(ep);
    }
  }

  if (toScan.length === 0) {
    emitUpdate('done', 100, `${prefix}All episodes use manual ${noun} markers`);
    return { intros, distinctGroups: 0 };
  }

  // Single-episode season -> chapter marker probe
  if (toScan.length === 1) {
    const ep = toScan[0];
    const st = epStatusMap.get(ep.id);
    if (st) st.status = 'matching';
    emitUpdate('chapters', 40, `${prefix}Checking chapter markers for Ep ${ep.episodeNumber}...`);
    const ch = await probeSegmentChapter(ep.filePath, maxSeconds, scanKind, ep.duration, cancelToken);
    if (ch) {
      intros[ep.id] = ch;
      partialIntros[ep.id] = ch;
      if (st) {
        st.status = 'matched';
        st.intro = ch;
        st.method = 'chapter';
        st.blueprintLabel = 'Chapter';
      }
    } else if (st) {
      st.status = 'no-intro';
      st.note = `Single episode (no ${tagPrefix} chapter found)`;
    }
    emitUpdate('done', 100, `${prefix}Season check complete`);
    return { intros, distinctGroups: ch ? 1 : 0 };
  }

  const recordBlueprintMatch = (
    bp: SeasonBlueprint,
    ep: Episode,
    fp: AudioFingerprint | null,
    relStart: number,
    relEnd: number,
    avgSim: number,
    method: 'blueprint' | 'discovery',
    offsetSec = 0
  ) => {
    const absStart = Math.max(0, offsetSec + relStart);
    const absEnd = Math.max(absStart + 1, offsetSec + relEnd);
    const roundedStart = Math.round(absStart * 10) / 10;
    const roundedEnd = Math.round(absEnd * 10) / 10;
    const dur = roundedEnd - roundedStart;
    const conf = Math.round(Math.min(0.99, Math.max(0.68, avgSim * 1.12)) * 100) / 100;

    const seg: IntroSegment = {
      start: roundedStart,
      end: roundedEnd,
      confidence: conf,
      source: 'auto',
      label: bp.label,
    };
    intros[ep.id] = seg;
    partialIntros[ep.id] = seg;

    bp.matchedEpIds.add(ep.id);
    bp.durations.push(dur);
    bp.rawSims.push(avgSim);
    bp.confidences.push(conf);
    const ord = globalOrderByEpId.get(ep.id) ?? 9999;
    if (ord < bp.earliestOrderIndex) bp.earliestOrderIndex = ord;
    if (bp.matchedEpIds.size >= BLUEPRINT_LOCK_THRESHOLD) {
      bp.locked = true;
    }

    // Store up to 3 diverse medoid templates per blueprint (slice in window-relative coords!)
    if (fp && bp.templates.length < 3 && avgSim >= 0.52) {
      bp.templates.push(sliceFingerprint(fp, relStart, relEnd));
    }

    const st = epStatusMap.get(ep.id);
    if (st) {
      st.status = 'matched';
      st.intro = seg;
      st.method = method;
      st.blueprintLabel = bp.label;
      st.note = bp.locked ? 'Matched locked blueprint' : undefined;
    }
  };

  const createNewBlueprint = (
    epA: Episode,
    fpA: AudioFingerprint,
    startA: number,
    endA: number,
    epB: Episode,
    fpB: AudioFingerprint,
    startB: number,
    endB: number,
    avgSim: number
  ): SeasonBlueprint => {
    const bpIndex = seasonBlueprints.length + 1;
    const bp: SeasonBlueprint = {
      id: nextBlueprintIdRef.current++,
      label: `${tagPrefix} ${bpIndex}`,
      season: seasonName || undefined,
      templates: [
        sliceFingerprint(fpA, startA, endA),
        sliceFingerprint(fpB, startB, endB),
      ],
      matchedEpIds: new Set<string>(),
      earliestOrderIndex: Math.min(
        globalOrderByEpId.get(epA.id) ?? 9999,
        globalOrderByEpId.get(epB.id) ?? 9999
      ),
      durations: [],
      rawSims: [],
      confidences: [],
      sourceEpisodeNumber: Math.min(epA.episodeNumber, epB.episodeNumber),
      locked: false,
    };
    seasonBlueprints.push(bp);
    allBlueprints.push(bp);
    recordBlueprintMatch(bp, epA, null, startA, endA, avgSim, 'discovery', fpA.offsetSec || 0);
    recordBlueprintMatch(bp, epB, null, startB, endB, avgSim, 'discovery', fpB.offsetSec || 0);
    return bp;
  };

  const unmatchedPool: Array<{ ep: Episode; fp: AudioFingerprint }> = [];
  let completedEpisodes = 0;

  // =========================================================================
  // PHASE 1: Seed initial batch (up to 6 episodes) to rapidly forge Blueprint #1
  // =========================================================================
  const seedEpisodes = toScan.slice(0, Math.min(SEED_BATCH_SIZE, toScan.length));
  const remainingEpisodes = toScan.slice(seedEpisodes.length);

  emitUpdate(
    'fingerprinting',
    2,
    `${prefix}Scanning first ${seedEpisodes.length} episodes to build intro blueprint...`
  );

  const seedFingerprints = await extractBatchParallel(
    seedEpisodes,
    maxSeconds,
    scanKind,
    (ep) => {
      const st = epStatusMap.get(ep.id);
      if (st) st.status = 'fingerprinting';
      const pct = Math.min(92, Math.round((completedEpisodes / toScan.length) * 88) + 2);
      emitUpdate(
        'fingerprinting',
        pct,
        `${prefix}Reading Ep ${ep.episodeNumber} (${completedEpisodes + 1}/${toScan.length})...`
      );
    },
    (ep) => {
      completedEpisodes++;
      const st = epStatusMap.get(ep.id);
      if (st) st.status = 'matching';
      const pct = Math.min(92, Math.round((completedEpisodes / toScan.length) * 88));
      emitUpdate(
        'fingerprinting',
        pct,
        `${prefix}Analyzed Ep ${ep.episodeNumber} (${completedEpisodes}/${toScan.length})...`
      );
    },
    (ep, reason) => {
      completedEpisodes++;
      const st = epStatusMap.get(ep.id);
      if (st) {
        st.status = 'error';
        st.note = reason;
      }
      const pct = Math.min(92, Math.round((completedEpisodes / toScan.length) * 88));
      emitUpdate('fingerprinting', pct, `${prefix}Skipped Ep ${ep.episodeNumber}: ${reason}`);
    },
    cancelToken
  );

  // Build seed blueprint(s) from the seed batch via quick pairwise Union-Find
  if (seedFingerprints.length >= 2) {
    emitUpdate(
      'discovering',
      Math.min(92, Math.round((seedEpisodes.length / toScan.length) * 88)),
      `${prefix}Building intro blueprint from first ${seedFingerprints.length} episodes...`
    );

    interface SeedObs {
      start: number;
      end: number;
      avgSim: number;
      snrMargin: number;
      score: number;
    }
    interface SeedNode {
      id: number;
      idx: number;
      start: number;
      end: number;
      obs: SeedObs[];
    }

    const uf = new UnionFind();
    const nodesByIdx: SeedNode[][] = Array.from({ length: seedFingerprints.length }, () => []);
    const allNodes: SeedNode[] = [];

    const getOrCreateSeedNode = (idx: number, obs: SeedObs): SeedNode => {
      for (const n of nodesByIdx[idx]) {
        if (intervalsOverlapEnough(n.start, n.end, obs.start, obs.end)) {
          n.obs.push(obs);
          n.start = weightedMedian(n.obs.map((o) => ({ value: o.start, weight: o.score })));
          n.end = weightedMedian(n.obs.map((o) => ({ value: o.end, weight: o.score })));
          return n;
        }
      }
      const created: SeedNode = {
        id: uf.makeSet(),
        idx,
        start: obs.start,
        end: obs.end,
        obs: [obs],
      };
      nodesByIdx[idx].push(created);
      allNodes.push(created);
      return created;
    };

    for (let i = 0; i < seedFingerprints.length; i++) {
      for (let j = i + 1; j < seedFingerprints.length; j++) {
        if (cancelToken?.cancelled) throw new CancelledError();
        await yieldToEventLoop();
        const m = findSharedIntroBetweenPair(seedFingerprints[i].fp, seedFingerprints[j].fp);
        if (!m) continue;
        const nA = getOrCreateSeedNode(i, {
          start: m.startA,
          end: m.endA,
          avgSim: m.avgSim,
          snrMargin: m.snrMargin,
          score: m.score,
        });
        const nB = getOrCreateSeedNode(j, {
          start: m.startB,
          end: m.endB,
          avgSim: m.avgSim,
          snrMargin: m.snrMargin,
          score: m.score,
        });
        uf.union(nA.id, nB.id);
      }
    }

    const components = new Map<number, SeedNode[]>();
    for (const node of allNodes) {
      const r = uf.find(node.id);
      const list = components.get(r) || [];
      list.push(node);
      components.set(r, list);
    }

    interface SeedCluster {
      members: Map<number, { start: number; end: number; avgSim: number; snrMargin: number; scoreSum: number }>;
      strength: number;
      earliestIdx: number;
      medianDur: number;
    }

    const clusters: SeedCluster[] = [];
    for (const nodes of components.values()) {
      const members = new Map<
        number,
        { start: number; end: number; avgSim: number; snrMargin: number; scoreSum: number }
      >();
      for (const n of nodes) {
        const start = weightedMedian(n.obs.map((o) => ({ value: o.start, weight: o.score })));
        const end = weightedMedian(n.obs.map((o) => ({ value: o.end, weight: o.score })));
        const scoreSum = n.obs.reduce((a, o) => a + o.score, 0);
        const avgSim =
          n.obs.reduce((a, o) => a + o.avgSim * o.score, 0) / Math.max(1e-6, scoreSum);
        const snrMargin =
          n.obs.reduce((a, o) => a + o.snrMargin * o.score, 0) / Math.max(1e-6, scoreSum);
        const prev = members.get(n.idx);
        if (!prev || scoreSum > prev.scoreSum) {
          members.set(n.idx, { start, end, avgSim, snrMargin, scoreSum });
        }
      }
      if (members.size < 2) continue;

      // Prune weak cross-song timbre leaks or wild duration outliers from the seed cluster
      const rawVals = Array.from(members.values());
      const medDurInit = median(rawVals.map((m) => m.end - m.start));
      const maxSimInit = Math.max(...rawVals.map((m) => m.avgSim));
      for (const [mIdx, m] of Array.from(members.entries())) {
        const dur = m.end - m.start;
        if (m.avgSim < Math.max(0.42, maxSimInit * 0.62)) {
          members.delete(mIdx);
          continue;
        }
        if (Math.abs(dur - medDurInit) > 16 && m.avgSim < 0.68) {
          members.delete(mIdx);
        }
      }
      if (members.size < 2) continue;

      const vals = Array.from(members.values());
      const meanSim = vals.reduce((a, m) => a + m.avgSim, 0) / vals.length;
      const meanSnr = vals.reduce((a, m) => a + m.snrMargin, 0) / vals.length;
      const medDur = median(vals.map((m) => m.end - m.start));

      if (members.size === 2 && (meanSim < 0.46 || meanSnr < 0.33)) continue;

      const durBonus = medDur >= 45 && medDur <= 135 ? 1.25 : 1.0;
      clusters.push({
        members,
        strength: members.size * medDur * meanSim * meanSnr * durBonus,
        earliestIdx: Math.min(...Array.from(members.keys())),
        medianDur: medDur,
      });
    }

    // Resolve conflicts so longer OP wins over short jingles
    clusters.sort((a, b) => b.strength - a.strength);
    const claimed = new Map<number, { cluster: SeedCluster; start: number; end: number; avgSim: number; score: number }>();
    for (const c of clusters) {
      for (const [idx, m] of c.members.entries()) {
        const w = c.strength + m.scoreSum;
        const prev = claimed.get(idx);
        if (!prev || w > prev.score) {
          claimed.set(idx, { cluster: c, start: m.start, end: m.end, avgSim: m.avgSim, score: w });
        }
      }
    }

    const surviving = clusters
      .filter((c) => {
        let owned = 0;
        for (const v of claimed.values()) if (v.cluster === c) owned++;
        return owned >= 2;
      })
      .sort((a, b) => a.earliestIdx - b.earliestIdx);

    for (const c of surviving) {
      const ownedEntries = Array.from(claimed.entries())
        .filter(([, v]) => v.cluster === c)
        .sort((a, b) => b[1].score - a[1].score);

      const bpIndex = seasonBlueprints.length + 1;
      const templates: AudioFingerprint[] = [];
      for (const [idx, info] of ownedEntries.slice(0, 3)) {
        templates.push(sliceFingerprint(seedFingerprints[idx].fp, info.start, info.end));
      }
      const earliestEp = seedFingerprints[Math.min(...ownedEntries.map(([idx]) => idx))].ep;
      const bp: SeasonBlueprint = {
        id: nextBlueprintIdRef.current++,
        label: `${tagPrefix} ${bpIndex}`,
        season: seasonName || undefined,
        templates,
        matchedEpIds: new Set<string>(),
        earliestOrderIndex: globalOrderByEpId.get(earliestEp.id) ?? 9999,
        durations: [],
        rawSims: [],
        confidences: [],
        sourceEpisodeNumber: earliestEp.episodeNumber,
        locked: false,
      };
      seasonBlueprints.push(bp);
      allBlueprints.push(bp);

      for (const [idx, info] of ownedEntries) {
        recordBlueprintMatch(
          bp,
          seedFingerprints[idx].ep,
          null,
          info.start,
          info.end,
          info.avgSim,
          'discovery',
          seedFingerprints[idx].fp.offsetSec || 0
        );
      }
    }

    // Any seed episodes that did not join a blueprint go into unmatchedPool
    for (let i = 0; i < seedFingerprints.length; i++) {
      if (!intros[seedFingerprints[i].ep.id]) {
        unmatchedPool.push(seedFingerprints[i]);
      }
    }
  } else {
    for (const item of seedFingerprints) {
      unmatchedPool.push(item);
    }
  }

  // Report blueprint discovery immediately!
  if (seasonBlueprints.length > 0) {
    const lockedCount = seasonBlueprints.filter((b) => b.locked).length;
    const pct = Math.min(92, Math.round((completedEpisodes / toScan.length) * 88));
    emitUpdate(
      'blueprint-matching',
      pct,
      lockedCount > 0
        ? `${prefix}Blueprint locked (${seasonBlueprints[0].label}) — fast-matching remaining episodes...`
        : `${prefix}Found ${seasonBlueprints.map((b) => b.label).join(', ')} blueprint — scanning rest of season...`
    );
  }

  // =========================================================================
  // PHASE 2: Stream remaining episodes in rolling batches with Fast Blueprint Lookup
  //          + automatic mid-season OP 2 / OP 3 blueprint creation!
  // =========================================================================
  for (let startIdx = 0; startIdx < remainingEpisodes.length; startIdx += STREAM_BATCH_SIZE) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const chunk = remainingEpisodes.slice(startIdx, startIdx + STREAM_BATCH_SIZE);

    const extracted = await extractBatchParallel(
      chunk,
      maxSeconds,
      scanKind,
      (ep) => {
        const st = epStatusMap.get(ep.id);
        if (st) st.status = 'fingerprinting';
        const pct = Math.min(92, Math.round((completedEpisodes / toScan.length) * 88));
        const hasLocked = seasonBlueprints.some((b) => b.locked);
        emitUpdate(
          hasLocked ? 'blueprint-matching' : 'discovering',
          pct,
          `${prefix}${hasLocked ? 'Fast-checking' : 'Reading'} Ep ${ep.episodeNumber} (${completedEpisodes + 1}/${toScan.length})...`
        );
      },
      (ep) => {
        const st = epStatusMap.get(ep.id);
        if (st) st.status = 'matching';
      },
      (ep, reason) => {
        completedEpisodes++;
        const st = epStatusMap.get(ep.id);
        if (st) {
          st.status = 'error';
          st.note = reason;
        }
        const pct = Math.min(92, Math.round((completedEpisodes / toScan.length) * 88));
        emitUpdate('blueprint-matching', pct, `${prefix}Skipped Ep ${ep.episodeNumber}: ${reason}`);
      },
      cancelToken
    );

    for (const item of extracted) {
      if (cancelToken?.cancelled) throw new CancelledError();
      const { ep, fp } = item;

      // 1) Try instant Blueprint Match against ALL discovered OPs/EDs in this season
      const bpHit = await matchAgainstBlueprints(fp, seasonBlueprints, cancelToken);
      if (bpHit) {
        recordBlueprintMatch(
          bpHit.bp,
          ep,
          fp,
          bpHit.match.start,
          bpHit.match.end,
          bpHit.match.avgSim,
          'blueprint',
          fp.offsetSec || 0
        );
        completedEpisodes++;
        const pct = Math.min(93, Math.round((completedEpisodes / toScan.length) * 88));
        emitUpdate(
          'blueprint-matching',
          pct,
          `${prefix}Ep ${ep.episodeNumber} matched ${bpHit.bp.label} (${completedEpisodes}/${toScan.length})`
        );
        continue; // Full `fp` is released immediately!
      }

      // 2) Did the intro change between episodes? Check against recent unmatched episodes!
      let forgedNewBp: SeasonBlueprint | null = null;
      const recentStart = Math.max(0, unmatchedPool.length - 8);
      for (let u = unmatchedPool.length - 1; u >= recentStart; u--) {
        if (cancelToken?.cancelled) throw new CancelledError();
        await yieldToEventLoop();
        const peer = unmatchedPool[u];
        const m = findSharedIntroBetweenPair(peer.fp, fp);
        if (m && m.avgSim >= 0.46 && m.snrMargin >= 0.33) {
          forgedNewBp = createNewBlueprint(
            peer.ep,
            peer.fp,
            m.startA,
            m.endA,
            ep,
            fp,
            m.startB,
            m.endB,
            m.avgSim
          );
          unmatchedPool.splice(u, 1);
          break;
        }
      }

      if (forgedNewBp) {
        // Back-check any other unmatched episodes against this newly discovered OP!
        for (let u = unmatchedPool.length - 1; u >= 0; u--) {
          if (cancelToken?.cancelled) throw new CancelledError();
          const candidate = unmatchedPool[u];
          const backHit = await matchAgainstBlueprints(candidate.fp, [forgedNewBp], cancelToken);
          if (backHit) {
            recordBlueprintMatch(
              forgedNewBp,
              candidate.ep,
              candidate.fp,
              backHit.match.start,
              backHit.match.end,
              backHit.match.avgSim,
              'blueprint',
              candidate.fp.offsetSec || 0
            );
            unmatchedPool.splice(u, 1);
          }
        }
        completedEpisodes++;
        const pct = Math.min(93, Math.round((completedEpisodes / toScan.length) * 88));
        emitUpdate(
          'blueprint-matching',
          pct,
          `${prefix}Discovered new blueprint ${forgedNewBp.label} at Ep ${ep.episodeNumber}!`
        );
        continue;
      }

      // 3) Still unmatched -> keep in rolling unmatched pool
      unmatchedPool.push(item);
      completedEpisodes++;
      const pct = Math.min(93, Math.round((completedEpisodes / toScan.length) * 88));
      emitUpdate(
        seasonBlueprints.length > 0 ? 'blueprint-matching' : 'discovering',
        pct,
        `${prefix}Checked Ep ${ep.episodeNumber} (${completedEpisodes}/${toScan.length})...`
      );

      // Evict oldest unmatched item if pool grows large (check chapter before releasing RAM)
      if (unmatchedPool.length > MAX_UNMATCHED_POOL) {
        const evicted = unmatchedPool.shift()!;
        const ch = await probeSegmentChapter(
          evicted.ep.filePath,
          maxSeconds,
          scanKind,
          evicted.ep.duration,
          cancelToken
        );
        const st = epStatusMap.get(evicted.ep.id);
        if (ch) {
          intros[evicted.ep.id] = ch;
          partialIntros[evicted.ep.id] = ch;
          if (st) {
            st.status = 'matched';
            st.intro = ch;
            st.method = 'chapter';
            st.blueprintLabel = 'Chapter';
          }
        } else if (st) {
          st.status = 'no-intro';
          st.note = `No matching ${noun} found`;
        }
      }
    }
  }

  // =========================================================================
  // PHASE 3: Final Rescue Pass + Chapter Fallback for remaining unmatched episodes
  // =========================================================================
  if (unmatchedPool.length > 0) {
    emitUpdate(
      'chapters',
      94,
      `${prefix}Verifying ${unmatchedPool.length} remaining episode${unmatchedPool.length > 1 ? 's' : ''}...`
    );
    for (const item of unmatchedPool) {
      if (cancelToken?.cancelled) throw new CancelledError();
      if (seasonBlueprints.length > 0) {
        const rescue = await matchAgainstBlueprints(item.fp, seasonBlueprints, cancelToken);
        if (rescue) {
          recordBlueprintMatch(
            rescue.bp,
            item.ep,
            null,
            rescue.match.start,
            rescue.match.end,
            rescue.match.avgSim,
            'blueprint',
            item.fp.offsetSec || 0
          );
          continue;
        }
      }
      // Fallback: embedded MKV/MP4 chapter markers
      const ch = await probeSegmentChapter(
        item.ep.filePath,
        maxSeconds,
        scanKind,
        item.ep.duration,
        cancelToken
      );
      const st = epStatusMap.get(item.ep.id);
      if (ch) {
        intros[item.ep.id] = ch;
        partialIntros[item.ep.id] = ch;
        if (st) {
          st.status = 'matched';
          st.intro = ch;
          st.method = 'chapter';
          st.blueprintLabel = 'Chapter';
        }
      } else if (st) {
        st.status = 'no-intro';
        st.note = `No repeated ${noun} detected`;
      }
    }
  }

  // Chronologically order this season's blueprints (`OP 1`, `OP 2` or `ED 1`, `ED 2`)
  seasonBlueprints.sort((a, b) => a.earliestOrderIndex - b.earliestOrderIndex);
  const multiIntroSeason = seasonBlueprints.length >= 2;
  seasonBlueprints.forEach((bp, idx) => {
    bp.label = `${tagPrefix} ${idx + 1}`;
    for (const epId of bp.matchedEpIds) {
      const seg = intros[epId];
      if (seg && seg.source === 'auto') {
        if (multiIntroSeason) {
          seg.label = bp.label;
        } else {
          delete seg.label;
        }
        partialIntros[epId] = seg;
      }
      const st = epStatusMap.get(epId);
      if (st) {
        st.blueprintLabel = bp.label;
        st.intro = intros[epId];
      }
    }
  });

  emitUpdate('done', 100, `${prefix}Season scan complete`);
  return {
    intros,
    distinctGroups: seasonBlueprints.length,
  };
}

export async function scanSeriesIntros(
  episodes: Episode[],
  maxMinutes = 6,
  onProgress?: (pct: number, msg: string, details?: IntroScanDetails) => void,
  cancelToken?: CancelToken,
  options?: ScanSeriesOptions
): Promise<Record<string, IntroSegment | undefined>> {
  const summary = await scanSeriesIntrosDetailed(
    episodes,
    maxMinutes,
    onProgress,
    cancelToken,
    options
  );
  return summary.intros;
}

export async function scanSeriesIntrosDetailed(
  episodes: Episode[],
  maxMinutes = 6,
  onProgress?: (pct: number, msg: string, details?: IntroScanDetails) => void,
  cancelToken?: CancelToken,
  options: ScanSeriesOptions = {}
): Promise<IntroScanSummary> {
  const startedAt = Date.now();
  const partialIntros = options.partialIntros || {};
  const intros: Record<string, IntroSegment | undefined> = {};
  const epStatusList: IntroEpisodeScanStatus[] = [];
  const epStatusMap = new Map<string, IntroEpisodeScanStatus>();
  const globalOrderByEpId = new Map<string, number>();

  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i];
    intros[ep.id] = undefined;
    globalOrderByEpId.set(ep.id, i);
    const entry: IntroEpisodeScanStatus = {
      episodeId: ep.id,
      episodeNumber: ep.episodeNumber,
      title: ep.title,
      season: ep.season,
      status: 'queued',
    };
    epStatusList.push(entry);
    epStatusMap.set(ep.id, entry);
  }

  const buckets = partitionEpisodesBySeason(episodes);
  const allBlueprints: SeasonBlueprint[] = [];
  const nextBlueprintIdRef = { current: 1 };

  const buildDetails = (
    phase: IntroScanDetails['phase'],
    activeSeason: string | undefined,
    seasonIndex: number
  ): IntroScanDetails => {
    let scannedCount = 0;
    let detectedCount = 0;
    let noIntroCount = 0;
    let errorCount = 0;
    for (const s of epStatusList) {
      if (s.status === 'matched' || s.status === 'manual') {
        scannedCount++;
        detectedCount++;
      } else if (s.status === 'no-intro') {
        scannedCount++;
        noIntroCount++;
      } else if (s.status === 'error') {
        scannedCount++;
        errorCount++;
      }
    }
    return {
      seriesId: options.seriesId || '',
      seriesTitle: options.seriesTitle || 'Series',
      scanKind: options.scanKind || 'intro',
      scopeSeason: options.scopeSeason,
      activeSeason,
      seasonIndex,
      totalSeasons: buckets.length,
      phase,
      startedAt,
      scannedCount,
      totalCount: episodes.length,
      detectedCount,
      noIntroCount,
      errorCount,
      blueprints: allBlueprints.map(toBlueprintInfo),
      episodes: epStatusList.map((e) => ({ ...e })),
    };
  };

  if (episodes.length === 0) {
    const emptyDetails = buildDetails('done', undefined, 0);
    onProgress?.(100, 'No episodes to scan', emptyDetails);
    return {
      intros,
      seasonsScanned: 0,
      distinctIntrosFound: 0,
      episodesDetected: 0,
      totalEpisodes: 0,
      details: emptyDetails,
    };
  }

  const scanKind = options.scanKind || 'intro';
  const maxSeconds =
    scanKind === 'outro'
      ? Math.max(180, Math.min(480, maxMinutes * 60))
      : Math.max(180, Math.min(900, maxMinutes * 60));
  const totalEpisodes = episodes.length;
  let processedEpisodes = 0;
  let totalDistinctGroups = 0;
  let lastEmitTs = 0;

  for (let bIdx = 0; bIdx < buckets.length; bIdx++) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const bucket = buckets[bIdx];
    const seasonLabel =
      buckets.length > 1
        ? `${bucket.name || `Season ${bIdx + 1}`} (${bIdx + 1}/${buckets.length})`
        : bucket.name;

    const sliceStart = (processedEpisodes / totalEpisodes) * 100;
    const sliceSpan = (bucket.episodes.length / totalEpisodes) * 100;

    const seasonResult = await scanSingleSeasonStreaming({
      episodes: bucket.episodes,
      seasonName: bucket.name,
      seasonBadge: seasonLabel,
      maxSeconds,
      scanKind,
      globalOrderByEpId,
      epStatusMap,
      allBlueprints,
      nextBlueprintIdRef,
      partialIntros,
      emitUpdate: (phase, seasonPct, msg) => {
        const now = Date.now();
        // Throttle super-rapid identical updates lightly while always emitting phase/completion events
        if (seasonPct < 100 && phase !== 'discovering' && now - lastEmitTs < 80) return;
        lastEmitTs = now;
        const overall = Math.min(99, Math.round(sliceStart + (seasonPct / 100) * sliceSpan));
        onProgress?.(overall, msg, buildDetails(phase, bucket.name || undefined, bIdx + 1));
      },
      cancelToken,
    });

    Object.assign(intros, seasonResult.intros);
    totalDistinctGroups += seasonResult.distinctGroups;
    processedEpisodes += bucket.episodes.length;
  }

  const foundCount = Object.values(intros).filter(Boolean).length;
  const pluralNoun = scanKind === 'outro' ? 'outros' : 'intros';
  const singleNoun = scanKind === 'outro' ? 'outro' : 'intro';
  let finalMsg: string;
  if (foundCount > 0) {
    if (buckets.length > 1) {
      finalMsg = `Detected ${pluralNoun} in ${foundCount}/${totalEpisodes} episodes across ${buckets.length} seasons${
        totalDistinctGroups > 1 ? ` (${totalDistinctGroups} blueprints)` : ''
      }`;
    } else if (totalDistinctGroups >= 2) {
      finalMsg = `Detected ${totalDistinctGroups} distinct ${pluralNoun} across ${foundCount} of ${totalEpisodes} episodes`;
    } else {
      finalMsg = `Detected ${singleNoun} in ${foundCount} of ${totalEpisodes} episodes`;
    }
  } else {
    finalMsg =
      episodes.length < 2
        ? `No ${singleNoun} chapter found (need at least 2 episodes to audio-match repeated ${pluralNoun})`
        : `No repeated ${singleNoun} detected (skipping disabled to protect episodes)`;
  }

  const finalDetails = buildDetails('done', undefined, buckets.length);
  onProgress?.(100, finalMsg, finalDetails);

  return {
    intros,
    seasonsScanned: buckets.length,
    distinctIntrosFound: totalDistinctGroups,
    episodesDetected: foundCount,
    totalEpisodes,
    details: finalDetails,
  };
}

export async function scanSeriesOutrosDetailed(
  episodes: Episode[],
  outroWindowMinutes = 4,
  onProgress?: (pct: number, msg: string, details?: IntroScanDetails) => void,
  cancelToken?: CancelToken,
  options: ScanSeriesOptions = {}
): Promise<IntroScanSummary> {
  return scanSeriesIntrosDetailed(episodes, outroWindowMinutes, onProgress, cancelToken, {
    ...options,
    scanKind: 'outro',
  });
}

/**
 * Lightning-fast (~1s) Blueprint check for newly auto-imported episodes:
 * extracts intro templates from up to 2 already-matched episodes in the same season
 * and matches ONLY the newly added episode(s), with chapter fallback.
 */
export async function scanNewEpisodesAgainstBlueprint(
  newEpisodes: Episode[],
  existingSeasonEpisodes: Episode[],
  maxMinutes = 6,
  cancelToken?: CancelToken
): Promise<Record<string, IntroSegment | undefined>> {
  const results: Record<string, IntroSegment | undefined> = {};
  if (newEpisodes.length === 0) return results;

  const maxSeconds = Math.max(180, Math.min(900, maxMinutes * 60));
  const refs = existingSeasonEpisodes
    .filter((e) => e.intro && e.intro.end - e.intro.start >= MIN_RESCUE_SECONDS)
    .slice(-2); // Most recent 2 matched episodes in that season (reflects the latest OP!)

  const templates: Array<{ fp: AudioFingerprint; label?: string }> = [];
  for (const ref of refs) {
    if (cancelToken?.cancelled) break;
    try {
      const pcm = await extractAudioPcm(ref.filePath, maxSeconds, cancelToken, false);
      const fp = computeFingerprint(pcm);
      if (ref.intro && fp.fineFrames > 0) {
        templates.push({
          fp: sliceFingerprint(fp, ref.intro.start, ref.intro.end),
          label: ref.intro.label,
        });
      }
    } catch {
      // ignore failed reference
    }
  }

  for (const ep of newEpisodes) {
    if (cancelToken?.cancelled) break;
    try {
      if (templates.length > 0) {
        const pcm = await extractAudioPcm(ep.filePath, maxSeconds, cancelToken, false);
        const fp = computeFingerprint(pcm);
        let bestMatch: { match: TemplateMatch; label?: string } | null = null;
        for (const t of templates) {
          const m = matchTemplateInEpisode(t.fp, fp);
          if (m && (!bestMatch || m.score > bestMatch.match.score)) {
            bestMatch = { match: m, label: t.label };
          }
        }
        if (bestMatch) {
          results[ep.id] = {
            start: Math.round(bestMatch.match.start * 10) / 10,
            end: Math.round(bestMatch.match.end * 10) / 10,
            confidence: Math.round(Math.min(0.99, Math.max(0.68, bestMatch.match.avgSim * 1.12)) * 100) / 100,
            source: 'auto',
            ...(bestMatch.label ? { label: bestMatch.label } : {}),
          };
          continue;
        }
      }
      const ch = await probeSegmentChapter(ep.filePath, maxSeconds, 'intro', ep.duration, cancelToken);
      if (ch) results[ep.id] = ch;
    } catch {
      // skip gracefully
    }
  }

  return results;
}
