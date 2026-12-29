import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface DeltaManifestFileEntry {
  sha256: string;
  size: number;
}

export interface DeltaManifest {
  schema: number;
  version: string;
  depsHash: string;
  generatedAt: string;
  fileCount: number;
  totalRawBytes: number;
  files: Record<string, DeltaManifestFileEntry>;
}

export interface ManifestDiffResult {
  changedFiles: string[];
  unchangedFiles: string[];
  removedFiles: string[];
  changedCount: number;
  unchangedCount: number;
  removedCount: number;
  changedBytes: number;
  totalFiles: number;
}

export interface HotPatchApplyResult {
  ok: boolean;
  liveDir: string;
  version: string;
  changedCount: number;
  unchangedCount: number;
  removedCount: number;
  changedBytes: number;
  totalFiles: number;
}

export function compareSemver(a: string, b: string): number {
  const pa = String(a || '0')
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0')
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Computes a stable hash of runtime `dependencies` only (matching packaged app.asar/package.json,
 * where electron-builder strips devDependencies). If runtime deps change, updater falls back to setup.exe.
 */
export function computeDepsHash(pkg: { dependencies?: Record<string, string> } = {}): string {
  const deps = pkg?.dependencies || {};
  const sortedDeps = Object.keys(deps)
    .sort()
    .reduce<Record<string, string>>((acc, k) => {
      acc[k] = String(deps[k]);
      return acc;
    }, {});
  const payload = JSON.stringify({ dependencies: sortedDeps, electron: '' });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

export function readLocalDepsHash(rootDir: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    return computeDepsHash(pkg);
  } catch {
    return '';
  }
}

export function resolveHotLiveDir(): string {
  if (process.env.EMBER_HOT_DIR) {
    return path.resolve(process.env.EMBER_HOT_DIR);
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'EmberPlayer', 'app-live');
}

export function sha256FileSync(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export function pickHotDeltaAssets(assets: any[] = []): {
  manifestAsset: any | null;
  patchZipAsset: any | null;
  exeAsset: any | null;
} {
  const list = Array.isArray(assets) ? assets : [];
  const manifestAsset =
    list.find((a) => /^delta-manifest\.json$/i.test(String(a?.name || ''))) || null;
  const patchZipAsset =
    list.find((a) => /^ember-player-hot-patch\.zip$/i.test(String(a?.name || ''))) || null;
  const exeAsset =
    list.find((a) => String(a?.name || '').toLowerCase().endsWith('.exe')) || null;
  return { manifestAsset, patchZipAsset, exeAsset };
}

export function computeManifestDiff(
  remoteManifest: DeltaManifest,
  currentRootDir: string,
  previousManifest: DeltaManifest | null = null
): ManifestDiffResult {
  const remoteFiles = remoteManifest?.files || {};
  const changedFiles: string[] = [];
  const unchangedFiles: string[] = [];
  let changedBytes = 0;

  for (const [rel, meta] of Object.entries(remoteFiles)) {
    const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..')) continue;
    const localPath = path.join(currentRootDir, cleanRel);
    let same = false;
    if (fs.existsSync(localPath)) {
      try {
        if (sha256FileSync(localPath) === String(meta?.sha256 || '').toLowerCase()) {
          same = true;
        }
      } catch {
        same = false;
      }
    }
    if (same) {
      unchangedFiles.push(cleanRel);
    } else {
      changedFiles.push(cleanRel);
      changedBytes += Number(meta?.size) || 0;
    }
  }

  const removedFiles: string[] = [];
  const prevFiles = previousManifest?.files || {};
  for (const oldRel of Object.keys(prevFiles)) {
    const cleanOld = oldRel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleanOld && !(cleanOld in remoteFiles)) {
      removedFiles.push(cleanOld);
    }
  }

  return {
    changedFiles,
    unchangedFiles,
    removedFiles,
    changedCount: changedFiles.length,
    unchangedCount: unchangedFiles.length,
    removedCount: removedFiles.length,
    changedBytes,
    totalFiles: Object.keys(remoteFiles).length,
  };
}

export function ensureNodeModulesJunction(
  liveDir: string,
  bundledNodeModulesDir: string
): boolean {
  if (!bundledNodeModulesDir || !fs.existsSync(bundledNodeModulesDir)) return false;
  const linkPath = path.join(liveDir, 'node_modules');
  try {
    if (fs.existsSync(linkPath)) {
      const st = fs.lstatSync(linkPath);
      if (st.isSymbolicLink()) {
        const curTarget = path.resolve(fs.readlinkSync(linkPath));
        if (curTarget.toLowerCase() === path.resolve(bundledNodeModulesDir).toLowerCase()) {
          return true;
        }
        fs.unlinkSync(linkPath);
      } else {
        return true;
      }
    }
    fs.symlinkSync(bundledNodeModulesDir, linkPath, 'junction');
    return true;
  } catch {
    return false;
  }
}

export async function extractZipArchive(zipPath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  if (process.platform === 'win32') {
    try {
      await execFileAsync('tar.exe', ['-xf', zipPath, '-C', destDir], {
        timeout: 60000,
        windowsHide: true,
      });
      return;
    } catch {
      const esc = (p: string) => String(p).replace(/'/g, "''");
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Expand-Archive -LiteralPath '${esc(zipPath)}' -DestinationPath '${esc(destDir)}' -Force`,
        ],
        { timeout: 60000, windowsHide: true }
      );
      return;
    }
  }
  await execFileAsync('unzip', ['-oq', zipPath, '-d', destDir], { timeout: 60000 });
}

/**
 * Extracts and verifies every file SHA-256 in staging before mutating `liveDir`,
 * copies ONLY changed/added files into user-writable `%LOCALAPPDATA%\EmberPlayer\app-live`,
 * prunes old Vite hashed assets, ensures `node_modules` junction, and atomically writes `.hot-ready.json`.
 */
export async function applyHotDeltaPatch(params: {
  zipPath: string;
  remoteManifest: DeltaManifest;
  currentRootDir: string;
  bundledNodeModulesDir?: string;
  liveDir?: string;
}): Promise<HotPatchApplyResult> {
  const {
    zipPath,
    remoteManifest,
    currentRootDir,
    bundledNodeModulesDir = '',
    liveDir = resolveHotLiveDir(),
  } = params;

  if (!remoteManifest || !remoteManifest.version || !remoteManifest.files) {
    throw new Error('Invalid delta-manifest.json payload.');
  }

  const localDepsHash = readLocalDepsHash(currentRootDir);
  if (localDepsHash && remoteManifest.depsHash && localDepsHash !== remoteManifest.depsHash) {
    throw new Error('Runtime dependencies changed — full installer required.');
  }

  let previousManifest: DeltaManifest | null = null;
  const liveManifestPath = path.join(liveDir, 'delta-manifest.json');
  if (fs.existsSync(liveManifestPath)) {
    try {
      previousManifest = JSON.parse(fs.readFileSync(liveManifestPath, 'utf8'));
    } catch {
      previousManifest = null;
    }
  }

  const stageDir = path.join(path.dirname(liveDir), `app-staging-${Date.now()}`);
  try {
    await extractZipArchive(zipPath, stageDir);

    // 1. Verify EVERY file in manifest inside staging BEFORE modifying liveDir
    for (const [rel, meta] of Object.entries(remoteManifest.files)) {
      const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!cleanRel || cleanRel.includes('..')) {
        throw new Error(`Unsafe path in delta manifest: ${rel}`);
      }
      const stagedPath = path.join(stageDir, cleanRel);
      if (!fs.existsSync(stagedPath)) {
        throw new Error(`Missing file in hot patch archive: ${cleanRel}`);
      }
      const actualSha = sha256FileSync(stagedPath);
      if (actualSha !== String(meta?.sha256 || '').toLowerCase()) {
        throw new Error(`SHA-256 mismatch for ${cleanRel}`);
      }
    }

    fs.mkdirSync(liveDir, { recursive: true });

    // 2. Compute diff against liveDir (to copy only changed files) and active root (for honest telemetry)
    const liveDiff = computeManifestDiff(remoteManifest, liveDir, previousManifest);
    const activeDiff = computeManifestDiff(remoteManifest, currentRootDir, previousManifest);

    for (const rel of liveDiff.changedFiles) {
      const src = path.join(stageDir, rel);
      const dst = path.join(liveDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }

    // Prune deleted files and stale Vite hashed assets
    for (const oldRel of liveDiff.removedFiles) {
      const target = path.join(liveDir, oldRel);
      if (fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // ignore
        }
      }
    }
    const assetsDir = path.join(liveDir, 'dist', 'assets');
    if (fs.existsSync(assetsDir)) {
      const wantedAssets = new Set(
        Object.keys(remoteManifest.files)
          .filter((k) => k.startsWith('dist/assets/'))
          .map((k) => path.basename(k))
      );
      for (const f of fs.readdirSync(assetsDir)) {
        if (!wantedAssets.has(f)) {
          try {
            fs.unlinkSync(path.join(assetsDir, f));
          } catch {
            // ignore
          }
        }
      }
    }

    // 3. Save manifest & ensure zero-UAC node_modules junction
    fs.writeFileSync(liveManifestPath, JSON.stringify(remoteManifest, null, 2) + '\n', 'utf8');
    if (bundledNodeModulesDir) {
      ensureNodeModulesJunction(liveDir, bundledNodeModulesDir);
    }

    // 4. Atomically write .hot-ready.json activation marker
    const marker = {
      version: String(remoteManifest.version),
      depsHash: String(remoteManifest.depsHash || localDepsHash),
      appliedAt: Date.now(),
      changedCount: activeDiff.changedCount,
      unchangedCount: activeDiff.unchangedCount,
      removedCount: activeDiff.removedCount,
      changedBytes: activeDiff.changedBytes,
      totalFiles: activeDiff.totalFiles,
    };
    const tmpMarker = path.join(liveDir, `.hot-ready.${Date.now()}.tmp`);
    const finalMarker = path.join(liveDir, '.hot-ready.json');
    fs.writeFileSync(tmpMarker, JSON.stringify(marker, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpMarker, finalMarker);

    return {
      ok: true,
      liveDir,
      version: marker.version,
      changedCount: activeDiff.changedCount,
      unchangedCount: activeDiff.unchangedCount,
      removedCount: activeDiff.removedCount,
      changedBytes: activeDiff.changedBytes,
      totalFiles: activeDiff.totalFiles,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}
