import https from 'https';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { spawn } from 'child_process';
import { UpdateDownloadDetails, UpdateInfo } from './types';

const REPO_OWNER = 'DALI951';
const REPO_NAME = 'ember-player';

export class UpdateCancelledError extends Error {
  constructor() {
    super('Update download cancelled by user');
    this.name = 'UpdateCancelledError';
  }
}

export interface UpdateDownloadController {
  cancelled: boolean;
  cancel: () => void;
  setAbort: (fn: () => void) => void;
}

export function createUpdateDownloadController(): UpdateDownloadController {
  let abortFn: (() => void) | null = null;
  const ctrl: UpdateDownloadController = {
    cancelled: false,
    setAbort(fn) {
      abortFn = fn;
      if (ctrl.cancelled) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
    },
    cancel() {
      ctrl.cancelled = true;
      if (abortFn) {
        try {
          abortFn();
        } catch {
          // ignore
        }
      }
    },
  };
  return ctrl;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'EmberPlayer-Updater',
          Accept: 'application/vnd.github+json',
        },
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          return fetchJson(res.headers.location).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`GitHub API returned HTTP ${res.statusCode}`));
        }
        let body = '';
        res.on('data', (chunk) => (body += chunk.toString()));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('error', reject);
  });
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const currentVersion = app.getVersion();
  const data = await fetchJson(
    `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`
  );

  const latestTag = String(data.tag_name || currentVersion);
  const latestVersion = latestTag.replace(/^v/i, '');
  const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;

  const assets: any[] = Array.isArray(data.assets) ? data.assets : [];
  const exeAsset = assets.find((a) =>
    String(a.name || '').toLowerCase().endsWith('.exe')
  );

  return {
    currentVersion,
    latestVersion,
    hasUpdate,
    releaseUrl:
      data.html_url || `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`,
    downloadUrl: exeAsset?.browser_download_url,
    assetName: exeAsset?.name || 'EmberPlayer-setup.exe',
    releaseNotes: data.body || '',
  };
}

function downloadFileAtomicWithRedirects(
  url: string,
  partPath: string,
  meta: {
    currentVersion: string;
    latestVersion: string;
    assetName: string;
    releaseNotes?: string;
    startedAt: number;
  },
  onProgress?: (pct: number, msg: string, details: UpdateDownloadDetails) => void,
  controller?: UpdateDownloadController
): Promise<number> {
  return new Promise((resolve, reject) => {
    if (controller?.cancelled) return reject(new UpdateCancelledError());

    const client = url.startsWith('http://') ? http : https;
    const req = client.get(
      url,
      { headers: { 'User-Agent': 'EmberPlayer-Updater' } },
      (res) => {
        if (controller?.cancelled) {
          res.destroy();
          return reject(new UpdateCancelledError());
        }
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          return downloadFileAtomicWithRedirects(
            res.headers.location,
            partPath,
            meta,
            onProgress,
            controller
          ).then(resolve, reject);
        }

        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Download failed (HTTP ${res.statusCode})`));
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10) || 0;
        let received = 0;
        let lastEmitTs = 0;
        let windowBytes = 0;
        let windowStart = Date.now();
        let smoothedSpeed = 0;
        let settled = false;

        const file = fs.createWriteStream(partPath);

        const cleanupPart = () => {
          try {
            file.destroy();
          } catch {
            // ignore
          }
          try {
            if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
          } catch {
            // ignore
          }
        };

        controller?.setAbort(() => {
          if (settled) return;
          settled = true;
          req.destroy();
          res.destroy();
          cleanupPart();
          reject(new UpdateCancelledError());
        });

        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          received += chunk.length;
          windowBytes += chunk.length;
          const now = Date.now();
          const elapsedWindow = (now - windowStart) / 1000;
          if (elapsedWindow >= 0.4) {
            const instSpeed = windowBytes / elapsedWindow;
            smoothedSpeed =
              smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instSpeed * 0.35 : instSpeed;
            windowBytes = 0;
            windowStart = now;
          }

          if (now - lastEmitTs >= 180) {
            lastEmitTs = now;
            const pct =
              totalBytes > 0 ? Math.min(98, Math.round((received / totalBytes) * 100)) : 10;
            const mbDone = (received / (1024 * 1024)).toFixed(1);
            const mbTotal = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '?';
            const speedMb = (smoothedSpeed / (1024 * 1024)).toFixed(1);
            const eta =
              totalBytes > 0 && smoothedSpeed > 1024
                ? Math.max(1, Math.round((totalBytes - received) / smoothedSpeed))
                : null;

            onProgress?.(
              pct,
              `Downloading v${meta.latestVersion} (${mbDone}/${mbTotal} MB${
                smoothedSpeed > 1024 ? ` • ${speedMb} MB/s` : ''
              })`,
              {
                currentVersion: meta.currentVersion,
                latestVersion: meta.latestVersion,
                assetName: meta.assetName,
                bytesDone: received,
                totalBytes,
                speedBytesPerSec: Math.round(smoothedSpeed),
                etaSeconds: eta,
                stage: 'downloading',
                releaseNotes: meta.releaseNotes,
                startedAt: meta.startedAt,
              }
            );
          }
        });

        res.pipe(file);

        file.on('finish', () => {
          file.close(() => {
            if (settled) return;
            settled = true;
            if (controller?.cancelled) {
              cleanupPart();
              return reject(new UpdateCancelledError());
            }
            resolve(received);
          });
        });

        file.on('error', (err) => {
          if (settled) return;
          settled = true;
          cleanupPart();
          reject(err);
        });

        res.on('error', (err) => {
          if (settled) return;
          settled = true;
          cleanupPart();
          reject(err);
        });
      }
    );

    controller?.setAbort(() => {
      req.destroy();
      reject(new UpdateCancelledError());
    });

    req.on('error', (err) => {
      if (controller?.cancelled) return reject(new UpdateCancelledError());
      reject(err);
    });
  });
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  assetName = 'EmberPlayer-setup.exe',
  onProgress?: (pct: number, msg: string, details: UpdateDownloadDetails) => void,
  options?: {
    latestVersion?: string;
    releaseNotes?: string;
    controller?: UpdateDownloadController;
  }
): Promise<void> {
  const currentVersion = app.getVersion();
  const latestVersion = options?.latestVersion || 'latest';
  const startedAt = Date.now();
  const destPath = path.join(app.getPath('temp'), assetName);
  const partPath = `${destPath}.part`;

  const baseDetails = (
    stage: UpdateDownloadDetails['stage'],
    extra: Partial<UpdateDownloadDetails> = {}
  ): UpdateDownloadDetails => ({
    currentVersion,
    latestVersion,
    assetName,
    bytesDone: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    etaSeconds: null,
    stage,
    releaseNotes: options?.releaseNotes,
    startedAt,
    ...extra,
  });

  onProgress?.(1, `Connecting to GitHub Release v${latestVersion}...`, baseDetails('connecting'));

  const bytesDownloaded = await downloadFileAtomicWithRedirects(
    downloadUrl,
    partPath,
    {
      currentVersion,
      latestVersion,
      assetName,
      releaseNotes: options?.releaseNotes,
      startedAt,
    },
    onProgress,
    options?.controller
  );

  onProgress?.(
    99,
    'Verifying downloaded installer...',
    baseDetails('verifying', { bytesDone: bytesDownloaded, totalBytes: bytesDownloaded })
  );

  if (!fs.existsSync(partPath) || fs.statSync(partPath).size < 1024 * 1024) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore
    }
    throw new Error('Downloaded installer appears incomplete or corrupted.');
  }

  // Atomic swap .part -> .exe
  try {
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  } catch {
    // ignore
  }
  fs.renameSync(partPath, destPath);

  onProgress?.(
    100,
    'Update ready! Launching Ember Player installer...',
    baseDetails('launching', { bytesDone: bytesDownloaded, totalBytes: bytesDownloaded })
  );

  const child = spawn(destPath, [], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  setTimeout(() => {
    app.quit();
  }, 900);
}
