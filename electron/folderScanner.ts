import fs from 'fs';
import path from 'path';
import { FolderScanResult, Series, SeriesFileHealth } from './types';
import { guessSeriesTitle } from './titleGuesser';

export const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mkv',
  '.webm',
  '.avi',
  '.mov',
  '.m4v',
  '.flv',
  '.wmv',
  '.ts',
]);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function isVideoFile(filePath: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/**
 * Recursively scans a folder for all video files.
 * If videos live inside subfolders (e.g. "Season 1", "Season 2", "OVA"),
 * each file receives a `season` label derived from its subfolder name.
 */
export function scanVideoFolder(folderPath: string): FolderScanResult {
  const collected: Array<{ filePath: string; relativePath: string; season?: string }> = [];

  function walk(currentDir: string, depth: number): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    // Sort entries naturally so seasons and episodes are discovered in clean order
    entries.sort((a, b) => collator.compare(a.name, b.name));

    for (const entry of entries) {
      // Skip hidden/system folders like .git, @eaDir, $RECYCLE.BIN
      if (entry.name.startsWith('.') || entry.name.startsWith('$')) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        // Limit recursion depth to avoid infinite loops / huge trees
        if (depth < 4) {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile() && isVideoFile(fullPath)) {
        const rel = path.relative(folderPath, fullPath);
        const relDir = path.dirname(rel);
        let season: string | undefined;
        if (relDir && relDir !== '.') {
          // Use the top-level subfolder (or joined subfolder path if nested) as season name
          const parts = relDir.split(path.sep).filter(Boolean);
          season = parts.length === 1 ? cleanSeasonLabel(parts[0]) : parts.map(cleanSeasonLabel).join(' / ');
        }
        collected.push({
          filePath: fullPath,
          relativePath: rel,
          season,
        });
      }
    }
  }

  walk(folderPath, 0);

  // If there are videos both in subfolders AND in the root folder, label root ones "Extras / Root"
  const hasSubfolderSeasons = collected.some((f) => Boolean(f.season));
  if (hasSubfolderSeasons) {
    for (const item of collected) {
      if (!item.season) {
        item.season = 'Main Folder';
      }
    }
  }

  const seasons = Array.from(
    new Set(collected.map((f) => f.season).filter((s): s is string => Boolean(s)))
  ).sort((a, b) => collator.compare(a, b));

  // Suggest series title from the selected folder name first (if meaningful), otherwise from filenames
  const folderName = path.basename(folderPath).trim();
  const genericFolders = new Set([
    'downloads',
    'download',
    'videos',
    'video',
    'desktop',
    'documents',
    'movies',
    'anime',
    'series',
    'shows',
    'media',
    'new folder',
  ]);
  const suggestedName =
    folderName && !genericFolders.has(folderName.toLowerCase())
      ? folderName.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim()
      : guessSeriesTitle(collected.map((c) => c.filePath));

  return {
    folderPath,
    suggestedName: suggestedName || 'New Series',
    files: collected,
    seasons,
  };
}

function cleanSeasonLabel(raw: string): string {
  return raw.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim() || raw;
}

/**
 * Checks whether every episode file in a series still exists on disk.
 */
export function checkSeriesFileHealth(series: Series): SeriesFileHealth {
  const missingEpisodeIds: string[] = [];
  for (const ep of series.episodes) {
    if (!ep.filePath || !fs.existsSync(ep.filePath)) {
      missingEpisodeIds.push(ep.id);
    }
  }
  return {
    seriesId: series.id,
    total: series.episodes.length,
    missingCount: missingEpisodeIds.length,
    missingEpisodeIds,
  };
}

export function checkAllLibraryHealth(seriesList: Series[]): Record<string, SeriesFileHealth> {
  const result: Record<string, SeriesFileHealth> = {};
  for (const s of seriesList) {
    result[s.id] = checkSeriesFileHealth(s);
  }
  return result;
}

/**
 * Matches existing episodes of a series to files discovered inside a new relocated folder,
 * preserving all metadata (watch progress, intros, watermarks, etc.).
 */
export function matchEpisodesToFolder(
  series: Series,
  scan: FolderScanResult
): {
  matched: Map<string, { filePath: string; relativePath: string; season?: string }>;
  unmatchedEpisodeIds: string[];
  unmatchedNewFiles: Array<{ filePath: string; relativePath: string; season?: string }>;
} {
  const matched = new Map<string, { filePath: string; relativePath: string; season?: string }>();
  const usedNewPaths = new Set<string>();

  // Index scanned files for fast lookup
  const byRelPath = new Map<string, (typeof scan.files)[number]>();
  const bySeasonAndName = new Map<string, (typeof scan.files)[number]>();
  const byFileName = new Map<string, Array<(typeof scan.files)[number]>>();
  const byStem = new Map<string, Array<(typeof scan.files)[number]>>();

  for (const f of scan.files) {
    const relKey = f.relativePath.replace(/\\/g, '/').toLowerCase();
    byRelPath.set(relKey, f);

    const base = path.basename(f.filePath).toLowerCase();
    const stem = path.basename(f.filePath, path.extname(f.filePath)).toLowerCase();
    const seasonKey = `${(f.season || '').toLowerCase()}::${base}`;
    bySeasonAndName.set(seasonKey, f);

    const nameList = byFileName.get(base) || [];
    nameList.push(f);
    byFileName.set(base, nameList);

    const stemList = byStem.get(stem) || [];
    stemList.push(f);
    byStem.set(stem, stemList);
  }

  const pickUnused = (
    candidates: Array<(typeof scan.files)[number]> | undefined
  ): (typeof scan.files)[number] | undefined => {
    if (!candidates) return undefined;
    return candidates.find((c) => !usedNewPaths.has(c.filePath.toLowerCase()));
  };

  const unmatchedEpisodeIds: string[] = [];

  for (const ep of series.episodes) {
    let found: (typeof scan.files)[number] | undefined;

    // 1) Exact relative path match
    if (ep.relativePath) {
      const relKey = ep.relativePath.replace(/\\/g, '/').toLowerCase();
      const cand = byRelPath.get(relKey);
      if (cand && !usedNewPaths.has(cand.filePath.toLowerCase())) {
        found = cand;
      }
    }

    // 2) Same season + filename match
    const base = path.basename(ep.filePath).toLowerCase();
    if (!found && ep.season) {
      const cand = bySeasonAndName.get(`${ep.season.toLowerCase()}::${base}`);
      if (cand && !usedNewPaths.has(cand.filePath.toLowerCase())) {
        found = cand;
      }
    }

    // 3) Exact filename match anywhere in folder
    if (!found) {
      found = pickUnused(byFileName.get(base));
    }

    // 4) Stem match (e.g., if converted from .mkv to .mp4)
    if (!found) {
      const stem = path.basename(ep.filePath, path.extname(ep.filePath)).toLowerCase();
      found = pickUnused(byStem.get(stem));
    }

    if (found) {
      usedNewPaths.add(found.filePath.toLowerCase());
      matched.set(ep.id, {
        filePath: found.filePath,
        relativePath: found.relativePath,
        season: found.season,
      });
    } else {
      unmatchedEpisodeIds.push(ep.id);
    }
  }

  const unmatchedNewFiles = scan.files.filter(
    (f) => !usedNewPaths.has(f.filePath.toLowerCase())
  );

  return { matched, unmatchedEpisodeIds, unmatchedNewFiles };
}
