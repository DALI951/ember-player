import { spawn } from 'child_process';
import { getFfmpegPath } from './binaries';

export interface GpuProfile {
  /** Label shown in UI, e.g. "NVIDIA NVENC", "AMD AMF", "Intel QSV", "CPU" */
  label: string;
  /** Hardware decode flag value for `-hwaccel`, or null for CPU decode */
  hwaccel: 'cuda' | 'd3d11va' | 'qsv' | null;
  /** Video encoder name */
  encoder: 'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'h264_mf' | 'libx264';
  /** Encoder-specific quality/speed args */
  encoderArgs: string[];
  isGpu: boolean;
}

const CANDIDATES: GpuProfile[] = [
  {
    label: 'NVIDIA NVENC',
    hwaccel: 'cuda',
    encoder: 'h264_nvenc',
    encoderArgs: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '19', '-b:v', '0', '-pix_fmt', 'yuv420p'],
    isGpu: true,
  },
  {
    label: 'AMD AMF',
    hwaccel: 'd3d11va',
    encoder: 'h264_amf',
    encoderArgs: ['-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', '19', '-qp_p', '19', '-pix_fmt', 'yuv420p'],
    isGpu: true,
  },
  {
    label: 'Intel QSV',
    hwaccel: 'qsv',
    encoder: 'h264_qsv',
    encoderArgs: ['-c:v', 'h264_qsv', '-preset', 'faster', '-global_quality', '19', '-pix_fmt', 'nv12'],
    isGpu: true,
  },
  {
    label: 'Windows GPU (MF)',
    hwaccel: 'd3d11va',
    encoder: 'h264_mf',
    encoderArgs: ['-c:v', 'h264_mf', '-quality', '85', '-pix_fmt', 'nv12'],
    isGpu: true,
  },
];

export const CPU_FALLBACK_PROFILE: GpuProfile = {
  label: 'CPU (x264)',
  hwaccel: null,
  encoder: 'libx264',
  encoderArgs: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p'],
  isGpu: false,
};

let cachedProfile: GpuProfile | null = null;
let probingPromise: Promise<GpuProfile> | null = null;

function testEncoder(profile: GpuProfile): Promise<boolean> {
  return new Promise((resolve) => {
    const ffmpeg = getFfmpegPath();
    // Tiny 1-frame 128x128 hardware encode probe (finishes in ~150-350ms)
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=128x128:r=1:d=0.1',
      '-frames:v',
      '1',
      ...profile.encoderArgs,
      '-f',
      'null',
      '-',
    ];
    const proc = spawn(ffmpeg, args, { windowsHide: true });
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(false);
    }, 3500);

    proc.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/**
 * Probes the system's GPU hardware encoder once and caches the fastest working GPU profile.
 * Automatically prefers NVIDIA NVENC -> AMD AMF -> Intel QSV -> Windows MediaFoundation -> CPU.
 */
export async function detectBestGpuProfile(): Promise<GpuProfile> {
  if (cachedProfile) return cachedProfile;
  if (probingPromise) return probingPromise;

  probingPromise = (async () => {
    for (const candidate of CANDIDATES) {
      const works = await testEncoder(candidate);
      if (works) {
        cachedProfile = candidate;
        console.log(`[GPU] Selected hardware accelerator: ${candidate.label} (${candidate.encoder})`);
        return candidate;
      }
    }
    cachedProfile = CPU_FALLBACK_PROFILE;
    console.log('[GPU] No GPU encoder available, falling back to CPU (libx264)');
    return CPU_FALLBACK_PROFILE;
  })();

  return probingPromise;
}
