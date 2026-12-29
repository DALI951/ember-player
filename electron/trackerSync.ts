/**
 * 2-Way AniList & MyAnimeList Auto-Scrobbling (#09)
 *
 * - Connects to AniList GraphQL API (Personal Access Token / Implicit OAuth token)
 * - Connects to MyAnimeList API v2 (OAuth2 Access Token)
 * - Auto-resolves series -> AniList ID & MAL ID
 * - Updates episode progress + status + score automatically at 85% watched (with Undo support!)
 */

import https from 'https';
import { TrackerConfig } from './types';

function httpsRequestJson(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH';
    headers?: Record<string, string>;
    body?: string;
  } = {}
): Promise<any> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      u,
      {
        method: options.method || 'GET',
        headers: {
          'User-Agent': 'EmberPlayer-Tracker/2.6',
          Accept: 'application/json',
          ...(options.body
            ? { 'Content-Length': String(Buffer.byteLength(options.body)) }
            : {}),
          ...(options.headers || {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c.toString('utf8')));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) {
            return reject(
              new Error(`Tracker API HTTP ${res.statusCode}: ${data.slice(0, 200)}`)
            );
          }
          try {
            resolve(data ? JSON.parse(data) : {});
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(12000, () => req.destroy(new Error('Tracker request timed out')));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

export async function verifyAniListToken(
  token: string
): Promise<{ id: number; name: string }> {
  const clean = token.trim().replace(/^Bearer\s+/i, '');
  if (!clean) throw new Error('Empty AniList token');
  const res = await httpsRequestJson('https://graphql.anilist.co', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clean}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: 'query { Viewer { id name } }' }),
  });
  const viewer = res?.data?.Viewer;
  if (!viewer?.id || !viewer?.name) {
    throw new Error('Invalid or expired AniList access token');
  }
  return { id: Number(viewer.id), name: String(viewer.name) };
}

export async function verifyMalToken(token: string): Promise<{ name: string }> {
  const clean = token.trim().replace(/^Bearer\s+/i, '');
  if (!clean) throw new Error('Empty MyAnimeList token');
  const res = await httpsRequestJson('https://api.myanimelist.net/v2/users/@me', {
    method: 'GET',
    headers: { Authorization: `Bearer ${clean}` },
  });
  if (!res?.name) {
    throw new Error('Invalid or expired MyAnimeList access token');
  }
  return { name: String(res.name) };
}

export async function resolveAnimeIds(
  title: string
): Promise<{ anilistId?: number; malId?: number; totalEpisodes?: number }> {
  const clean = title.replace(/\bS\d{1,2}\b|\bSeason\s*\d+\b/gi, '').trim() || title.trim();
  if (!clean) return {};
  try {
    const gql = `
      query ($search: String) {
        Media(search: $search, type: ANIME) {
          id
          idMal
          episodes
        }
      }
    `;
    const res = await httpsRequestJson('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: gql, variables: { search: clean } }),
    });
    const m = res?.data?.Media;
    if (!m) return {};
    return {
      anilistId: typeof m.id === 'number' ? m.id : undefined,
      malId: typeof m.idMal === 'number' ? m.idMal : undefined,
      totalEpisodes: typeof m.episodes === 'number' ? m.episodes : undefined,
    };
  } catch {
    return {};
  }
}

export async function scrobbleToTrackers(params: {
  tracker: TrackerConfig;
  seriesTitle: string;
  anilistId?: number;
  malId?: number;
  episodeNumber: number;
  totalEpisodes?: number;
  ratingFiveStar?: number;
}): Promise<{
  syncedAnilist: boolean;
  syncedMal: boolean;
  resolvedAnilistId?: number;
  resolvedMalId?: number;
  previousAnilistProgress?: number;
  message: string;
}> {
  const { tracker, seriesTitle, episodeNumber, totalEpisodes, ratingFiveStar } = params;
  let anilistId = params.anilistId;
  let malId = params.malId;

  if ((!anilistId && tracker.anilistToken) || (!malId && tracker.malAccessToken)) {
    const resolved = await resolveAnimeIds(seriesTitle);
    if (!anilistId) anilistId = resolved.anilistId;
    if (!malId) malId = resolved.malId;
  }

  let syncedAnilist = false;
  let syncedMal = false;
  let previousAnilistProgress: number | undefined;
  const parts: string[] = [];

  // 1) AniList GraphQL SaveMediaListEntry
  if (tracker.anilistToken && anilistId) {
    const cleanToken = tracker.anilistToken.trim().replace(/^Bearer\s+/i, '');
    try {
      // Read previous progress so Undo works accurately
      if (tracker.anilistUserId) {
        const prevRes = await httpsRequestJson('https://graphql.anilist.co', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: `query ($u: Int, $m: Int) { MediaList(userId: $u, mediaId: $m) { progress } }`,
            variables: { u: tracker.anilistUserId, m: anilistId },
          }),
        }).catch(() => null);
        if (typeof prevRes?.data?.MediaList?.progress === 'number') {
          previousAnilistProgress = prevRes.data.MediaList.progress;
        }
      }

      const status =
        totalEpisodes && totalEpisodes > 0 && episodeNumber >= totalEpisodes
          ? 'COMPLETED'
          : 'CURRENT';
      const mutation = `
        mutation ($mediaId: Int, $progress: Int, $status: MediaListStatus, $scoreRaw: Int) {
          SaveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status, scoreRaw: $scoreRaw) {
            id
            progress
            status
          }
        }
      `;
      const variables: Record<string, unknown> = {
        mediaId: anilistId,
        progress: Math.max(0, Math.round(episodeNumber)),
        status,
      };
      if (typeof ratingFiveStar === 'number' && ratingFiveStar > 0) {
        variables.scoreRaw = Math.round(ratingFiveStar * 20);
      }

      await httpsRequestJson('https://graphql.anilist.co', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: mutation, variables }),
      });
      syncedAnilist = true;
      parts.push('AniList');
    } catch (err) {
      console.warn('[TrackerSync] AniList scrobble failed:', err);
    }
  }

  // 2) MyAnimeList API v2 PUT my_list_status
  if (tracker.malAccessToken && malId) {
    const cleanToken = tracker.malAccessToken.trim().replace(/^Bearer\s+/i, '');
    try {
      const form = new URLSearchParams();
      form.set(
        'status',
        totalEpisodes && totalEpisodes > 0 && episodeNumber >= totalEpisodes
          ? 'completed'
          : 'watching'
      );
      form.set('num_watched_episodes', String(Math.max(0, Math.round(episodeNumber))));
      if (typeof ratingFiveStar === 'number' && ratingFiveStar > 0) {
        form.set('score', String(Math.min(10, Math.round(ratingFiveStar * 2))));
      }
      await httpsRequestJson(`https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      syncedMal = true;
      parts.push('MAL');
    } catch (err) {
      console.warn('[TrackerSync] MAL scrobble failed:', err);
    }
  }

  return {
    syncedAnilist,
    syncedMal,
    resolvedAnilistId: anilistId,
    resolvedMalId: malId,
    previousAnilistProgress,
    message:
      parts.length > 0
        ? `Synced Ep ${episodeNumber} to ${parts.join(' & ')}`
        : 'No tracker synced (check token or anime match)',
  };
}
