import { spawn } from 'child_process';
import os from 'os';
import { getFfmpegPath, getFfprobePath } from './binaries';
import { Episode, IntroSegment } from './types';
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

export interface AudioFingerprint {
  fineFrames: number;
  fineVectors: Float32Array; // flat [fineFrames * NUM_BANDS]
  fineActive: Uint8Array;
  fineFlux: Float32Array; // temporal spectral change per fine frame
  coarseFrames: number;
  coarseVectors: Float32Array; // flat [coarseFrames * NUM_BANDS]
  coarseActive: Uint8Array;
}

interface BackgroundStats {
  mean: number;
  std: number;
  coarseMean: number;
}

interface PairMatch {
  startA: number; // seconds in A
  endA: number;
  startB: number; // seconds in B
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
}

function extractAudioPcm(
  filePath: string,
  maxSeconds: number,
  cancelToken?: CancelToken
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    if (cancelToken?.cancelled) return reject(new CancelledError());
    const ffmpeg = getFfmpegPath();
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-t',
      String(maxSeconds),
      '-i',
      filePath,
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

    const proc = spawn(ffmpeg, args, { windowsHide: true });
    cancelToken?.registerProcess(proc);
    const chunks: Buffer[] = [];
    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', (err) => {
      cancelToken?.unregisterProcess(proc);
      reject(err);
    });
    proc.on('close', () => {
      cancelToken?.unregisterProcess(proc);
      if (cancelToken?.cancelled) return reject(new CancelledError());
      const buf = Buffer.concat(chunks);
      const samples = Math.floor(buf.length / 2);
      const out = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        out[i] = buf.readInt16LE(i * 2) / 32768;
      }
      resolve(out);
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

function isIntroChapterTitle(rawTitle: string): boolean {
  const cleaned = rawTitle
    .replace(/[\[\]()]/g, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 40) return false;
  return INTRO_CHAPTER_PATTERNS.some((re) => re.test(cleaned));
}

function probeIntroChapter(
  filePath: string,
  maxSeconds: number,
  cancelToken?: CancelToken
): Promise<IntroSegment | undefined> {
  return new Promise((resolve) => {
    if (cancelToken?.cancelled) return resolve(undefined);
    const ffprobe = getFfprobePath();
    const args = [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_chapters',
      filePath,
    ];
    const proc = spawn(ffprobe, args, { windowsHide: true });
    cancelToken?.registerProcess(proc);
    let stdout = '';
    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.on('error', () => {
      cancelToken?.unregisterProcess(proc);
      resolve(undefined);
    });
    proc.on('close', (code) => {
      cancelToken?.unregisterProcess(proc);
      if (cancelToken?.cancelled || code !== 0 || !stdout.trim()) {
        return resolve(undefined);
      }
      try {
        const parsed = JSON.parse(stdout);
        const chapters: any[] = Array.isArray(parsed?.chapters) ? parsed.chapters : [];
        for (const ch of chapters) {
          const title = String(ch?.tags?.title || ch?.tags?.TITLE || '').trim();
          if (!isIntroChapterTitle(title)) continue;
          const start = parseFloat(ch.start_time);
          const end = parseFloat(ch.end_time);
          if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
          const dur = end - start;
          if (start >= 0 && start < maxSeconds && dur >= 15 && dur <= 180) {
            return resolve({
              start: Math.round(start * 10) / 10,
              end: Math.round(end * 10) / 10,
              confidence: 0.9,
              source: 'auto',
              label: 'Chapter',
            });
          }
        }
      } catch {
        // ignore parse errors
      }
      resolve(undefined);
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
      // True log(power + eps) makes gain scaling an exact additive offset that cancels out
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

  // Cepstral/Spectral Mean Normalization (CMN) across active frames:
  // strips pink-noise 1/f spectral tilt & per-episode EQ/codec bias so random audio correlates ~0.0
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

  // Temporal spectral flux (L2 distance over 200ms) distinguishes dynamic music from static hum/rain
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

/**
 * Local ±100ms (±1 fine frame) jitter-tolerant frame similarity.
 * Absorbs sub-frame alignment offsets and slight encoder drift cleanly.
 */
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

/**
 * Measures true signed empirical background similarity (mean + std) between two fingerprints
 * using the exact same jitter similarity metric on non-aligned frame pairs.
 */
function estimateBackground(fpA: AudioFingerprint, fpB: AudioFingerprint): BackgroundStats {
  const lenA = fpA.fineFrames;
  const lenB = fpB.fineFrames;
  if (lenA < 60 || lenB < 60) {
    return { mean: 0.1, std: 0.16, coarseMean: 0.02 };
  }

  let sum = 0;
  let sumSq = 0;
  let count = 0;
  const stepA = Math.max(10, Math.floor(lenA / 28));
  const stepB = Math.max(10, Math.floor(lenB / 28));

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
  const cStepA = Math.max(2, Math.floor(fpA.coarseFrames / 24));
  const cStepB = Math.max(2, Math.floor(fpB.coarseFrames / 24));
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
  const variance = count > 1 ? Math.max(0.005, sumSq / count - mean * mean) : 0.025;
  const std = Math.sqrt(variance);
  const coarseMean = coarseCount > 0 ? coarseSum / coarseCount : 0.02;

  return { mean, std, coarseMean };
}

/**
 * Evaluates a specific fine diagonal (j = i + deltaF) and returns the best contiguous
 * intro match on that diagonal, with edge-spike trimming and strict silence/static guards.
 */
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

  const frameThresh = relaxedTemplateMode
    ? Math.max(0.34, bg.mean + Math.max(0.2, 1.25 * bg.std))
    : Math.max(0.38, bg.mean + Math.max(0.22, 1.4 * bg.std));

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

    // Estimate the core similarity of this matched run (middle 60%) so edges snap sharply
    // when transitioning between a high-similarity OP (~0.90) and dialogue/title card (~0.40).
    const rawLen = lastHit - runStart + 1;
    let edgeThresh = frameThresh;
    if (rawLen >= 40) {
      const midStart = runStart + Math.floor(rawLen * 0.2);
      const midEnd = lastHit - Math.floor(rawLen * 0.2);
      const coreSims: number[] = [];
      for (let k = midStart; k <= midEnd; k++) {
        if (actives[k]) coreSims.push(sims[k]);
      }
      if (coreSims.length >= 10) {
        coreSims.sort((a, b) => a - b);
        const coreMedian = coreSims[Math.floor(coreSims.length * 0.5)];
        edgeThresh = Math.max(frameThresh, bg.mean + (coreMedian - bg.mean) * 0.58);
      }
    }

    const isEdgeHit = (k: number): number => (actives[k] && sims[k] >= edgeThresh ? 1 : 0);

    // Step A: Trim weak trailing/leading islands or post-OP dialogue tails using adaptive edgeThresh
    let trimmedStart = runStart;
    let trimmedEnd = lastHit;
    const edgeWindow = 20; // 2.0s window

    while (trimmedEnd - trimmedStart + 1 >= edgeWindow) {
      let edgeHits = 0;
      for (let k = trimmedStart; k < trimmedStart + edgeWindow; k++) edgeHits += isEdgeHit(k);
      if (edgeHits >= 11) break; // >= 55% sustained strong-match density in first 2.0s
      trimmedStart++;
    }
    while (trimmedEnd - trimmedStart + 1 >= edgeWindow) {
      let edgeHits = 0;
      for (let k = trimmedEnd - edgeWindow + 1; k <= trimmedEnd; k++) edgeHits += isEdgeHit(k);
      if (edgeHits >= 11) break; // >= 55% sustained strong-match density in last 2.0s
      trimmedEnd--;
    }

    // Step B: Fine-trim isolated 1-2 frame edge spikes so start/end snap to 0.1s precision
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

    // Step C: Advance to exact first/last frame exceeding edgeThresh inside the trimmed window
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
      const zScore = snrMargin / Math.max(0.08, bg.std);
      const avgFlux = fluxSum / Math.max(1, activeCount);
      const runSec = runLen / FINE_FPS;

      const isShort = runSec < 40;
      const minActiveRatio = relaxedTemplateMode ? 0.45 : 0.52;
      const minHitRatio = relaxedTemplateMode
        ? isShort
          ? 0.56
          : 0.48
        : isShort
        ? 0.65
        : 0.56;
      const minAvgSim = relaxedTemplateMode
        ? isShort
          ? 0.42
          : 0.36
        : isShort
        ? 0.48
        : 0.41;
      const minSnr = relaxedTemplateMode
        ? isShort
          ? 0.3
          : 0.25
        : isShort
        ? 0.36
        : 0.29;
      const minZ = relaxedTemplateMode ? 1.9 : 2.15;
      const minFlux = 0.14; // Blocks flat digital silence, steady hum, static rain/wind

      if (
        activeRatio >= minActiveRatio &&
        hitRatio >= minHitRatio &&
        avgSim >= minAvgSim &&
        snrMargin >= minSnr &&
        zScore >= minZ &&
        avgFlux >= minFlux
      ) {
        // Diagonal ridge sharpness: a real intro matches ONLY at the aligned offset,
        // whereas static ambience/rain/hum forms a flat high-similarity block across all shifts.
        const fineStartA = iStart + trimmedStart;
        const fineEndA = iStart + trimmedEnd;
        const fineStartB = fineStartA + deltaF;
        const fineEndB = fineEndA + deltaF;
        const offShifts = [-45, -25, 25, 45]; // ±2.5s and ±4.5s inside matched window
        let offSum = 0;
        let offCount = 0;
        const offStep = Math.max(2, Math.floor(runLen / 60));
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

        // Macro-temporal spectral diversity at 1.0s coarse scale:
        // verifies the intro's melody/harmony actually evolves over 2–7s instead of static noise/drone.
        const cStartA = Math.max(0, Math.floor(fineStartA / COARSE_STRIDE));
        const cEndA = Math.min(fpA.coarseFrames - 1, Math.floor(fineEndA / COARSE_STRIDE));
        let selfSimSum = 0;
        let selfSimCount = 0;
        const coarseShifts = [4, 8, 14]; // 2.0s, 4.0s, 7.0s apart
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

        const minRidge = relaxedTemplateMode ? 0.18 : 0.22;
        const minDiversity = relaxedTemplateMode ? 0.18 : 0.2;

        if (ridgeContrast >= minRidge && coarseDiversity >= minDiversity) {
          // Gentle preference for canonical anime/TV opening durations (45s–135s) over tiny accidental coincidences
          const durationBonus = runSec >= 45 && runSec <= 135 ? 1.15 : 1.0;
          const effectiveSeconds = hitCount / FINE_FPS;
          const score = effectiveSeconds * avgSim * snrMargin * durationBonus;

          // Frame k's Hann window covers [k/FINE_FPS .. k/FINE_FPS + FFT_SIZE/SAMPLE_RATE],
          // so its acoustic center is at +halfWindowSec (+0.128s).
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

/**
 * Finds the best shared intro segment between two episodes across the FULL scan window.
 * Stage 1: Ultra-fast 2fps coarse diagonal sweep.
 * Stage 2: Exact 10fps (0.1s) fine alignment on the top candidate diagonals.
 */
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
  const coarseThresh = Math.max(0.28, bg.coarseMean + 0.22);
  const minCoarseHits = Math.max(9, Math.round(minSeconds * 0.45));

  // Full shift range covering the entire scan window (never artificially capped!)
  const maxShiftC = Math.max(fpA.coarseFrames, fpB.coarseFrames) - minCoarseOverlap;

  const topCandidates: Array<{ deltaC: number; coarseScore: number }> = [];

  for (let deltaC = -maxShiftC; deltaC <= maxShiftC; deltaC++) {
    const iStart = Math.max(0, -deltaC);
    const iEnd = Math.min(fpA.coarseFrames, fpB.coarseFrames - deltaC);
    if (iEnd - iStart < minCoarseOverlap) continue;

    // Step every 2 coarse frames (1.0s) along this diagonal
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

  // Pick up to 6 distinct peak diagonals separated by >= 4 seconds (8 coarse frames)
  topCandidates.sort((a, b) => b.coarseScore - a.coarseScore);
  const selectedDeltas: number[] = [];
  for (const cand of topCandidates) {
    if (selectedDeltas.every((d) => Math.abs(d - cand.deltaC) >= 8)) {
      selectedDeltas.push(cand.deltaC);
      if (selectedDeltas.length >= 6) break;
    }
  }

  let bestMatch: PairMatch | null = null;

  for (const deltaC of selectedDeltas) {
    const centerDeltaF = deltaC * COARSE_STRIDE;

    // Quickly pinpoint the best 0.1s fine offset in [centerDeltaF - 5 .. centerDeltaF + 5]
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
        if (s > 0.32) probeScore += s;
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

/**
 * Slices a verified intro interval [startSec, endSec] out of an episode's fingerprint
 * so it can be matched directly as a known template against unmatched episodes in the season.
 */
function sliceFingerprint(
  fp: AudioFingerprint,
  startSec: number,
  endSec: number
): AudioFingerprint {
  const fStart = Math.max(0, Math.min(fp.fineFrames - 1, Math.round(startSec * FINE_FPS)));
  const fEnd = Math.max(fStart + 1, Math.min(fp.fineFrames, Math.round(endSec * FINE_FPS)));
  const fineFrames = fEnd - fStart;

  const fineVectors = fp.fineVectors.subarray(fStart * NUM_BANDS, fEnd * NUM_BANDS);
  const fineActive = fp.fineActive.subarray(fStart, fEnd);
  const fineFlux = fp.fineFlux.subarray(fStart, fEnd);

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

/**
 * Slides a confirmed intro template across a target episode's full scan window.
 * Used to rescue missed edge-case episodes (voiceover over OP, long cold open,
 * or a finale that brings back an earlier OP!).
 */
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
  const coarseThresh = Math.max(0.24, bg.coarseMean + 0.2);
  const minCoarseOverlap = Math.round(minMatchSec * COARSE_FPS);
  const minCoarseHits = Math.max(8, Math.round(minMatchSec * 0.38));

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
        if (s > 0.28) probe += s;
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

/**
 * Extracts an implicit season label from an episode filename/title when episodes
 * weren't organized into season subfolders (e.g., Show.S01E01.mkv & Show.S02E01.mkv).
 */
function inferSeasonFromTitle(title: string): string | null {
  const m1 = title.match(/\bS(\d{1,2})\s*E\d{1,4}\b/i);
  if (m1) return `Season ${parseInt(m1[1], 10)}`;

  const m2 = title.match(/\b(\d{1,2})x\d{1,4}\b/i);
  if (m2) return `Season ${parseInt(m2[1], 10)}`;

  const m3 = title.match(/\bSeason\s*(\d{1,2})\b/i);
  if (m3) return `Season ${parseInt(m3[1], 10)}`;

  return null;
}

/**
 * Partitions a series's episodes into independent per-season scan buckets.
 * 1. If explicit `ep.season` tags exist (from season subfolders), always partition by `ep.season`.
 * 2. Otherwise, if filenames carry >=2 distinct season tokens (e.g. S01 / S02), partition by those.
 * 3. Otherwise, treat as one season (where multi-OP graph clustering still catches every OP change!).
 */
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

interface IntervalObservation {
  start: number;
  end: number;
  avgSim: number;
  snrMargin: number;
  score: number;
}

interface OccurrenceNode {
  id: number;
  epIdx: number;
  start: number;
  end: number;
  observations: IntervalObservation[];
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
 * Generates smart symmetric pair indices (i < j) within a single season:
 * - For N <= 10: all pairs (exhaustive & instant!)
 * - For larger seasons: dense local neighbors (catches OP changes every 2+ eps!)
 *   + medium skip neighbors (bridges recap/no-OP episodes) + evenly-spaced season anchors
 *   (catches returning OPs like OP 1 returning on the finale!).
 */
function buildSmartSeasonPairs(n: number): Array<[number, number]> {
  const seen = new Set<number>();
  const pairs: Array<[number, number]> = [];

  const addPair = (a: number, b: number) => {
    if (a === b || a < 0 || b < 0 || a >= n || b >= n) return;
    const i = a < b ? a : b;
    const j = a < b ? b : a;
    const key = i * n + j;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([i, j]);
  };

  if (n <= 10) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        addPair(i, j);
      }
    }
    return pairs;
  }

  // Local neighbors + medium skips for every episode
  const localOffsets = [1, 2, 3, 4, 6, 10];
  for (let i = 0; i < n; i++) {
    for (const off of localOffsets) {
      if (i + off < n) addPair(i, i + off);
    }
  }

  // Up to 6 evenly spaced season anchors (connected to each other & nearby episodes)
  const anchorCount = Math.min(6, Math.max(3, Math.floor(n / 6)));
  const anchors: number[] = [];
  for (let k = 0; k < anchorCount; k++) {
    const idx = Math.round((k * (n - 1)) / Math.max(1, anchorCount - 1));
    if (!anchors.includes(idx)) anchors.push(idx);
  }
  for (let a = 0; a < anchors.length; a++) {
    for (let b = a + 1; b < anchors.length; b++) {
      addPair(anchors[a], anchors[b]);
    }
  }
  for (let i = 0; i < n; i++) {
    // Connect each episode to its nearest anchor before & after
    for (const anchor of anchors) {
      if (Math.abs(anchor - i) <= Math.ceil(n / anchorCount)) {
        addPair(i, anchor);
      }
    }
  }

  return pairs;
}

/**
 * Extracts audio fingerprints concurrently with bounded worker parallelism and full cancellation.
 */
async function fingerprintEpisodesParallel(
  episodes: Episode[],
  maxSeconds: number,
  onEpisodeDone: (doneCount: number, total: number, ep: Episode) => void,
  cancelToken?: CancelToken
): Promise<Array<{ ep: Episode; fp: AudioFingerprint } | null>> {
  const results: Array<{ ep: Episode; fp: AudioFingerprint } | null> = new Array(
    episodes.length
  ).fill(null);

  const concurrency = Math.min(3, Math.max(1, Math.floor(os.cpus().length / 2)), episodes.length);
  let nextIdx = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      if (cancelToken?.cancelled) throw new CancelledError();
      const idx = nextIdx++;
      if (idx >= episodes.length) break;
      const ep = episodes[idx];
      try {
        const pcm = await extractAudioPcm(ep.filePath, maxSeconds, cancelToken);
        if (cancelToken?.cancelled) throw new CancelledError();
        const fp = computeFingerprint(pcm);
        results[idx] = { ep, fp };
      } catch (err) {
        if (err instanceof CancelledError || cancelToken?.cancelled) {
          throw new CancelledError();
        }
        console.warn(`Intro fingerprint failed for ${ep.title}:`, err);
      }
      completed++;
      onEpisodeDone(completed, episodes.length, ep);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

/**
 * Smartly scans a single season independently, automatically detecting:
 * - Multiple distinct intros if the OP changes mid-season between episodes (OP 1, OP 2, OP 3...)
 * - Shifted cold opens across the full scan window
 * - Brief voiceovers / pauses inside intros
 * - Finale episodes that bring back an earlier OP
 * - Episodes with genuinely NO intro (strictly protected against false positives)
 * - Embedded MKV/MP4 chapter markers as fallback for 1-episode seasons or unique one-off OPs
 */
async function scanSingleSeason(
  episodes: Episode[],
  seasonLabel: string,
  maxSeconds: number,
  onProgress: (seasonPct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<{
  intros: Record<string, IntroSegment | undefined>;
  distinctGroups: number;
}> {
  const intros: Record<string, IntroSegment | undefined> = {};
  for (const ep of episodes) {
    intros[ep.id] = undefined;
  }

  const prefix = seasonLabel ? `[${seasonLabel}] ` : '';

  if (episodes.length === 0) {
    return { intros, distinctGroups: 0 };
  }

  // Single-episode season (e.g. OVA, Movie, or Season 2 Ep 1): probe embedded chapter markers
  if (episodes.length === 1) {
    if (cancelToken?.cancelled) throw new CancelledError();
    onProgress(50, `${prefix}Checking chapter markers for Episode ${episodes[0].episodeNumber}...`);
    const chapterIntro = await probeIntroChapter(episodes[0].filePath, maxSeconds, cancelToken);
    if (chapterIntro) {
      intros[episodes[0].id] = chapterIntro;
    }
    onProgress(100, `${prefix}Finished single-episode check`);
    return { intros, distinctGroups: chapterIntro ? 1 : 0 };
  }

  // Step 1: Parallel audio fingerprinting (0% .. 50%)
  const rawFingerprints = await fingerprintEpisodesParallel(
    episodes,
    maxSeconds,
    (done, total, ep) => {
      const pct = Math.round((done / total) * 50);
      onProgress(pct, `${prefix}Fingerprinting Ep ${ep.episodeNumber} (${done}/${total})...`);
    },
    cancelToken
  );

  const valid = rawFingerprints.filter(
    (item): item is { ep: Episode; fp: AudioFingerprint } =>
      Boolean(item && item.fp.fineFrames > 0)
  );

  if (valid.length < 2) {
    // Fallback to chapter probe if audio couldn't be extracted
    for (const ep of episodes) {
      if (cancelToken?.cancelled) throw new CancelledError();
      const ch = await probeIntroChapter(ep.filePath, maxSeconds, cancelToken);
      if (ch) intros[ep.id] = ch;
    }
    return { intros, distinctGroups: Object.values(intros).some(Boolean) ? 1 : 0 };
  }

  // Step 2: Smart neighbor + anchor pairwise matching (50% .. 78%)
  const pairs = buildSmartSeasonPairs(valid.length);
  const uf = new UnionFind();
  const nodesByEp: OccurrenceNode[][] = Array.from({ length: valid.length }, () => []);
  const allNodes: OccurrenceNode[] = [];

  const getOrCreateNode = (
    epIdx: number,
    obs: IntervalObservation
  ): OccurrenceNode => {
    const existingList = nodesByEp[epIdx];
    for (const node of existingList) {
      if (intervalsOverlapEnough(node.start, node.end, obs.start, obs.end)) {
        node.observations.push(obs);
        // Update running representative bounds via weighted median
        node.start = weightedMedian(
          node.observations.map((o) => ({ value: o.start, weight: o.score }))
        );
        node.end = weightedMedian(
          node.observations.map((o) => ({ value: o.end, weight: o.score }))
        );
        return node;
      }
    }
    const id = uf.makeSet();
    const created: OccurrenceNode = {
      id,
      epIdx,
      start: obs.start,
      end: obs.end,
      observations: [obs],
    };
    existingList.push(created);
    allNodes.push(created);
    return created;
  };

  for (let p = 0; p < pairs.length; p++) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const [i, j] = pairs[p];
    if (p % 4 === 0 || p === pairs.length - 1) {
      const pct = 50 + Math.round(((p + 1) / pairs.length) * 28);
      onProgress(
        pct,
        `${prefix}Analyzing intros across ${valid.length} episodes (${p + 1}/${pairs.length})...`
      );
    }

    const match = findSharedIntroBetweenPair(valid[i].fp, valid[j].fp);
    if (!match) continue;

    const nodeA = getOrCreateNode(i, {
      start: match.startA,
      end: match.endA,
      avgSim: match.avgSim,
      snrMargin: match.snrMargin,
      score: match.score,
    });
    const nodeB = getOrCreateNode(j, {
      start: match.startB,
      end: match.endB,
      avgSim: match.avgSim,
      snrMargin: match.snrMargin,
      score: match.score,
    });
    uf.union(nodeA.id, nodeB.id);
  }

  // Step 3: Cluster connected components into distinct Intro Groups (OP 1, OP 2, OP 3...)
  interface IntroGroup {
    id: number;
    members: Map<
      number,
      {
        start: number;
        end: number;
        avgSim: number;
        snrMargin: number;
        scoreSum: number;
        edgeCount: number;
      }
    >;
    medianDuration: number;
    meanSim: number;
    meanSnr: number;
    strength: number;
    earliestEpIdx: number;
    label?: string;
  }

  const rawGroups = new Map<number, OccurrenceNode[]>();
  for (const node of allNodes) {
    const root = uf.find(node.id);
    const list = rawGroups.get(root) || [];
    list.push(node);
    rawGroups.set(root, list);
  }

  const candidateGroups: IntroGroup[] = [];
  let nextGroupId = 1;

  for (const groupNodes of rawGroups.values()) {
    const members = new Map<
      number,
      {
        start: number;
        end: number;
        avgSim: number;
        snrMargin: number;
        scoreSum: number;
        edgeCount: number;
      }
    >();

    for (const node of groupNodes) {
      const start = weightedMedian(
        node.observations.map((o) => ({ value: o.start, weight: o.score }))
      );
      const end = weightedMedian(
        node.observations.map((o) => ({ value: o.end, weight: o.score }))
      );
      const scoreSum = node.observations.reduce((a, o) => a + o.score, 0);
      const avgSim =
        node.observations.reduce((a, o) => a + o.avgSim * o.score, 0) /
        Math.max(1e-6, scoreSum);
      const snrMargin =
        node.observations.reduce((a, o) => a + o.snrMargin * o.score, 0) /
        Math.max(1e-6, scoreSum);

      const prev = members.get(node.epIdx);
      if (!prev || scoreSum > prev.scoreSum) {
        members.set(node.epIdx, {
          start,
          end,
          avgSim,
          snrMargin,
          scoreSum,
          edgeCount: node.observations.length,
        });
      }
    }

    if (members.size < 2) continue;

    // Validate cluster coherence using its OWN duration median (never mixed with other OPs!)
    const durations = Array.from(members.values())
      .map((m) => m.end - m.start)
      .sort((a, b) => a - b);
    const medianDuration = durations[Math.floor(durations.length / 2)];

    // Prune wild outlier edges (> 20s off cluster median) unless strongly matched
    for (const [epIdx, m] of Array.from(members.entries())) {
      const dur = m.end - m.start;
      if (Math.abs(dur - medianDuration) > 20 && m.avgSim < 0.65) {
        members.delete(epIdx);
      }
    }
    if (members.size < 2) continue;

    const vals = Array.from(members.values());
    const meanSim = vals.reduce((a, m) => a + m.avgSim, 0) / vals.length;
    const meanSnr = vals.reduce((a, m) => a + m.snrMargin, 0) / vals.length;

    // 2-episode clusters are allowed (handles 2-ep seasons & 2-ep special OP switches!)
    // with a clean confidence check to guard against random coincidence
    if (members.size === 2) {
      if (meanSim < 0.48 || meanSnr < 0.35 || medianDuration < MIN_INTRO_SECONDS) {
        continue;
      }
    }

    const durPref = medianDuration >= 45 && medianDuration <= 135 ? 1.25 : 1.0;
    const strength = members.size * medianDuration * meanSim * meanSnr * durPref;
    const earliestEpIdx = Math.min(...Array.from(members.keys()));

    candidateGroups.push({
      id: nextGroupId++,
      members,
      medianDuration,
      meanSim,
      meanSnr,
      strength,
      earliestEpIdx,
    });
  }

  // Resolve per-episode conflicts (e.g., if episodes share both a 22s recap AND a 90s OP, the 90s OP wins)
  candidateGroups.sort((a, b) => b.strength - a.strength);
  const assignedEpToGroup = new Map<
    number,
    {
      group: IntroGroup;
      start: number;
      end: number;
      confidence: number;
      score: number;
    }
  >();

  for (const group of candidateGroups) {
    for (const [epIdx, m] of group.members.entries()) {
      const existing = assignedEpToGroup.get(epIdx);
      const confidence = Math.min(0.99, Math.max(0.68, m.avgSim * 1.08));
      const candidateWeight = group.strength + m.scoreSum;
      if (!existing || candidateWeight > existing.score) {
        assignedEpToGroup.set(epIdx, {
          group,
          start: m.start,
          end: m.end,
          confidence,
          score: candidateWeight,
        });
      }
    }
  }

  // Keep only groups that still own >= 2 episodes after conflict resolution
  const activeGroupIds = new Map<number, number[]>();
  for (const [epIdx, assignment] of assignedEpToGroup.entries()) {
    const list = activeGroupIds.get(assignment.group.id) || [];
    list.push(epIdx);
    activeGroupIds.set(assignment.group.id, list);
  }

  const finalGroups = candidateGroups
    .filter((g) => (activeGroupIds.get(g.id)?.length || 0) >= 2)
    .sort((a, b) => {
      const minA = Math.min(...(activeGroupIds.get(a.id) || [9999]));
      const minB = Math.min(...(activeGroupIds.get(b.id) || [9999]));
      return minA - minB;
    });

  // Remove any stale assignments from dropped groups
  const validGroupIdSet = new Set(finalGroups.map((g) => g.id));
  for (const [epIdx, assignment] of Array.from(assignedEpToGroup.entries())) {
    if (!validGroupIdSet.has(assignment.group.id)) {
      assignedEpToGroup.delete(epIdx);
    }
  }

  // Step 4: Template Selection & Smart Rescue Pass for Unmatched Episodes (78% .. 94%)
  // Tests every unmatched episode against representative medoid templates from ALL discovered OPs
  // (catches voiceover-heavy OPs, long cold opens, shortened OPs, and finale OP 1 callbacks!)
  if (finalGroups.length > 0) {
    const groupTemplates: Array<{ group: IntroGroup; templates: AudioFingerprint[] }> = [];

    for (const group of finalGroups) {
      const ownedIndices = activeGroupIds.get(group.id) || [];
      const ranked = ownedIndices
        .map((epIdx) => {
          const m = group.members.get(epIdx)!;
          const durPenalty = Math.abs(m.end - m.start - group.medianDuration);
          return {
            epIdx,
            start: m.start,
            end: m.end,
            rank: m.scoreSum / (1 + durPenalty * 0.08),
          };
        })
        .sort((a, b) => b.rank - a.rank);

      // Pick up to 2 diverse medoid templates per OP group
      const templates: AudioFingerprint[] = [];
      for (const r of ranked.slice(0, 2)) {
        templates.push(sliceFingerprint(valid[r.epIdx].fp, r.start, r.end));
      }
      groupTemplates.push({ group, templates });
    }

    const unmatchedIndices: number[] = [];
    for (let i = 0; i < valid.length; i++) {
      if (!assignedEpToGroup.has(i)) unmatchedIndices.push(i);
    }

    for (let u = 0; u < unmatchedIndices.length; u++) {
      if (cancelToken?.cancelled) throw new CancelledError();
      const epIdx = unmatchedIndices[u];
      const pct = 78 + Math.round(((u + 1) / Math.max(1, unmatchedIndices.length)) * 14);
      onProgress(
        pct,
        `${prefix}Verifying Episode ${valid[epIdx].ep.episodeNumber} against detected intros...`
      );

      let bestRescue: {
        group: IntroGroup;
        match: TemplateMatch;
      } | null = null;

      for (const { group, templates } of groupTemplates) {
        for (const tmpl of templates) {
          const m = matchTemplateInEpisode(tmpl, valid[epIdx].fp);
          if (m && (!bestRescue || m.score > bestRescue.match.score)) {
            bestRescue = { group, match: m };
          }
        }
      }

      if (bestRescue) {
        const confidence = Math.min(0.99, Math.max(0.66, bestRescue.match.avgSim * 1.08));
        assignedEpToGroup.set(epIdx, {
          group: bestRescue.group,
          start: bestRescue.match.start,
          end: bestRescue.match.end,
          confidence,
          score: bestRescue.match.score,
        });
      }
    }
  }

  // Assign chronological OP labels ("OP 1", "OP 2", ...) when multiple distinct intros exist in this season
  const multiIntroSeason = finalGroups.length >= 2;
  finalGroups.forEach((group, idx) => {
    group.label = multiIntroSeason ? `OP ${idx + 1}` : undefined;
  });

  // Write audio-detected intros into result map
  for (const [epIdx, assignment] of assignedEpToGroup.entries()) {
    const ep = valid[epIdx].ep;
    const start = Math.round(assignment.start * 10) / 10;
    const end = Math.round(assignment.end * 10) / 10;
    if (end - start >= MIN_RESCUE_SECONDS) {
      intros[ep.id] = {
        start,
        end,
        confidence: Math.round(assignment.confidence * 100) / 100,
        source: 'auto',
        ...(assignment.group.label ? { label: assignment.group.label } : {}),
      };
    }
  }

  // Step 5: Smart embedded chapter fallback for any episode still without an intro
  // (e.g., an episode with a unique one-off special OP that has an MKV "Opening" / "OP" chapter)
  const stillMissing = episodes.filter((ep) => !intros[ep.id]);
  if (stillMissing.length > 0) {
    onProgress(95, `${prefix}Checking chapter markers for remaining episodes...`);
    for (const ep of stillMissing) {
      if (cancelToken?.cancelled) throw new CancelledError();
      const ch = await probeIntroChapter(ep.filePath, maxSeconds, cancelToken);
      if (ch) {
        intros[ep.id] = ch;
      }
    }
  }

  onProgress(100, `${prefix}Season scan complete`);
  return {
    intros,
    distinctGroups: finalGroups.length,
  };
}

/**
 * Smart multi-season & multi-OP intro scanner.
 * - Automatically partitions multi-season series so each season gets its own independent scan.
 * - Within each season, discovers multiple distinct intros (OP 1, OP 2, OP 3...) if the intro
 *   changes between episodes, rescues edge-case/late-cold-open episodes, and falls back to
 *   embedded MKV/MP4 chapter markers for singletons or one-off special OPs.
 * - Strictly guards against false positives on no-intro shows (CMN whitening + signed empirical
 *   background SNR + adaptive silence gating + temporal spectral flux check).
 */
export async function scanSeriesIntros(
  episodes: Episode[],
  maxMinutes = 6,
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<Record<string, IntroSegment | undefined>> {
  const summary = await scanSeriesIntrosDetailed(episodes, maxMinutes, onProgress, cancelToken);
  return summary.intros;
}

export async function scanSeriesIntrosDetailed(
  episodes: Episode[],
  maxMinutes = 6,
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<IntroScanSummary> {
  const intros: Record<string, IntroSegment | undefined> = {};
  for (const ep of episodes) {
    intros[ep.id] = undefined;
  }

  if (episodes.length === 0) {
    onProgress?.(100, 'No episodes to scan');
    return {
      intros,
      seasonsScanned: 0,
      distinctIntrosFound: 0,
      episodesDetected: 0,
      totalEpisodes: 0,
    };
  }

  const maxSeconds = Math.max(180, Math.min(900, maxMinutes * 60));
  const buckets = partitionEpisodesBySeason(episodes);
  const totalEpisodes = episodes.length;
  let processedEpisodes = 0;
  let totalDistinctGroups = 0;

  for (let bIdx = 0; bIdx < buckets.length; bIdx++) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const bucket = buckets[bIdx];
    const seasonLabel =
      buckets.length > 1
        ? `${bucket.name || `Season ${bIdx + 1}`} (${bIdx + 1}/${buckets.length})`
        : bucket.name;

    const sliceStart = (processedEpisodes / totalEpisodes) * 100;
    const sliceSpan = (bucket.episodes.length / totalEpisodes) * 100;

    const seasonResult = await scanSingleSeason(
      bucket.episodes,
      seasonLabel,
      maxSeconds,
      (seasonPct, msg) => {
        const overall = Math.min(99, Math.round(sliceStart + (seasonPct / 100) * sliceSpan));
        onProgress?.(overall, msg);
      },
      cancelToken
    );

    Object.assign(intros, seasonResult.intros);
    totalDistinctGroups += seasonResult.distinctGroups;
    processedEpisodes += bucket.episodes.length;
  }

  const foundCount = Object.values(intros).filter(Boolean).length;
  let finalMsg: string;
  if (foundCount > 0) {
    if (buckets.length > 1) {
      finalMsg = `Detected intros in ${foundCount}/${totalEpisodes} episodes across ${buckets.length} seasons${
        totalDistinctGroups > 1 ? ` (${totalDistinctGroups} unique OPs)` : ''
      }`;
    } else if (totalDistinctGroups >= 2) {
      finalMsg = `Detected ${totalDistinctGroups} distinct intros across ${foundCount} of ${totalEpisodes} episodes`;
    } else {
      finalMsg = `Detected intro in ${foundCount} of ${totalEpisodes} episodes`;
    }
  } else {
    finalMsg =
      episodes.length < 2
        ? 'No intro chapter found (need at least 2 episodes to audio-match repeated intros)'
        : 'No repeated intro detected (skipping disabled to protect episodes)';
  }

  onProgress?.(100, finalMsg);

  return {
    intros,
    seasonsScanned: buckets.length,
    distinctIntrosFound: totalDistinctGroups,
    episodesDetected: foundCount,
    totalEpisodes,
  };
}
