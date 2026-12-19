// Loads the historical baseline (past drafted players' college production
// and NFL outcomes). The server builds it in the background the first time,
// so this polls briefly while that runs.

import apiFetch from './apiClient';

const POLL_MS = 8000;
const MAX_POLLS = 8;

let cache = null; // promise

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchOnce = async () => {
  const body = await apiFetch('/api/players/baseline');
  return body.status === 'ready' ? body.baseline : null;
};

/**
 * Resolves to the baseline object, or null if it is still being built after
 * about a minute (the next page view tries again).
 */
export const loadBaseline = () => {
  if (cache) return cache;
  cache = (async () => {
    for (let attempt = 0; attempt <= MAX_POLLS; attempt += 1) {
      const baseline = await fetchOnce();
      if (baseline) {
        // A partial baseline is usable now but should be refreshed later.
        if (baseline.partial) cache = null;
        return baseline;
      }
      if (attempt < MAX_POLLS) await wait(POLL_MS);
    }
    cache = null;
    return null;
  })().catch((err) => {
    cache = null;
    throw err;
  });
  return cache;
};
