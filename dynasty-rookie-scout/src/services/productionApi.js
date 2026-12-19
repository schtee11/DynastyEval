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
 * Returns { available, profiles: Map<playerId, profile> }.
 * `available` is false when the backend has no stats source configured.
 * Safe to call from many components: one request per class per session.
 */
export const loadProductionProfiles = (players) => {
  if (!players || players.length === 0) {
    return Promise.resolve({ available: false, profiles: new Map() });
  }
  const key = classKey(players);
  if (cache && cache.key === key) return cache.promise;

  const names = [...new Set(players.map((p) => p.name).filter(Boolean))];
  const promise = apiFetch('/api/players/profiles', {
    method: 'POST',
    body: JSON.stringify({ names }),
  })
    .then((body) => ({
      available: Boolean(body.available),
      profiles: buildClassProfiles(players, body.profiles || {}, body.draftYear || DRAFT_YEAR),
    }))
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
