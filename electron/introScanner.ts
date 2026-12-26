import { spawn } from 'child_process';
import { getFfmpegPath } from './binaries';
import { Episode, IntroSegment } from './types';
import { CancelToken, CancelledError } from './watermarkDetector';

const SAMPLE_RATE = 4000; // 4 kHz mono
const FFT_SIZE = 512; // 128ms window
const HOP_SIZE = 800; // 0.2s per frame (5 fps)
const NUM_BANDS = 16;

// Precompute Hann window
const HANN = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

interface AudioFingerprint {
  vectors: Float32Array[];
  activeFlags: Uint8Array; // 1 if non-silent audio frame, 0 if silent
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

function computeFingerprint(pcm: Float32Array): AudioFingerprint {
  const vectors: Float32Array[] = [];
  const activeList: number[] = [];
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);
  const half = FFT_SIZE / 2;

  const edges: number[] = [];
  for (let b = 0; b <= NUM_BANDS; b++) {
    const ratio = b / NUM_BANDS;
    edges.push(Math.max(1, Math.round(Math.pow(half, ratio))));
  }

  for (let offset = 0; offset + FFT_SIZE <= pcm.length; offset += HOP_SIZE) {
    let rmsSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = pcm[offset + i];
      rmsSq += s * s;
      real[i] = s * HANN[i];
      imag[i] = 0;
    }
    const rms = Math.sqrt(rmsSq / FFT_SIZE);
    const isActive = rms > 0.008 ? 1 : 0; // Ignore dead silence so silent scenes never false-match

    fft(real, imag);

    const vec = new Float32Array(NUM_BANDS);
    let mean = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      const startBin = edges[b];
      const endBin = Math.max(startBin + 1, edges[b + 1]);
      let energy = 0;
      for (let k = startBin; k < endBin && k < half; k++) {
        energy += real[k] * real[k] + imag[k] * imag[k];
      }
      const val = Math.log1p(energy / (endBin - startBin));
      vec[b] = val;
      mean += val;
    }
    mean /= NUM_BANDS;

    let normSq = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      vec[b] -= mean;
      normSq += vec[b] * vec[b];
    }
    const norm = Math.sqrt(normSq);
    if (norm > 1e-6) {
      for (let b = 0; b < NUM_BANDS; b++) vec[b] /= norm;
    }

    vectors.push(vec);
    activeList.push(isActive);
  }

  return {
    vectors,
    activeFlags: Uint8Array.from(activeList),
  };
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

interface PairMatch {
  startA: number;
  endA: number;
  startB: number;
  endB: number;
  avgSim: number;
  snrMargin: number;
  score: number;
}

/**
 * Estimates random background similarity between two episodes so we can tell
 * whether a candidate match is a true repeated intro or just similar dialogue/music.
 */
function estimateBackgroundSimilarity(fpA: AudioFingerprint, fpB: AudioFingerprint): number {
  const lenA = fpA.vectors.length;
  const lenB = fpB.vectors.length;
  if (lenA < 20 || lenB < 20) return 0.35;

  let sum = 0;
  let count = 0;
  const stepA = Math.max(1, Math.floor(lenA / 24));
  const stepB = Math.max(1, Math.floor(lenB / 24));

  for (let i = 0; i < lenA; i += stepA) {
    if (!fpA.activeFlags[i]) continue;
    for (let j = 0; j < lenB; j += stepB) {
      if (!fpB.activeFlags[j]) continue;
      if (Math.abs(i - j) < 30) continue; // skip near-aligned positions
      sum += Math.max(0, dot(fpA.vectors[i], fpB.vectors[j]));
      count++;
    }
  }
  return count > 0 ? sum / count : 0.35;
}

/**
 * Finds a genuinely repeated intro segment between two episodes.
 * Returns null if there is no high-confidence repeated intro (strict no-intro guard).
 */
function findSharedIntroBetweenPair(
  fpA: AudioFingerprint,
  fpB: AudioFingerprint
): PairMatch | null {
  const lenA = fpA.vectors.length;
  const lenB = fpB.vectors.length;
  const fps = SAMPLE_RATE / HOP_SIZE; // 5 fps
  const minIntroFrames = Math.round(35 * fps); // at least 35 seconds
  const maxIntroFrames = Math.round(145 * fps); // at most ~2m25s
  const maxGapFrames = Math.round(3.0 * fps); // allow up to 3s brief difference

  if (lenA < minIntroFrames || lenB < minIntroFrames) return null;

  const bgSim = estimateBackgroundSimilarity(fpA, fpB);
  const frameSimThreshold = Math.max(0.66, bgSim + 0.24);

  let best: PairMatch | null = null;
  const maxShift = Math.min(Math.max(lenA, lenB) - minIntroFrames, Math.round(270 * fps));

  for (let delta = -maxShift; delta <= maxShift; delta++) {
    const iStart = Math.max(0, -delta);
    const iEnd = Math.min(lenA, lenB - delta);
    if (iEnd - iStart < minIntroFrames) continue;

    // Fast coarse scan every 5th frame (1s)
    let coarseHits = 0;
    for (let i = iStart; i < iEnd; i += 5) {
      if (!fpA.activeFlags[i] || !fpB.activeFlags[i + delta]) continue;
      if (dot(fpA.vectors[i], fpB.vectors[i + delta]) >= frameSimThreshold) {
        coarseHits++;
      }
    }
    if (coarseHits < 22) continue;

    let runStart = -1;
    let lastHit = -1;
    let gap = 0;
    let simSum = 0;
    let activeHits = 0;

    const finalizeRun = () => {
      if (runStart === -1) return;
      const runLen = lastHit - runStart + 1;
      if (runLen >= minIntroFrames && runLen <= maxIntroFrames) {
        const hitRatio = activeHits / runLen;
        const avgSim = simSum / Math.max(1, activeHits);
        const snrMargin = avgSim - bgSim;

        // Strict no-intro probability guard:
        // Must have strong average similarity, high active hit density, and clear separation above noise
        if (avgSim >= 0.72 && hitRatio >= 0.72 && snrMargin >= 0.26) {
          const score = runLen * avgSim * snrMargin;
          if (!best || score > best.score) {
            best = {
              startA: runStart / fps,
              endA: lastHit / fps,
              startB: (runStart + delta) / fps,
              endB: (lastHit + delta) / fps,
              avgSim,
              snrMargin,
              score,
            };
          }
        }
      }
      runStart = -1;
      gap = 0;
      simSum = 0;
      activeHits = 0;
    };

    for (let i = iStart; i < iEnd; i++) {
      const active = fpA.activeFlags[i] && fpB.activeFlags[i + delta];
      const sim = active ? dot(fpA.vectors[i], fpB.vectors[i + delta]) : 0;

      if (active && sim >= frameSimThreshold) {
        if (runStart === -1) {
          runStart = i;
          simSum = 0;
          activeHits = 0;
        }
        lastHit = i;
        gap = 0;
        simSum += sim;
        activeHits++;
      } else if (runStart !== -1) {
        gap++;
        if (gap > maxGapFrames) {
          finalizeRun();
        }
      }
    }
    finalizeRun();
  }

  return best;
}

/**
 * Scans all episodes in a series to detect repeated intros.
 * Accounts for the probability that a series (or a specific episode) has NO intro
 * using strict similarity, SNR separation, non-silence gating, and cross-episode duration consensus.
 */
export async function scanSeriesIntros(
  episodes: Episode[],
  maxMinutes = 6,
  onProgress?: (pct: number, msg: string) => void,
  cancelToken?: CancelToken
): Promise<Record<string, IntroSegment | undefined>> {
  const results: Record<string, IntroSegment | undefined> = {};
  for (const ep of episodes) {
    results[ep.id] = undefined;
  }

  if (episodes.length < 2) {
    onProgress?.(100, 'Need at least 2 episodes to detect repeated intros');
    return results;
  }

  const maxSeconds = Math.max(180, Math.min(600, maxMinutes * 60));
  const fingerprints: { ep: Episode; fp: AudioFingerprint }[] = [];

  for (let i = 0; i < episodes.length; i++) {
    if (cancelToken?.cancelled) throw new CancelledError();
    const ep = episodes[i];
    const pct = Math.round(((i + 1) / episodes.length) * 50);
    onProgress?.(pct, `Fingerprinting Episode ${ep.episodeNumber} of ${episodes.length}...`);
    try {
      const pcm = await extractAudioPcm(ep.filePath, maxSeconds, cancelToken);
      const fp = computeFingerprint(pcm);
      fingerprints.push({ ep, fp });
    } catch (err) {
      if (err instanceof CancelledError || cancelToken?.cancelled) throw new CancelledError();
      console.warn(`Intro fingerprint failed for ${ep.title}:`, err);
    }
  }

  if (fingerprints.length < 2) {
    onProgress?.(100, 'Could not extract audio from episodes');
    return results;
  }

  // Pick up to 4 well-spaced reference episodes
  const refIndices = Array.from(
    new Set([
      0,
      Math.min(1, fingerprints.length - 1),
      Math.floor(fingerprints.length / 2),
      fingerprints.length - 1,
    ])
  );

  interface RawCandidate {
    epId: string;
    start: number;
    end: number;
    duration: number;
    avgSim: number;
    snrMargin: number;
    supportCount: number;
  }

  const candidates: RawCandidate[] = [];

  for (let i = 0; i < fingerprints.length; i++) {
    const target = fingerprints[i];
    const pct = 50 + Math.round(((i + 1) / fingerprints.length) * 44);
    onProgress?.(pct, `Checking Episode ${target.ep.episodeNumber} for repeated intro...`);

    const matchesForEp: PairMatch[] = [];
    for (const refIdx of refIndices) {
      if (refIdx === i) continue;
      const ref = fingerprints[refIdx];
      const pair = findSharedIntroBetweenPair(target.fp, ref.fp);
      if (pair) matchesForEp.push(pair);
    }

    if (matchesForEp.length === 0) continue;

    // Pick strongest match, and count how many reference episodes agree on the same intro window
    matchesForEp.sort((a, b) => b.score - a.score);
    const best = matchesForEp[0];
    const agreeing = matchesForEp.filter(
      (m) => Math.abs(m.startA - best.startA) < 8 && Math.abs(m.endA - best.endA) < 8
    ).length;

    // If there are 3+ episodes, require either multi-reference agreement OR an exceptionally strong single match
    const hasEnoughSupport =
      fingerprints.length <= 2
        ? best.avgSim >= 0.78 && best.snrMargin >= 0.3
        : agreeing >= 2 || (best.avgSim >= 0.84 && best.snrMargin >= 0.34);

    if (hasEnoughSupport) {
      candidates.push({
        epId: target.ep.id,
        start: best.startA,
        end: best.endA,
        duration: best.endA - best.startA,
        avgSim: best.avgSim,
        snrMargin: best.snrMargin,
        supportCount: agreeing,
      });
    }
  }

  // Series-level consensus check: if we have 3+ episodes, verify detected intros share a consistent duration
  if (candidates.length >= 2) {
    const durations = candidates.map((c) => c.duration).sort((a, b) => a - b);
    const medianDur = durations[Math.floor(durations.length / 2)];

    for (const c of candidates) {
      if (Math.abs(c.duration - medianDur) <= 10) {
        const confidence = Math.min(0.99, Math.max(0.72, c.avgSim));
        results[c.epId] = {
          start: Math.round(c.start * 10) / 10,
          end: Math.round(c.end * 10) / 10,
          confidence: Math.round(confidence * 100) / 100,
          source: 'auto',
        };
      }
    }
  } else if (candidates.length === 1 && fingerprints.length === 2) {
    // Only 2 episodes total and only 1 matched strongly -> still require both episodes to match!
    // (If only 1 side triggered, treat as no intro to avoid false positives.)
  }

  const foundCount = Object.values(results).filter(Boolean).length;
  onProgress?.(
    100,
    foundCount > 0
      ? `Detected intro in ${foundCount} of ${episodes.length} episodes`
      : 'No repeated intro detected (skipping disabled to protect episodes)'
  );

  return results;
}
