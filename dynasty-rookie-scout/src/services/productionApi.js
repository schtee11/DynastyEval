// Loads per-season production lines for the whole prospect class in one
// request, then builds each player's production profile.

import apiFetch from './apiClient';
import { DRAFT_YEAR } from '../config/season';
import { buildClassProfiles } from '../utils/productionProfile';

let cache = null; // { key, promise }

const classKey = (players) =>
  players
    .map((p) => p.id)
    .sort()
    .join(',');

/**
 * Returns { available, missing, profiles: Map<playerId, profile> }.
 * `missing` maps a season to stat categories the server could not load.
 * `available` is false when the backend has no stats source configured.
 * Safe to call from many components: one request per class per session.
 */
export const loadProductionProfiles = (players) => {
  if (!players || players.length === 0) {
    return Promise.resolve({ available: false, profiles: new Map() });
  }
  const key = classKey(players);
  if (cache && cache.key === key) return cache.promise;

  // Earlier names a player's stats may be filed under are requested too.
  const names = [
    ...new Set(players.flatMap((p) => [p.name, ...(p.aliases || [])]).filter(Boolean)),
  ];
  const promise = apiFetch('/api/players/profiles', {
    method: 'POST',
    body: JSON.stringify({ names, draftYear: DRAFT_YEAR }),
  })
    .then((body) => {
      const missing = body.missing || {};
      // The server could not load every stat category (usually a temporary
      // rate limit). Don't keep this answer, so the next view retries.
      if (Object.keys(missing).length > 0) cache = null;
      return {
        available: Boolean(body.available),
        missing,
        profiles: buildClassProfiles(players, body.profiles || {}, body.draftYear || DRAFT_YEAR),
      };
    })
    .catch((err) => {
      // Let the next mount retry instead of caching a failure.
      cache = null;
      throw err;
    });

  cache = { key, promise };
  return promise;
};

export const clearProductionCache = () => {
  cache = null;
};
