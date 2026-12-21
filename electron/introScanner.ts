import { spawn } from 'child_process';
import { getFfmpegPath } from './binaries';
import { Episode, IntroSegment } from './types';

const SAMPLE_RATE = 4000; // 4 kHz mono — fast extraction, plenty for intro music/dialogue matching
const FFT_SIZE = 512; // 128ms window
const HOP_SIZE = 800; // 0.2s per frame (5 frames/sec)
const NUM_BANDS = 16;

// Precompute Hann window
const HANN = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

function extractAudioPcm(filePath: string, maxSeconds: number): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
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
    const chunks: Buffer[] = [];
    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', reject);
    proc.on('close', () => {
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

/** In-place radix-2 Cooley-Tukey FFT */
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
 * Computes normalized 16-band log-spectral vectors at 5 frames/second.
 */
function computeFingerprint(pcm: Float32Array): Float32Array[] {
  const frames: Float32Array[] = [];
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);
  const half = FFT_SIZE / 2;

  // Logarithmic frequency bin boundaries across 1..half
  const edges: number[] = [];
  for (let b = 0; b <= NUM_BANDS; b++) {
    const ratio = b / NUM_BANDS;
    edges.push(Math.max(1, Math.round(Math.pow(half, ratio))));
  }

  for (let offset = 0; offset + FFT_SIZE <= pcm.length; offset += HOP_SIZE) {
    for (let i = 0; i < FFT_SIZE; i++) {
      real[i] = pcm[offset + i] * HANN[i];
      imag[i] = 0;
    }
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

    // Zero-mean unit-norm vector for lighting/volume-invariant cosine similarity
    let normSq = 0;
    for (let b = 0; b < NUM_BANDS; b++) {
      vec[b] -= mean;
      normSq += vec[b] * vec[b];
    }
    const norm = Math.sqrt(normSq);
    if (norm > 1e-6) {
      for (let b = 0; b < NUM_BANDS; b++) vec[b] /= norm;
    }

    frames.push(vec);
  }

  return frames;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

interface PairMatch {
  startA: number; // seconds in A
  endA: number;
  startB: number; // seconds in B
  endB: number;
  score: number;
}

/**
 * Finds the longest matching repeated audio segment (intro) between two episodes.
 */
function findSharedIntroBetweenPair(
  fpA: Float32Array[],
  fpB: Float32Array[]
): PairMatch | null {
  const lenA = fpA.length;
  const lenB = fpB.length;
  const fps = SAMPLE_RATE / HOP_SIZE; // 5 fps
  const minIntroFrames = Math.round(35 * fps); // at least 35 seconds
  const maxIntroFrames = Math.round(150 * fps); // up to 2.5 minutes
  const maxGapFrames = Math.round(3.5 * fps); // tolerate brief 3.5s audio difference

  if (lenA < minIntroFrames || lenB < minIntroFrames) return null;

  let best: PairMatch | null = null;

  // Test every diagonal offset delta = idxB - idxA
  // Intros usually occur within +/- 4.5 minutes of each other
  const maxShift = Math.min(Math.max(lenA, lenB) - minIntroFrames, Math.round(270 * fps));

  for (let delta = -maxShift; delta <= maxShift; delta++) {
    const iStart = Math.max(0, -delta);
    const iEnd = Math.min(lenA, lenB - delta);
    if (iEnd - iStart < minIntroFrames) continue;

    // Coarse check every 5th frame (1s) to skip non-matching diagonals quickly
    let coarseHits = 0;
    for (let i = iStart; i < iEnd; i += 5) {
      if (dot(fpA[i], fpB[i + delta]) > 0.62) {
        coarseHits++;
      }
    }
    if (coarseHits < 18) continue;

    // Detailed contiguous run scan on promising diagonal
    let runStart = -1;
    let lastHit = -1;
    let gap = 0;
    let simSum = 0;
    let simCount = 0;

    for (let i = iStart; i < iEnd; i++) {
      const sim = dot(fpA[i], fpB[i + delta]);
      if (sim > 0.58) {
        if (runStart === -1) {
          runStart = i;
          simSum = 0;
          simCount = 0;
        }
        lastHit = i;
        gap = 0;
        simSum += sim;
        simCount++;
      } else if (runStart !== -1) {
        gap++;
        if (gap > maxGapFrames) {
          const runLen = lastHit - runStart + 1;
          if (runLen >= minIntroFrames && runLen <= maxIntroFrames) {
            const avgSim = simSum / Math.max(1, simCount);
            const score = runLen * avgSim;
            if (!best || score > best.score) {
              best = {
                startA: runStart / fps,
                endA: lastHit / fps,
                startB: (runStart + delta) / fps,
                endB: (lastHit + delta) / fps,
                score,
              };
            }
          }
          runStart = -1;
          gap = 0;
        }
      }
    }

    if (runStart !== -1) {
      const runLen = lastHit - runStart + 1;
      if (runLen >= minIntroFrames && runLen <= maxIntroFrames) {
        const avgSim = simSum / Math.max(1, simCount);
        const score = runLen * avgSim;
        if (!best || score > best.score) {
          best = {
            startA: runStart / fps,
            endA: lastHit / fps,
            startB: (runStart + delta) / fps,
            endB: (lastHit + delta) / fps,
            score,
          };
        }
      }
    }
  }

  return best;
}

/**
 * Scans all episodes in a series to detect the repeated intro segment in each episode.
 */
export async function scanSeriesIntros(
  episodes: Episode[],
  maxMinutes = 6,
  onProgress?: (pct: number, msg: string) => void
): Promise<Record<string, IntroSegment | undefined>> {
  const results: Record<string, IntroSegment | undefined> = {};
  if (episodes.length < 2) {
    onProgress?.(100, 'Need at least 2 episodes to detect repeated intros');
    return results;
  }

  const maxSeconds = Math.max(180, Math.min(600, maxMinutes * 60));
  const fingerprints: { ep: Episode; fp: Float32Array[] }[] = [];

  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i];
    const pct = Math.round(((i + 1) / episodes.length) * 55);
    onProgress?.(pct, `Fingerprinting Episode ${ep.episodeNumber} of ${episodes.length}...`);
    try {
      const pcm = await extractAudioPcm(ep.filePath, maxSeconds);
      const fp = computeFingerprint(pcm);
      fingerprints.push({ ep, fp });
    } catch (err) {
      console.warn(`Intro fingerprint failed for ${ep.title}:`, err);
    }
  }

  if (fingerprints.length < 2) {
    onProgress?.(100, 'Could not extract audio from episodes');
    return results;
  }

  // Pick up to 3 reference episodes (first, second, and middle) so even if Ep 1 skips OP, others match
  const refIndices = Array.from(
    new Set([
      0,
      Math.min(1, fingerprints.length - 1),
      Math.floor(fingerprints.length / 2),
    ])
  );

  for (let i = 0; i < fingerprints.length; i++) {
    const target = fingerprints[i];
    const pct = 55 + Math.round(((i + 1) / fingerprints.length) * 43);
    onProgress?.(pct, `Matching intro for Episode ${target.ep.episodeNumber}...`);

    let bestMatchForEp: { start: number; end: number; score: number } | null = null;

    for (const refIdx of refIndices) {
      if (refIdx === i) continue;
      const ref = fingerprints[refIdx];
      const pair = findSharedIntroBetweenPair(target.fp, ref.fp);
      if (pair && (!bestMatchForEp || pair.score > bestMatchForEp.score)) {
        bestMatchForEp = {
          start: pair.startA,
          end: pair.endA,
          score: pair.score,
        };
      }
    }

    // If episode was compared against references and still no match (e.g., only 2 eps), already covered.
    if (bestMatchForEp && bestMatchForEp.end - bestMatchForEp.start >= 35) {
      const duration = bestMatchForEp.end - bestMatchForEp.start;
      const confidence = Math.min(0.99, Math.max(0.6, bestMatchForEp.score / (duration * 5)));
      results[target.ep.id] = {
        start: Math.round(bestMatchForEp.start * 10) / 10,
        end: Math.round(bestMatchForEp.end * 10) / 10,
        confidence: Math.round(confidence * 100) / 100,
        source: 'auto',
      };
    }
  }

  const foundCount = Object.values(results).filter(Boolean).length;
  onProgress?.(
    100,
    foundCount > 0
      ? `Detected intros in ${foundCount} of ${episodes.length} episodes`
      : 'No repeated intro detected across episodes'
  );

  return results;
}
