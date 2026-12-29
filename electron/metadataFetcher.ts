import https from 'https';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { MetadataSearchResult } from './types';

function stripHtml(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function httpsJsonRequest(
  url: string,
  options: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> } = {}
): Promise<any> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const client = u.protocol === 'http:' ? http : https;
    const req = client.request(
      u,
      {
        method: options.method || 'GET',
        headers: {
          'User-Agent': 'EmberPlayer-Metadata/2.5',
          Accept: 'application/json',
          ...(options.body
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(options.body),
              }
            : {}),
          ...(options.headers || {}),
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
          return httpsJsonRequest(res.headers.location, options).then(resolve, reject);
        }
        let body = '';
        res.on('data', (c) => (body += c.toString('utf8')));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) {
            return reject(new Error(`Metadata API HTTP ${res.statusCode}`));
          }
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(12000, () => req.destroy(new Error('Metadata lookup timed out')));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function searchAniList(query: string): Promise<MetadataSearchResult[]> {
  const gql = `
    query ($search: String) {
      Page(page: 1, perPage: 8) {
        media(search: $search, type: ANIME, sort: POPULARITY_DESC) {
          id
          title { english romaji native }
          seasonYear
          episodes
          averageScore
          genres
          description(asHtml: false)
          coverImage { extraLarge large }
          bannerImage
          studios(isMain: true) { nodes { name } }
        }
      }
    }
  `;
  const data = await httpsJsonRequest('https://graphql.anilist.co', {
    method: 'POST',
    body: JSON.stringify({ query: gql, variables: { search: query } }),
  });

  const list: any[] = data?.data?.Page?.media || [];
  return list.map((m) => {
    const primary = m.title?.english || m.title?.romaji || m.title?.native || 'Untitled';
    const sub =
      m.title?.english && m.title?.romaji && m.title.english !== m.title.romaji
        ? m.title.romaji
        : undefined;
    return {
      id: `anilist:${m.id}`,
      source: 'anilist' as const,
      title: String(primary),
      subtitle: sub,
      year: typeof m.seasonYear === 'number' ? m.seasonYear : undefined,
      studio: m.studios?.nodes?.[0]?.name || undefined,
      episodesCount: typeof m.episodes === 'number' ? m.episodes : undefined,
      score: typeof m.averageScore === 'number' ? m.averageScore : undefined,
      genres: Array.isArray(m.genres) ? m.genres.slice(0, 6) : [],
      synopsis: stripHtml(m.description).slice(0, 650),
      coverUrl: m.coverImage?.extraLarge || m.coverImage?.large || undefined,
      bannerUrl: m.bannerImage || undefined,
    };
  });
}

async function searchTvMaze(query: string): Promise<MetadataSearchResult[]> {
  const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`;
  const list: any[] = await httpsJsonRequest(url);
  if (!Array.isArray(list)) return [];

  return list.slice(0, 8).map((entry) => {
    const s = entry.show || {};
    const year =
      typeof s.premiered === 'string' && s.premiered.length >= 4
        ? parseInt(s.premiered.slice(0, 4), 10) || undefined
        : undefined;
    const ratingAvg = typeof s.rating?.average === 'number' ? Math.round(s.rating.average * 10) : undefined;
    return {
      id: `tvmaze:${s.id}`,
      source: 'tvmaze' as const,
      title: String(s.name || 'Untitled'),
      year,
      studio: s.network?.name || s.webChannel?.name || undefined,
      score: ratingAvg,
      genres: Array.isArray(s.genres) ? s.genres.slice(0, 6) : [],
      synopsis: stripHtml(s.summary).slice(0, 650),
      coverUrl: s.image?.original || s.image?.medium || undefined,
    };
  });
}

/**
 * Searches AniList (for anime) and/or TVMaze (for TV series) with zero API keys required.
 */
export async function searchSeriesMetadata(
  query: string,
  type: 'anime' | 'series'
): Promise<MetadataSearchResult[]> {
  const clean = query.replace(/\bS\d{1,2}\b|\bSeason\s*\d+\b/gi, '').trim() || query.trim();
  if (!clean) return [];

  if (type === 'anime') {
    const anilist = await searchAniList(clean).catch(() => []);
    if (anilist.length > 0) return anilist;
    return searchTvMaze(clean).catch(() => []);
  }
  const tv = await searchTvMaze(clean).catch(() => []);
  if (tv.length > 0) return tv;
  return searchAniList(clean).catch(() => []);
}

/**
 * Downloads remote cover/banner artwork locally into `userData/covers/` so Ember Player
 * stays 100% offline-ready after fetching metadata.
 */
export function downloadImageToLocal(
  imageUrl: string,
  userDataDir: string,
  prefix: string
): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return resolve(undefined);
    const coversDir = path.join(userDataDir, 'covers');
    try {
      if (!fs.existsSync(coversDir)) fs.mkdirSync(coversDir, { recursive: true });
    } catch {
      return resolve(undefined);
    }

    const hash = crypto.createHash('md5').update(imageUrl).digest('hex').slice(0, 12);
    const extMatch = imageUrl.match(/\.(jpg|jpeg|png|webp)(?:\?|$)/i);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.jpg';
    const outPath = path.join(coversDir, `${prefix}-${hash}${ext}`);
    const partPath = `${outPath}.part`;

    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
      return resolve(outPath);
    }

    const download = (url: string, depth = 0) => {
      if (depth > 4) return resolve(undefined);
      const client = url.startsWith('http://') ? http : https;
      const req = client.get(
        url,
        { headers: { 'User-Agent': 'EmberPlayer-Metadata/2.5' } },
        (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            res.resume();
            return download(res.headers.location, depth + 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            return resolve(undefined);
          }
          const file = fs.createWriteStream(partPath);
          res.pipe(file);
          file.on('finish', () => {
            file.close(() => {
              try {
                if (fs.existsSync(partPath) && fs.statSync(partPath).size > 1024) {
                  if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
                  fs.renameSync(partPath, outPath);
                  resolve(outPath);
                } else {
                  if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
                  resolve(undefined);
                }
              } catch {
                resolve(undefined);
              }
            });
          });
          file.on('error', () => {
            try {
              if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
            } catch {
              // ignore
            }
            resolve(undefined);
          });
        }
      );
      req.setTimeout(15000, () => {
        req.destroy();
        resolve(undefined);
      });
      req.on('error', () => resolve(undefined));
    };

    download(imageUrl);
  });
}
