#!/usr/bin/env node
/**
 * Builds Ember Player's tiny hot-delta update artifacts:
 *   - release/delta-manifest.json
 *   - release/ember-player-hot-patch.zip (~250-450 KB)
 *
 * Contains ONLY app code (package.json, dist/, dist-electron/, assets/) so installed
 * Windows PCs update changed files silently in <2s with ZERO UAC and ZERO 197 MB EXE re-download.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'release');
const INCLUDE_DIRS = ['dist', 'dist-electron', 'assets'];
const INCLUDE_FILES = ['package.json'];

function computeDepsHash(pkg = {}) {
  const deps = pkg?.dependencies || {};
  const sortedDeps = Object.keys(deps)
    .sort()
    .reduce((acc, k) => {
      acc[k] = String(deps[k]);
      return acc;
    }, {});
  const payload = JSON.stringify({ dependencies: sortedDeps, electron: '' });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

function collectFiles(dirAbs, relPrefix, out) {
  if (!fs.existsSync(dirAbs)) return;
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const abs = path.join(dirAbs, entry.name);
    const rel = `${relPrefix}/${entry.name}`.replace(/\\/g, '/');
    if (entry.isDirectory()) {
      collectFiles(abs, rel, out);
    } else if (entry.isFile()) {
      out.push({ rel, abs });
    }
  }
}

export function buildHotPatch({ rootDir = ROOT, outDir = OUT_DIR } = {}) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const depsHash = computeDepsHash(pkg);

  const entries = [];
  for (const rel of INCLUDE_FILES) {
    const abs = path.join(rootDir, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      entries.push({ rel, abs });
    }
  }
  for (const dirRel of INCLUDE_DIRS) {
    collectFiles(path.join(rootDir, dirRel), dirRel, entries);
  }
  entries.sort((a, b) => a.rel.localeCompare(b.rel));

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-hot-patch-'));
  try {
    const runtimePkg = {
      name: pkg.name,
      version: pkg.version,
      description: pkg.description,
      main: pkg.main,
      dependencies: pkg.dependencies || {},
    };
    const runtimePkgBuf = Buffer.from(JSON.stringify(runtimePkg, null, 2) + '\n', 'utf8');

    const files = {};
    let totalRawBytes = 0;
    for (const e of entries) {
      const dst = path.join(stageDir, e.rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (e.rel === 'package.json') {
        fs.writeFileSync(dst, runtimePkgBuf);
        files[e.rel] = {
          sha256: crypto.createHash('sha256').update(runtimePkgBuf).digest('hex').toLowerCase(),
          size: runtimePkgBuf.length,
        };
        totalRawBytes += runtimePkgBuf.length;
      } else {
        fs.copyFileSync(e.abs, dst);
        const stat = fs.statSync(e.abs);
        files[e.rel] = {
          sha256: sha256File(e.abs),
          size: stat.size,
        };
        totalRawBytes += stat.size;
      }
    }

    const manifest = {
      schema: 1,
      version: String(pkg.version || '0.0.0'),
      depsHash,
      generatedAt: new Date().toISOString(),
      fileCount: entries.length,
      totalRawBytes,
      files,
    };

    fs.mkdirSync(outDir, { recursive: true });
    const manifestOutPath = path.join(outDir, 'delta-manifest.json');
    const zipOutPath = path.join(outDir, 'ember-player-hot-patch.zip');
    const manifestText = JSON.stringify(manifest, null, 2) + '\n';
    fs.writeFileSync(manifestOutPath, manifestText, 'utf8');
    fs.writeFileSync(path.join(stageDir, 'delta-manifest.json'), manifestText, 'utf8');

    if (fs.existsSync(zipOutPath)) fs.unlinkSync(zipOutPath);
    if (process.platform === 'win32') {
      const esc = (p) => p.replace(/'/g, "''");
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Compress-Archive -Path '${esc(stageDir)}\\*' -DestinationPath '${esc(zipOutPath)}' -CompressionLevel Optimal -Force`,
        ],
        { stdio: 'inherit' }
      );
    } else {
      execFileSync('zip', ['-r', '-9', '-q', zipOutPath, '.'], {
        cwd: stageDir,
        stdio: 'inherit',
      });
    }

    const zipSize = fs.statSync(zipOutPath).size;
    return {
      version: manifest.version,
      depsHash,
      fileCount: entries.length,
      totalRawBytes,
      zipSize,
      manifestPath: manifestOutPath,
      zipPath: zipOutPath,
    };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  const res = buildHotPatch();
  console.log(
    `Built Ember Player hot-delta patch v${res.version}: ${res.fileCount} files (${(
      res.zipSize / 1024
    ).toFixed(1)} KB zip, depsHash=${res.depsHash.slice(0, 12)})`
  );
}
