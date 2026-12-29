/**
 * Episode Guide, Story Arc Grouping, Filler Badges & Franchise Timeline (#10 & #12)
 *
 * Zero-API-key enrichment combining:
 *  - Curated Story Arc & Canon/Mixed/Filler maps for major long-running anime (works offline too!)
 *  - Jikan v4 (MyAnimeList) per-episode official titles, air dates, ratings, filler & recap flags
 *  - TVMaze per-episode official titles, air dates, and summaries for TV shows
 *  - AniList GraphQL Franchise Relations (Prequel, Sequel, Movie, OVA, Side Story)
 */

import https from 'https';
import { Episode, FranchiseRelation, Series } from './types';

function httpsGetJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'EmberPlayer-Guide/2.6', Accept: 'application/json' } },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          return httpsGetJson(res.headers.location).then(resolve, reject);
        }
        let body = '';
        res.on('data', (c) => (body += c.toString('utf8')));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) {
            return reject(new Error(`Guide HTTP ${res.statusCode}`));
          }
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(12000, () => req.destroy(new Error('Guide request timed out')));
    req.on('error', reject);
  });
}

function httpsPostGraphql(query: string, variables: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const bodyStr = JSON.stringify({ query, variables });
    const req = https.request(
      'https://graphql.anilist.co',
      {
        method: 'POST',
        headers: {
          'User-Agent': 'EmberPlayer-Guide/2.6',
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(bodyStr)),
          Accept: 'application/json',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c.toString('utf8')));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(12000, () => req.destroy(new Error('AniList GraphQL timed out')));
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

function stripHtml(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/* ============================================================================
   Curated Story Arc & Filler Ranges for Top Anime (Instant + Offline Ready)
   ============================================================================ */
interface ArcRange {
  name: string;
  start: number;
  end: number;
  status?: 'canon' | 'mixed' | 'filler';
}

const CURATED_ARCS: Array<{ match: RegExp; arcs: ArcRange[] }> = [
  {
    match: /^naruto\b(?!.*shipp)/i,
    arcs: [
      { name: 'Prologue — Land of Waves', start: 1, end: 19, status: 'canon' },
      { name: 'Chunin Exams', start: 20, end: 67, status: 'canon' },
      { name: 'Konoha Crush', start: 68, end: 80, status: 'canon' },
      { name: 'Search for Tsunade', start: 81, end: 100, status: 'canon' },
      { name: 'Land of Tea Escort (Filler)', start: 101, end: 106, status: 'filler' },
      { name: 'Sasuke Recovery Mission', start: 107, end: 135, status: 'canon' },
      { name: 'Pre-Shippuden Filler Arcs', start: 136, end: 219, status: 'filler' },
      { name: 'Departure Finale', start: 220, end: 220, status: 'mixed' },
    ],
  },
  {
    match: /naruto.*shipp/i,
    arcs: [
      { name: 'Kazekage Rescue Mission', start: 1, end: 32, status: 'canon' },
      { name: 'Tenchi Bridge Reconnaissance', start: 33, end: 53, status: 'canon' },
      { name: 'Twelve Guardian Ninja (Filler)', start: 54, end: 71, status: 'filler' },
      { name: 'Akatsuki Suppression Mission', start: 72, end: 88, status: 'canon' },
      { name: 'Three-Tails Appearance (Filler)', start: 89, end: 112, status: 'filler' },
      { name: 'Itachi Pursuit & Jiraiya Tale', start: 113, end: 143, status: 'canon' },
      { name: 'Six-Tails Unleashed (Filler)', start: 144, end: 151, status: 'filler' },
      { name: "Pain's Assault", start: 152, end: 175, status: 'canon' },
      { name: 'Past Arc: Locus of Konoha (Filler)', start: 176, end: 196, status: 'filler' },
      { name: 'Five Kage Summit', start: 197, end: 222, status: 'canon' },
      { name: 'Paradise Life on a Boat (Filler)', start: 223, end: 242, status: 'filler' },
      { name: 'Fourth Shinobi World War', start: 243, end: 346, status: 'mixed' },
      { name: 'Kakashi Anbu Arc (Filler)', start: 349, end: 361, status: 'filler' },
      { name: 'War Climax & Kaguya Strikes', start: 362, end: 479, status: 'mixed' },
      { name: 'Post-War Epilogue & Epilogues', start: 480, end: 500, status: 'canon' },
    ],
  },
  {
    match: /\bone\s*piece\b/i,
    arcs: [
      { name: 'East Blue Saga', start: 1, end: 53, status: 'canon' },
      { name: 'Warship Island (Filler)', start: 54, end: 61, status: 'filler' },
      { name: 'Alabasta Saga', start: 62, end: 130, status: 'canon' },
      { name: 'Post-Alabasta & Goat Island (Filler)', start: 131, end: 143, status: 'filler' },
      { name: 'Skypiea Saga', start: 144, end: 195, status: 'canon' },
      { name: 'G-8 Fortress (Filler)', start: 196, end: 206, status: 'filler' },
      { name: 'Water 7 & Enies Lobby', start: 207, end: 325, status: 'canon' },
      { name: 'Ice Hunter (Filler)', start: 326, end: 336, status: 'filler' },
      { name: 'Thriller Bark', start: 337, end: 381, status: 'canon' },
      { name: 'Spa Island (Filler)', start: 382, end: 384, status: 'filler' },
      { name: 'Summit War & Marineford', start: 385, end: 516, status: 'canon' },
      { name: 'Fish-Man Island', start: 517, end: 574, status: 'canon' },
      { name: 'Punk Hazard & Dressrosa', start: 579, end: 746, status: 'canon' },
      { name: 'Zou & Whole Cake Island', start: 751, end: 877, status: 'canon' },
      { name: 'Wano Country Saga', start: 890, end: 1085, status: 'canon' },
      { name: 'Egghead Arc', start: 1086, end: 1200, status: 'canon' },
    ],
  },
  {
    match: /\bbleach\b(?!.*thousand)/i,
    arcs: [
      { name: 'Agent of the Shinigami', start: 1, end: 20, status: 'canon' },
      { name: 'Soul Society', start: 21, end: 63, status: 'canon' },
      { name: 'The Bount Arc (Filler)', start: 64, end: 109, status: 'filler' },
      { name: 'Arrancar Arrival & Hueco Mundo', start: 110, end: 167, status: 'canon' },
      { name: 'New Captain Shusuke Amagai (Filler)', start: 168, end: 189, status: 'filler' },
      { name: 'Arrancar vs Shinigami', start: 190, end: 229, status: 'canon' },
      { name: 'Zanpakuto Unknown Tales (Filler)', start: 230, end: 265, status: 'filler' },
      { name: 'Fake Karakura Town & Deicide', start: 266, end: 310, status: 'canon' },
      { name: 'Gotei 13 Invading Army (Filler)', start: 311, end: 341, status: 'filler' },
      { name: 'The Lost Substitute Shinigami', start: 342, end: 366, status: 'canon' },
    ],
  },
  {
    match: /jujutsu\s*kaisen/i,
    arcs: [
      { name: 'Fearsome Womb', start: 1, end: 8, status: 'canon' },
      { name: 'Vs. Mahito', start: 9, end: 13, status: 'canon' },
      { name: 'Kyoto Goodwill Event', start: 14, end: 21, status: 'canon' },
      { name: 'Death Painting', start: 22, end: 24, status: 'canon' },
      { name: 'Hidden Inventory / Premature Death', start: 25, end: 29, status: 'canon' },
      { name: 'Shibuya Incident', start: 30, end: 47, status: 'canon' },
    ],
  },
  {
    match: /hunter\s*x\s*hunter/i,
    arcs: [
      { name: 'Hunter Exam', start: 1, end: 21, status: 'canon' },
      { name: 'Zoldyck Family', start: 22, end: 26, status: 'canon' },
      { name: 'Heavens Arena', start: 27, end: 36, status: 'canon' },
      { name: 'Yorknew City', start: 37, end: 58, status: 'canon' },
      { name: 'Greed Island', start: 59, end: 75, status: 'canon' },
      { name: 'Chimera Ant', start: 76, end: 136, status: 'canon' },
      { name: '13th Hunter Chairman Election', start: 137, end: 148, status: 'canon' },
    ],
  },
  {
    match: /attack\s*on\s*titan|shingeki\s*no\s*kyojin/i,
    arcs: [
      { name: 'Fall of Shiganshina & Trost', start: 1, end: 13, status: 'canon' },
      { name: 'Female Titan Arc', start: 14, end: 25, status: 'canon' },
      { name: 'Clash of the Titans', start: 26, end: 37, status: 'canon' },
      { name: 'Royal Government & Return to Shiganshina', start: 38, end: 59, status: 'canon' },
      { name: 'Marley & War for Paradis', start: 60, end: 87, status: 'canon' },
    ],
  },
  {
    match: /demon\s*slayer|kimetsu\s*no\s*yaiba/i,
    arcs: [
      { name: 'Final Selection & Asakusa', start: 1, end: 10, status: 'canon' },
      { name: 'Tsuzumi Mansion & Mount Natagumo', start: 11, end: 26, status: 'canon' },
      { name: 'Mugen Train', start: 27, end: 33, status: 'canon' },
      { name: 'Entertainment District', start: 34, end: 44, status: 'canon' },
      { name: 'Swordsmith Village', start: 45, end: 55, status: 'canon' },
      { name: 'Hashira Training', start: 56, end: 63, status: 'canon' },
    ],
  },
  {
    match: /dragon\s*ball\s*z/i,
    arcs: [
      { name: 'Saiyan Saga', start: 1, end: 35, status: 'canon' },
      { name: 'Namek & Frieza Saga', start: 36, end: 107, status: 'canon' },
      { name: 'Garlic Jr. Saga (Filler)', start: 108, end: 117, status: 'filler' },
      { name: 'Androids & Cell Games Saga', start: 118, end: 194, status: 'canon' },
      { name: 'Other World Tournament (Filler)', start: 195, end: 199, status: 'filler' },
      { name: 'Majin Buu Saga', start: 200, end: 291, status: 'canon' },
    ],
  },
  {
    match: /black\s*clover/i,
    arcs: [
      { name: 'Magic Knights Entrance & Dungeon', start: 1, end: 19, status: 'canon' },
      { name: 'Eye of the Midnight Sun', start: 20, end: 50, status: 'canon' },
      { name: 'Witches Forest & Royal Knights', start: 51, end: 84, status: 'canon' },
      { name: 'Elf Reincarnation', start: 85, end: 129, status: 'canon' },
      { name: 'Devil Banishers (Filler)', start: 130, end: 157, status: 'filler' },
      { name: 'Spade Kingdom Raid', start: 158, end: 170, status: 'canon' },
    ],
  },
];

function lookupCuratedArc(seriesTitle: string, epNum: number): ArcRange | undefined {
  for (const entry of CURATED_ARCS) {
    if (entry.match.test(seriesTitle)) {
      return entry.arcs.find((a) => epNum >= a.start && epNum <= a.end);
    }
  }
  return undefined;
}

export interface SeriesGuideResult {
  anilistId?: number;
  malId?: number;
  tvmazeId?: number;
  episodePatches: Record<
    string,
    Partial<
      Pick<
        Episode,
        'officialTitle' | 'synopsis' | 'airDate' | 'communityScore' | 'canonStatus' | 'arcName'
      >
    >
  >;
  franchiseRelations: FranchiseRelation[];
  enrichedCount: number;
  fillerCount: number;
}

/**
 * Enriches a series with official Episode Titles, Spoiler-Safe Synopses, Air Dates,
 * Community Scores, Canon/Filler flags, Story Arc names, and Franchise Timeline links!
 */
export async function fetchSeriesEpisodeGuide(
  series: Series,
  allLibrarySeries: Series[]
): Promise<SeriesGuideResult> {
  const cleanTitle =
    series.title.replace(/\bS\d{1,2}\b|\bSeason\s*\d+\b/gi, '').trim() || series.title.trim();
  let anilistId = series.anilistId;
  let malId = series.malId;
  let tvmazeId = series.tvmazeId;
  const franchiseRelations: FranchiseRelation[] = [];
  const episodePatches: SeriesGuideResult['episodePatches'] = {};

  // Map existing library series titles for automatic Franchise linking
  const findLocalMatch = (relTitle: string, relAnilistId?: number): string | undefined => {
    if (relAnilistId) {
      const byId = allLibrarySeries.find(
        (s) => s.id !== series.id && s.anilistId === relAnilistId
      );
      if (byId) return byId.id;
    }
    const norm = relTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm.length < 3) return undefined;
    const hit = allLibrarySeries.find((s) => {
      if (s.id === series.id) return false;
      const sn = s.title.toLowerCase().replace(/[^a-z0-9]/g, '');
      return sn === norm || sn.includes(norm) || norm.includes(sn);
    });
    return hit?.id;
  };

  // 1) AniList GraphQL: resolve IDs + Franchise Relations (Prequel/Sequel/Movie/OVA)
  if (series.type === 'anime') {
    try {
      const gql = anilistId
        ? `
          query ($id: Int) {
            Media(id: $id, type: ANIME) {
              id idMal
              relations {
                edges {
                  relationType
                  node {
                    id format seasonYear type
                    title { english romaji }
                    coverImage { large }
                  }
                }
              }
            }
          }
        `
        : `
          query ($search: String) {
            Media(search: $search, type: ANIME) {
              id idMal
              relations {
                edges {
                  relationType
                  node {
                    id format seasonYear type
                    title { english romaji }
                    coverImage { large }
                  }
                }
              }
            }
          }
        `;
      const data = await httpsPostGraphql(
        gql,
        anilistId ? { id: anilistId } : { search: cleanTitle }
      );
      const media = data?.data?.Media;
      if (media) {
        if (typeof media.id === 'number') anilistId = media.id;
        if (typeof media.idMal === 'number') malId = media.idMal;
        const edges: any[] = media.relations?.edges || [];
        const allowedRel = new Set([
          'PREQUEL',
          'SEQUEL',
          'SIDE_STORY',
          'PARENT',
          'ALTERNATIVE',
          'SUMMARY',
        ]);
        for (const edge of edges) {
          const node = edge?.node;
          if (!node || node.type !== 'ANIME') continue;
          const relType = String(edge.relationType || '');
          if (!allowedRel.has(relType)) continue;
          const relTitle = node.title?.english || node.title?.romaji || 'Related';
          franchiseRelations.push({
            id: `anilist:${node.id}`,
            title: String(relTitle),
            relationType: relType.replace(/_/g, ' '),
            year: typeof node.seasonYear === 'number' ? node.seasonYear : undefined,
            format: node.format || undefined,
            coverUrl: node.coverImage?.large || undefined,
            anilistId: typeof node.id === 'number' ? node.id : undefined,
            matchedSeriesId: findLocalMatch(String(relTitle), node.id),
          });
        }
      }
    } catch {
      // continue to episode guide
    }
  }

  // 2) Fetch per-episode metadata (Jikan v4 for Anime, TVMaze for TV Series)
  const byEpNum = new Map<
    number,
    {
      officialTitle?: string;
      synopsis?: string;
      airDate?: string;
      communityScore?: number;
      canonStatus?: 'canon' | 'mixed' | 'filler' | 'recap';
    }
  >();

  if (series.type === 'anime' && malId) {
    try {
      // Fetch up to 3 pages (300 eps) politely without hitting Jikan rate limits
      const maxEpNum = Math.max(1, ...series.episodes.map((e) => e.episodeNumber));
      const maxPages = Math.min(4, Math.ceil(maxEpNum / 100));
      for (let page = 1; page <= maxPages; page++) {
        const jikan = await httpsGetJson(
          `https://api.jikan.moe/v4/anime/${malId}/episodes?page=${page}`
        );
        const rows: any[] = jikan?.data || [];
        for (const row of rows) {
          const num = Number(row.mal_id);
          if (!Number.isFinite(num) || num <= 0) continue;
          const canonStatus: 'canon' | 'filler' | 'recap' = row.recap
            ? 'recap'
            : row.filler
            ? 'filler'
            : 'canon';
          byEpNum.set(num, {
            officialTitle: row.title ? String(row.title) : undefined,
            airDate: typeof row.aired === 'string' ? row.aired.slice(0, 10) : undefined,
            communityScore:
              typeof row.score === 'number' && row.score > 0
                ? Math.round(row.score * 20) / 10 // Jikan 1..5 -> 10-pt scale
                : undefined,
            canonStatus,
          });
        }
        if (!jikan?.pagination?.has_next_page) break;
        await new Promise((r) => setTimeout(r, 380));
      }
    } catch {
      // fall back to TVMaze / curated arcs
    }
  }

  // Also query TVMaze for TV shows OR for anime episode synopses (Jikan list endpoint omits synopsis!)
  try {
    if (!tvmazeId) {
      const search = await httpsGetJson(
        `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(cleanTitle)}`
      );
      if (Array.isArray(search) && search[0]?.show?.id) {
        tvmazeId = Number(search[0].show.id);
      }
    }
    if (tvmazeId) {
      const tvEps = await httpsGetJson(`https://api.tvmaze.com/shows/${tvmazeId}/episodes`);
      if (Array.isArray(tvEps)) {
        tvEps.forEach((row: any, idx: number) => {
          const absNum = idx + 1;
          const epInSeason = Number(row.number) || absNum;
          const existing = byEpNum.get(absNum) || byEpNum.get(epInSeason) || {};
          const summary = stripHtml(row.summary).slice(0, 360) || existing.synopsis;
          const rating =
            typeof row.rating?.average === 'number' ? row.rating.average : existing.communityScore;
          const merged = {
            officialTitle: existing.officialTitle || (row.name ? String(row.name) : undefined),
            synopsis: summary || undefined,
            airDate: existing.airDate || (row.airdate ? String(row.airdate) : undefined),
            communityScore: rating,
            canonStatus: existing.canonStatus,
          };
          byEpNum.set(absNum, merged);
          if (!byEpNum.has(epInSeason)) byEpNum.set(epInSeason, merged);
        });
      }
    }
  } catch {
    // TVMaze optional
  }

  // 3) Combine API data + Curated Arcs & Filler tags for every episode in the series
  let enrichedCount = 0;
  let fillerCount = 0;

  for (const ep of series.episodes) {
    const apiEntry = byEpNum.get(ep.episodeNumber);
    const arc = lookupCuratedArc(series.title, ep.episodeNumber);
    const canonStatus =
      apiEntry?.canonStatus ||
      arc?.status ||
      (series.type === 'anime' ? undefined : undefined);

    const patch: SeriesGuideResult['episodePatches'][string] = {};
    if (apiEntry?.officialTitle) patch.officialTitle = apiEntry.officialTitle;
    if (apiEntry?.synopsis) patch.synopsis = apiEntry.synopsis;
    if (apiEntry?.airDate) patch.airDate = apiEntry.airDate;
    if (typeof apiEntry?.communityScore === 'number') {
      patch.communityScore = apiEntry.communityScore;
    }
    if (canonStatus) patch.canonStatus = canonStatus;
    if (arc?.name) patch.arcName = arc.name;

    if (Object.keys(patch).length > 0) {
      episodePatches[ep.id] = patch;
      enrichedCount++;
      if (canonStatus === 'filler' || canonStatus === 'recap') fillerCount++;
    }
  }

  return {
    anilistId,
    malId,
    tvmazeId,
    episodePatches,
    franchiseRelations,
    enrichedCount,
    fillerCount,
  };
}
