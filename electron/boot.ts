import { app } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const BUNDLED_ROOT = path.resolve(__dirname, '..');

function compareSemverStr(a: string, b: string): number {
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
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function computeBundledDepsHash(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(BUNDLED_ROOT, 'package.json'), 'utf8'));
    const deps = pkg?.dependencies || {};
    const sorted = Object.keys(deps)
      .sort()
      .reduce<Record<string, string>>((acc, k) => {
        acc[k] = String(deps[k]);
        return acc;
      }, {});
    return crypto
      .createHash('sha256')
      .update(JSON.stringify({ dependencies: sorted, electron: '' }))
      .digest('hex')
      .slice(0, 24);
  } catch {
    return '';
  }
}

function resolveBundledNodeModulesDir(): string {
  const unpacked = BUNDLED_ROOT.replace(/app\.asar$/i, 'app.asar.unpacked');
  const cand1 = path.join(unpacked, 'node_modules');
  if (fs.existsSync(cand1)) return cand1;
  const cand2 = path.join(BUNDLED_ROOT, 'node_modules');
  if (fs.existsSync(cand2)) return cand2;
  return '';
}

function resolveHotLiveDir(): string {
  if (process.env.EMBER_HOT_DIR) return path.resolve(process.env.EMBER_HOT_DIR);
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'EmberPlayer', 'app-live');
}

function resolveBootTarget(): { root: string; liveVersion?: string } {
  // Never override a local Git dev checkout with a hot overlay
  if (!app.isPackaged && fs.existsSync(path.join(BUNDLED_ROOT, '.git'))) {
    return { root: BUNDLED_ROOT };
  }

  try {
    const liveDir = resolveHotLiveDir();
    const markerPath = path.join(liveDir, '.hot-ready.json');
    if (!fs.existsSync(markerPath)) return { root: BUNDLED_ROOT };

    const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    if (!marker || marker.disabled || !marker.version) return { root: BUNDLED_ROOT };

    const bundledPkg = JSON.parse(fs.readFileSync(path.join(BUNDLED_ROOT, 'package.json'), 'utf8'));
    const bundledVer = String(bundledPkg.version || '0.0.0');
    const bundledDeps = computeBundledDepsHash();

    if (compareSemverStr(marker.version, bundledVer) <= 0) return { root: BUNDLED_ROOT };
    if (bundledDeps && marker.depsHash && marker.depsHash !== bundledDeps) {
      return { root: BUNDLED_ROOT };
    }

    const requiredFiles = [
      path.join(liveDir, 'dist-electron', 'main.js'),
      path.join(liveDir, 'dist-electron', 'preload.js'),
      path.join(liveDir, 'dist', 'index.html'),
      path.join(liveDir, 'package.json'),
    ];
    if (!requiredFiles.every((f) => fs.existsSync(f))) {
      return { root: BUNDLED_ROOT };
    }

    // Maintain zero-UAC NTFS Directory Junction to bundled unpacked node_modules
    const nmSrc = resolveBundledNodeModulesDir();
    const nmDst = path.join(liveDir, 'node_modules');
    if (nmSrc) {
      try {
        if (fs.existsSync(nmDst)) {
          const st = fs.lstatSync(nmDst);
          if (
            st.isSymbolicLink() &&
            path.resolve(fs.readlinkSync(nmDst)).toLowerCase() !== path.resolve(nmSrc).toLowerCase()
          ) {
            fs.unlinkSync(nmDst);
            fs.symlinkSync(nmSrc, nmDst, 'junction');
          }
        } else {
          fs.symlinkSync(nmSrc, nmDst, 'junction');
        }
      } catch {
        return { root: BUNDLED_ROOT };
      }
    }

    return { root: liveDir, liveVersion: String(marker.version) };
  } catch {
    return { root: BUNDLED_ROOT };
  }
}

const bundledNodeModules = resolveBundledNodeModulesDir();
process.env.EMBER_BUNDLED_ROOT = BUNDLED_ROOT;
process.env.EMBER_BUNDLED_NODE_MODULES = bundledNodeModules;

const target = resolveBootTarget();
process.env.EMBER_ACTIVE_ROOT = target.root;
if (target.liveVersion) {
  process.env.EMBER_LIVE_VERSION = target.liveVersion;
}

if (target.root !== BUNDLED_ROOT) {
  try {
    // Allow hot-patched code in app-live to resolve both unpacked and asar-bundled modules
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const NodeModule = require('module');
    const extraPaths = [
      path.join(BUNDLED_ROOT, 'node_modules'),
      bundledNodeModules,
    ].filter(Boolean);
    for (const p of extraPaths) {
      if (Array.isArray(NodeModule.globalPaths) && !NodeModule.globalPaths.includes(p)) {
        NodeModule.globalPaths.push(p);
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require(path.join(target.root, 'dist-electron', 'main.js'));
  } catch (err) {
    console.error('[HotBoot] Failed to boot hot overlay, rolling back to bundled app:', err);
    try {
      const markerPath = path.join(target.root, '.hot-ready.json');
      if (fs.existsSync(markerPath)) {
        const cur = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
        cur.disabled = true;
        cur.disabledAt = Date.now();
        fs.writeFileSync(markerPath, JSON.stringify(cur, null, 2), 'utf8');
      }
    } catch {
      // ignore
    }
    delete process.env.EMBER_LIVE_VERSION;
    process.env.EMBER_ACTIVE_ROOT = BUNDLED_ROOT;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require(path.join(BUNDLED_ROOT, 'dist-electron', 'main.js'));
  }
} else {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require(path.join(BUNDLED_ROOT, 'dist-electron', 'main.js'));
}
