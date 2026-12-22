import path from 'path';

const GENERIC_FOLDERS = new Set([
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
  'temp',
  'tmp',
]);

const NOISE_WORDS = new Set([
  'episode',
  'episodes',
  'ep',
  'eps',
  'e',
  'part',
  'pt',
  'vol',
  'volume',
  'chapter',
  'ch',
  'season',
  's',
  'special',
  'ova',
  'ona',
  'hd',
  'fhd',
  'uhd',
  'sd',
  'sub',
  'subbed',
  'dub',
  'dubbed',
  'raw',
  'dual',
  'audio',
  'multi',
  'eng',
  'jpn',
  'jap',
  'english',
  'japanese',
  'x264',
  'x265',
  'h264',
  'h265',
  'hevc',
  'avc',
  'av1',
  '10bit',
  '8bit',
  'aac',
  'flac',
  'ac3',
  'dts',
  'webrip',
  'webdl',
  'web',
  'dl',
  'bluray',
  'bdrip',
  'bd',
  'dvdrip',
  'hdtv',
  'uncensored',
  'v2',
  'v3',
  'final',
  'complete',
  'batch',
]);

/**
 * Strips release groups, resolutions, codecs, season/episode markers, and noise
 * from a single video filename to isolate the likely series title.
 */
function cleanFilenameToTitle(filePath: string): string {
  let name = path.basename(filePath, path.extname(filePath));

  // Remove bracketed/parenthesized tags like [SubsPlease], (1080p), {HEVC}
  name = name.replace(/\[[^\]]*\]/g, ' ');
  name = name.replace(/\([^)]*\)/g, ' ');
  name = name.replace(/\{[^}]*\}/g, ' ');

  // Normalize separators
  name = name.replace(/[._]+/g, ' ');

  // Cut everything starting from S01E01 / S1E1 / 1x01 / Episode 01 / Ep 01 / - 01
  name = name.replace(/\bS\d{1,2}\s*E\d{1,4}\b.*$/i, '');
  name = name.replace(/\b\d{1,2}x\d{1,4}\b.*$/i, '');
  name = name.replace(/\b(?:episode|episodes|ep|eps)\.?\s*#?\s*\d{1,4}\b.*$/i, '');
  name = name.replace(/\b(?:season|s)\s*\d{1,2}\b.*$/i, '');
  name = name.replace(/[-–—:]\s*\d{1,4}(?:\s|$).*$/i, '');
  name = name.replace(/\b(2160p|1080p|720p|480p|360p|4k)\b.*$/i, '');

  // Strip trailing standalone numbers (like "Naruto 01")
  name = name.replace(/\s+#?\d{1,4}\s*$/, '');

  // Clean dangling punctuation
  name = name.replace(/[-–—:|_]+$/g, '').trim();
  name = name.replace(/^[-–—:|_]+/g, '').trim();

  // Filter out trailing noise tokens (e.g., "Episode", "Ep", "Sub", "HEVC")
  const tokens = name.split(/\s+/).filter(Boolean);
  while (tokens.length > 0) {
    const last = tokens[tokens.length - 1].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!last || NOISE_WORDS.has(last) || /^\d+$/.test(last)) {
      tokens.pop();
    } else {
      break;
    }
  }
  while (tokens.length > 0) {
    const first = tokens[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!first || NOISE_WORDS.has(first)) {
      tokens.shift();
    } else {
      break;
    }
  }

  return tokens.join(' ').trim();
}

/**
 * Smartly guesses the series name from selected episode filenames.
 * Finds repeated title words across episodes without letting words like "Episode"
 * leak into the title, and falls back to the parent folder only if it's meaningful.
 */
export function guessSeriesTitle(filePaths: string[]): string {
  if (filePaths.length === 0) return '';

  const cleanedList = filePaths.map(cleanFilenameToTitle).filter(Boolean);

  if (cleanedList.length === 1) {
    if (cleanedList[0].length >= 2) return formatTitleCaseIfNeeded(cleanedList[0]);
  }

  if (cleanedList.length >= 2) {
    // Tokenize each cleaned filename and compute the longest common prefix of tokens
    const tokenized = cleanedList.map((s) => s.split(/\s+/).filter(Boolean));
    const first = tokenized[0];
    const commonPrefix: string[] = [];

    for (let i = 0; i < first.length; i++) {
      const candidate = first[i];
      const lower = candidate.toLowerCase();
      // Require majority (>= 65%) agreement so 1 odd OVA filename doesn't break the title
      let matches = 0;
      for (const tokens of tokenized) {
        if (tokens[i] && tokens[i].toLowerCase() === lower) {
          matches++;
        }
      }
      if (matches / tokenized.length >= 0.65) {
        commonPrefix.push(candidate);
      } else {
        break;
      }
    }

    // Trim any noise words from the ends of the common prefix
    while (commonPrefix.length > 0) {
      const last = commonPrefix[commonPrefix.length - 1]
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      if (!last || NOISE_WORDS.has(last) || /^\d+$/.test(last)) {
        commonPrefix.pop();
      } else {
        break;
      }
    }

    const prefixTitle = commonPrefix.join(' ').replace(/[-–—:]+$/, '').trim();
    if (prefixTitle.length >= 2) {
      return formatTitleCaseIfNeeded(prefixTitle);
    }

    // Secondary fallback: most frequent cleaned title across episodes
    const counts = new Map<string, { raw: string; count: number }>();
    for (const c of cleanedList) {
      const key = c.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count++;
      else counts.set(key, { raw: c, count: 1 });
    }
    const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
    if (best && best.raw.length >= 2) {
      return formatTitleCaseIfNeeded(best.raw);
    }
  }

  // Fallback to parent folder name if not a generic system folder like "Downloads"
  const parentFolder = path.basename(path.dirname(filePaths[0])).trim();
  if (parentFolder && !GENERIC_FOLDERS.has(parentFolder.toLowerCase())) {
    const cleanedFolder = cleanFilenameToTitle(parentFolder + '.mp4');
    return cleanedFolder || parentFolder;
  }

  return 'New Series';
}

function formatTitleCaseIfNeeded(title: string): string {
  // If already mixed case, keep user's original casing
  if (/[a-z]/.test(title) && /[A-Z]/.test(title)) {
    return title;
  }
  // If all lowercase or all uppercase, convert to clean Title Case
  const smallWords = new Set(['of', 'the', 'and', 'in', 'to', 'a', 'an', 'on', 'no', 'wa', 'ga']);
  return title
    .toLowerCase()
    .split(/\s+/)
    .map((word, idx) =>
      idx > 0 && smallWords.has(word)
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(' ');
}
