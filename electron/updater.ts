import https from 'https';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { spawn } from 'child_process';

const REPO_OWNER = 'DALI951';
const REPO_NAME = 'ember-player';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl?: string;
  assetName?: string;
  releaseNotes?: string;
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

function downloadFileWithRedirects(
  url: string,
  destPath: string,
  onProgress?: (pct: number, msg: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'EmberPlayer-Updater' } },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          return downloadFileWithRedirects(
            res.headers.location,
            destPath,
            onProgress
          ).then(resolve, reject);
        }

        if (res.statusCode !== 200) {
          return reject(new Error(`Download failed (HTTP ${res.statusCode})`));
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10) || 0;
        let received = 0;
        let lastPct = -1;

        const file = fs.createWriteStream(destPath);
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (totalBytes > 0) {
            const pct = Math.min(99, Math.round((received / totalBytes) * 100));
            if (pct !== lastPct) {
              lastPct = pct;
              const mbDone = (received / (1024 * 1024)).toFixed(1);
              const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
              onProgress?.(pct, `Downloading update (${mbDone} / ${mbTotal} MB)...`);
            }
          }
        });

        res.pipe(file);
        file.on('finish', () => {
          file.close(() => {
            onProgress?.(100, 'Update downloaded! Launching installer...');
            resolve();
          });
        });
        file.on('error', (err) => {
          fs.unlink(destPath, () => {});
          reject(err);
        });
      }
    );
    req.on('error', reject);
  });
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  assetName = 'EmberPlayer-setup.exe',
  onProgress?: (pct: number, msg: string) => void
): Promise<void> {
  const destPath = path.join(app.getPath('temp'), assetName);
  onProgress?.(1, 'Connecting to GitHub Release...');
  await downloadFileWithRedirects(downloadUrl, destPath, onProgress);

  // Launch NSIS installer detached and exit the current app so files can be updated cleanly
  const child = spawn(destPath, [], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  setTimeout(() => {
    app.quit();
  }, 600);
}
