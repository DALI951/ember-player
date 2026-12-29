import https from 'https';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { spawn } from 'child_process';
import { UpdateDownloadDetails, UpdateInfo } from './types';
import {
  applyHotDeltaPatch,
  compareSemver,
  computeManifestDiff,
  DeltaManifest,
  pickHotDeltaAssets,
  readLocalDepsHash,
  resolveHotLiveDir,
} from './hotUpdater';

const REPO_OWNER = 'DALI951';
const REPO_NAME = 'ember-player';

export function getEffectiveAppVersion(): string {
  const liveVer = process.env.EMBER_LIVE_VERSION?.trim();
  return liveVer || app.getVersion();
}

export function getActiveAppRoot(): string {
  return process.env.EMBER_ACTIVE_ROOT || path.resolve(__dirname, '..');
}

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

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('http://') ? http : https;
    const req = client.get(
      url,
      {
        headers: {
          'User-Agent': 'EmberPlayer-Updater',
          Accept: 'application/vnd.github+json, application/json',
        },
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          return fetchJson(res.headers.location).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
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
    req.setTimeout(15000, () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
  });
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const currentVersion = getEffectiveAppVersion();
  const data = await fetchJson(
    `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`
  );

  const latestTag = String(data.tag_name || currentVersion);
  const latestVersion = latestTag.replace(/^v/i, '');
  const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;

  const { manifestAsset, patchZipAsset, exeAsset } = pickHotDeltaAssets(data.assets);
  const activeRoot = getActiveAppRoot();
  const localDepsHash = readLocalDepsHash(activeRoot);

  let updateMode: 'hot-delta' | 'full-installer' = 'full-installer';
  let changedFilesCount: number | undefined;
  let changedBytes: number | undefined;

  // Prefer LyricStage-style Zero-UAC Hot-Delta Patch whenever runtime deps match!
  if (
    hasUpdate &&
    manifestAsset?.browser_download_url &&
    patchZipAsset?.browser_download_url
  ) {
    try {
      const remoteManifest = (await fetchJson(
        manifestAsset.browser_download_url
      )) as DeltaManifest;
      const depsCompatible =
        !localDepsHash ||
        !remoteManifest?.depsHash ||
        localDepsHash === remoteManifest.depsHash;

      if (depsCompatible && remoteManifest?.files) {
        updateMode = 'hot-delta';
        const diff = computeManifestDiff(remoteManifest, activeRoot);
        changedFilesCount = diff.changedCount;
        changedBytes = diff.changedBytes;
      }
    } catch {
      updateMode = 'full-installer';
    }
  }

  return {
    currentVersion,
    latestVersion,
    hasUpdate,
    releaseUrl:
      data.html_url || `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`,
    downloadUrl: exeAsset?.browser_download_url,
    assetName:
      updateMode === 'hot-delta'
        ? patchZipAsset?.name || 'ember-player-hot-patch.zip'
        : exeAsset?.name || 'EmberPlayer-setup.exe',
    releaseNotes: data.body || '',
    updateMode,
    patchUrl: patchZipAsset?.browser_download_url,
    manifestUrl: manifestAsset?.browser_download_url,
    patchSizeBytes: Number(patchZipAsset?.size) || undefined,
    changedFilesCount,
    changedBytes,
  };
}

function downloadFileAtomicWithRedirects(
  url: string,
  partPath: string,
  meta: {
    currentVersion: string;
    latestVersion: string;
    assetName: string;
    updateMode: 'hot-delta' | 'full-installer';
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
          if (elapsedWindow >= 0.35) {
            const instSpeed = windowBytes / elapsedWindow;
            smoothedSpeed =
              smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instSpeed * 0.35 : instSpeed;
            windowBytes = 0;
            windowStart = now;
          }

          if (now - lastEmitTs >= 120 || (totalBytes > 0 && received >= totalBytes)) {
            lastEmitTs = now;
            const maxDownloadPct = meta.updateMode === 'hot-delta' ? 75 : 97;
            const pct =
              totalBytes > 0
                ? Math.min(maxDownloadPct, Math.round((received / totalBytes) * maxDownloadPct))
                : 15;
            const sizeLabel =
              totalBytes > 0 && totalBytes < 5 * 1024 * 1024
                ? `${(received / 1024).toFixed(0)}/${(totalBytes / 1024).toFixed(0)} KB`
                : `${(received / (1024 * 1024)).toFixed(1)}/${
                    totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '?'
                  } MB`;
            const eta =
              totalBytes > 0 && smoothedSpeed > 1024
                ? Math.max(1, Math.round((totalBytes - received) / smoothedSpeed))
                : null;

            onProgress?.(
              pct,
              meta.updateMode === 'hot-delta'
                ? `Downloading Instant Patch v${meta.latestVersion} (${sizeLabel})`
                : `Downloading v${meta.latestVersion} (${sizeLabel})`,
              {
                currentVersion: meta.currentVersion,
                latestVersion: meta.latestVersion,
                assetName: meta.assetName,
                updateMode: meta.updateMode,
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
    updateMode?: 'hot-delta' | 'full-installer';
    patchUrl?: string;
    manifestUrl?: string;
    controller?: UpdateDownloadController;
  }
): Promise<void> {
  const currentVersion = getEffectiveAppVersion();
  const latestVersion = options?.latestVersion || 'latest';
  const startedAt = Date.now();
  const tryHotDelta =
    options?.updateMode === 'hot-delta' &&
    Boolean(options?.patchUrl) &&
    Boolean(options?.manifestUrl) &&
    app.isPackaged;

  const baseDetails = (
    stage: UpdateDownloadDetails['stage'],
    updateMode: 'hot-delta' | 'full-installer',
    name: string,
    extra: Partial<UpdateDownloadDetails> = {}
  ): UpdateDownloadDetails => ({
    currentVersion,
    latestVersion,
    assetName: name,
    updateMode,
    bytesDone: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    etaSeconds: null,
    stage,
    releaseNotes: options?.releaseNotes,
    startedAt,
    ...extra,
  });

  // =========================================================================
  // PATH A: Zero-UAC Hot-Delta Patch (only changed files, <2s, no reinstall!)
  // =========================================================================
  if (tryHotDelta && options?.patchUrl && options?.manifestUrl) {
    const patchName = 'ember-player-hot-patch.zip';
    const patchZipPath = path.join(
      app.getPath('temp'),
      `ember-player-hot-patch-${Date.now()}.zip`
    );
    const patchPart = `${patchZipPath}.part`;
    const cleanupPatchFiles = () => {
      for (const p of [patchPart, patchZipPath]) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    };
    try {
      onProgress?.(
        5,
        `Fetching delta manifest for v${latestVersion}...`,
        baseDetails('connecting', 'hot-delta', patchName)
      );
      const remoteManifest = (await fetchJson(options.manifestUrl)) as DeltaManifest;
      if (options.controller?.cancelled) throw new UpdateCancelledError();

      const bytesDownloaded = await downloadFileAtomicWithRedirects(
        options.patchUrl,
        patchPart,
        {
          currentVersion,
          latestVersion,
          assetName: patchName,
          updateMode: 'hot-delta',
          releaseNotes: options.releaseNotes,
          startedAt,
        },
        onProgress,
        options.controller
      );

      // Rename atomically to .zip so both tar.exe and PowerShell Expand-Archive accept it
      fs.renameSync(patchPart, patchZipPath);

      onProgress?.(
        82,
        'Verifying SHA-256 checksums & patching changed files...',
        baseDetails('applying', 'hot-delta', patchName, {
          bytesDone: bytesDownloaded,
          totalBytes: bytesDownloaded,
        })
      );

      const applied = await applyHotDeltaPatch({
        zipPath: patchZipPath,
        remoteManifest,
        currentRootDir: getActiveAppRoot(),
        bundledNodeModulesDir: process.env.EMBER_BUNDLED_NODE_MODULES || '',
        liveDir: resolveHotLiveDir(),
      });

      cleanupPatchFiles();

      onProgress?.(
        100,
        `Patched ${applied.changedCount} changed file${applied.changedCount === 1 ? '' : 's'} (${(
          applied.changedBytes / 1024
        ).toFixed(0)} KB) — relaunching v${applied.version}...`,
        baseDetails('launching', 'hot-delta', patchName, {
          bytesDone: bytesDownloaded,
          totalBytes: bytesDownloaded,
          changedFilesCount: applied.changedCount,
          unchangedFilesCount: applied.unchangedCount,
          changedBytes: applied.changedBytes,
        })
      );

      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 900);
      return;
    } catch (err: any) {
      cleanupPatchFiles();
      if (err instanceof UpdateCancelledError || options.controller?.cancelled) {
        throw new UpdateCancelledError();
      }
      // If hot-delta failed (e.g. deps changed), seamlessly fall back to full installer!
      console.warn('[Updater] Hot-delta patch unavailable, falling back to full installer:', err);
      if (!downloadUrl) throw err;
    }
  }

  // =========================================================================
  // PATH B: Full Installer Fallback (EmberPlayer-setup.exe — atomic .part -> .exe)
  // =========================================================================
  const exeName = assetName.toLowerCase().endsWith('.exe')
    ? assetName
    : 'EmberPlayer-setup.exe';
  const destPath = path.join(app.getPath('temp'), exeName);
  const partPath = `${destPath}.part`;

  onProgress?.(
    1,
    `Connecting to GitHub Release v${latestVersion}...`,
    baseDetails('connecting', 'full-installer', exeName)
  );

  const bytesDownloaded = await downloadFileAtomicWithRedirects(
    downloadUrl,
    partPath,
    {
      currentVersion,
      latestVersion,
      assetName: exeName,
      updateMode: 'full-installer',
      releaseNotes: options?.releaseNotes,
      startedAt,
    },
    onProgress,
    options?.controller
  );

  onProgress?.(
    99,
    'Verifying downloaded installer...',
    baseDetails('verifying', 'full-installer', exeName, {
      bytesDone: bytesDownloaded,
      totalBytes: bytesDownloaded,
    })
  );

  if (!fs.existsSync(partPath) || fs.statSync(partPath).size < 1024 * 1024) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore
    }
    throw new Error('Downloaded installer appears incomplete or corrupted.');
  }

  try {
    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  } catch {
    // ignore
  }
  fs.renameSync(partPath, destPath);

  onProgress?.(
    100,
    'Update ready! Launching Ember Player installer...',
    baseDetails('launching', 'full-installer', exeName, {
      bytesDone: bytesDownloaded,
      totalBytes: bytesDownloaded,
    })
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
