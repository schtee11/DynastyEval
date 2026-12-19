const pool = require('../db/pool');
const { LAST_SEASON, CAREER_SEASONS } = require('../config/season');
const { buildSeason, selectByNames } = require('./derivedMetrics');

const CFBD_BASE = 'https://apinext.collegefootballdata.com';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const COMPLETED_SEASON_TTL_MS = 30 * CACHE_TTL_MS;

// A season is final once its bowls and playoff are over (by February of the
// next year). Final seasons are cached far longer, which keeps refreshes
// inside the API quota.
const ttlForSeason = (year) =>
  new Date() >= new Date(Number(year) + 1, 1, 1) ? COMPLETED_SEASON_TTL_MS : CACHE_TTL_MS;

const getApiKey = () => process.env.CFBD_API_KEY || '';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The stats provider rejects bursts with HTTP 429. All requests go through
// a small queue (two at a time, briefly spaced) and are retried with
// backoff, so one page load can no longer knock out whole stat categories.
const MAX_CONCURRENT = 2;
const GAP_MS = 150;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;

let active = 0;
const waiting = [];

const runQueued = (task) =>
  new Promise((resolve, reject) => {
    const start = async () => {
      active += 1;
      try {
        resolve(await task());
      } catch (err) {
        reject(err);
      } finally {
        await sleep(GAP_MS);
        active -= 1;
        const next = waiting.shift();
        if (next) next();
      }
    };
    if (active < MAX_CONCURRENT) start();
    else waiting.push(start);
  });

const retryDelayMs = (res, attempt) => {
  const header = res && Number(res.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, 10000);
  return Math.min(1000 * 2 ** (attempt - 1), 8000);
};

const cfbdFetchOnce = async (url, apiKey) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
};

/**
 * Fetch from the stats provider. Returns parsed JSON, or null when the
 * request could not be completed (no key, rejected, or still rate-limited
 * after retries). Callers must treat null as "missing", never as "empty".
 */
const cfbdFetch = async (endpoint, params = {}) => {
  const apiKey = getApiKey();
  if (!apiKey) {
    console.warn('[CFBD] No CFBD_API_KEY set — stats will be empty');
    return null;
  }

  const url = new URL(`${CFBD_BASE}${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) url.searchParams.set(k, String(v));
  }

  return runQueued(async () => {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      let res = null;
      try {
        res = await cfbdFetchOnce(url.toString(), apiKey);
      } catch (err) {
        console.warn(`[CFBD] ${endpoint} attempt ${attempt} failed: ${err.name || err.message}`);
      }

      if (res && res.ok) return res.json();

      const retryable = !res || res.status === 429 || res.status >= 500;
      if (res) console.warn(`[CFBD] ${endpoint} → ${res.status} (attempt ${attempt})`);
      if (!retryable || attempt === MAX_ATTEMPTS) return null;
      await sleep(retryDelayMs(res, attempt));
    }
    return null;
  });
};

const norm = (n) =>
  (n || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Fetch and cache all player stats for a season.
 */
const fetchSeasonStats = async (year, category) => {
  const cacheKey = `cfbd_stats_v3_${year}_${category}`;

  const cached = await pool.query(
    'SELECT data_json, fetched_at FROM player_cache WHERE cache_key = $1',
    [cacheKey]
  );

  if (cached.rows.length > 0) {
    const { data_json, fetched_at } = cached.rows[0];
    if (Date.now() - new Date(fetched_at).getTime() < ttlForSeason(year)) {
      return typeof data_json === 'string' ? JSON.parse(data_json) : data_json;
    }
  }

  // Fetch both regular season AND postseason (bowl games, CFP)
  const data = await cfbdFetch('/stats/player/season', {
    year,
    category,
    seasonType: 'both',
  });

  if (data) {
    await pool.query(
      `INSERT INTO player_cache (cache_key, data_json, source, fetched_at)
       VALUES ($1, $2, 'cfbd', NOW())
       ON CONFLICT (cache_key) DO UPDATE SET data_json = $2, fetched_at = NOW()`,
      [cacheKey, JSON.stringify(data)]
    );
  }

  return data;
};

const fetchSeasonPPA = async (year) => {
  const cacheKey = `cfbd_ppa_v3_${year}`;

  const cached = await pool.query(
    'SELECT data_json, fetched_at FROM player_cache WHERE cache_key = $1',
    [cacheKey]
  );

  if (cached.rows.length > 0) {
    const { data_json, fetched_at } = cached.rows[0];
    if (Date.now() - new Date(fetched_at).getTime() < ttlForSeason(year)) {
      return typeof data_json === 'string' ? JSON.parse(data_json) : data_json;
    }
  }

  const data = await cfbdFetch('/ppa/players/season', { year });

  if (data) {
    await pool.query(
      `INSERT INTO player_cache (cache_key, data_json, source, fetched_at)
       VALUES ($1, $2, 'cfbd', NOW())
       ON CONFLICT (cache_key) DO UPDATE SET data_json = $2, fetched_at = NOW()`,
      [cacheKey, JSON.stringify(data)]
    );
  }

  return data;
};

/**
 * Index stat rows by normalized player name.
 */
const indexStatRows = (rows) => {
  if (!rows || !Array.isArray(rows)) return new Map();
  const byPlayer = new Map();
  for (const row of rows) {
    const key = norm(row.player);
    if (!key) continue;
    if (!byPlayer.has(key)) byPlayer.set(key, { team: row.team });
    const entry = byPlayer.get(key);
    const statType = (row.statType || '').toUpperCase();
    const val = parseFloat(row.stat);
    if (!isNaN(val)) entry[statType] = val;
  }
  return byPlayer;
};

const indexPPARows = (rows) => {
  if (!rows || !Array.isArray(rows)) return new Map();
  const byPlayer = new Map();
  for (const row of rows) {
    const key = norm(row.name);
    if (!key) continue;
    byPlayer.set(key, {
      totalPPA: row.totalPPA?.all ?? null,
      avgPPA: row.averagePPA?.all ?? null,
      plays: row.countablePlays ?? null,
    });
  }
  return byPlayer;
};

/**
 * Fetch all stats for a given year, merge into unified lookup.
 */
const fetchAllPlayerStats = async (year = LAST_SEASON) => {
  const [passingRaw, rushingRaw, receivingRaw, ppaRaw] = await Promise.all([
    fetchSeasonStats(year, 'passing'),
    fetchSeasonStats(year, 'rushing'),
    fetchSeasonStats(year, 'receiving'),
    fetchSeasonPPA(year),
  ]);

  const passingIndex = indexStatRows(passingRaw);
  const rushingIndex = indexStatRows(rushingRaw);
  const receivingIndex = indexStatRows(receivingRaw);
  const ppaIndex = indexPPARows(ppaRaw);

  const allNames = new Set([
    ...passingIndex.keys(),
    ...rushingIndex.keys(),
    ...receivingIndex.keys(),
    ...ppaIndex.keys(),
  ]);

  const unified = {};
  for (const name of allNames) {
    const pass = passingIndex.get(name);
    const rush = rushingIndex.get(name);
    const recv = receivingIndex.get(name);
    const ppa = ppaIndex.get(name);

    unified[name] = {
      team: pass?.team || rush?.team || recv?.team || null,
      passing: pass ? {
        YDS: pass.YDS ?? 0, TD: pass.TD ?? 0, INT: pass.INT ?? 0,
        ATT: pass.ATT ?? (pass.COMPLETIONS || 0) + (pass.INCOMPLETIONS || 0),
        COMP: pass.COMPLETIONS ?? 0,
      } : null,
      rushing: rush ? {
        YDS: rush.YDS ?? 0, TD: rush.TD ?? 0, CAR: rush.CAR ?? rush.ATT ?? 0,
      } : null,
      receiving: recv ? {
        REC: recv.REC ?? recv.RECEPTIONS ?? 0, YDS: recv.YDS ?? 0,
        TD: recv.TD ?? 0, TARGETS: recv.TARGETS ?? 0,
      } : null,
      ppa: ppa || null,
    };
  }

  // Not enumerable, so it never leaks into cached or returned JSON.
  Object.defineProperty(unified, 'complete', {
    value: Boolean(passingRaw && rushingRaw && receivingRaw && ppaRaw),
    enumerable: false,
  });

  return unified;
};

/**
 * Fetch career stats across multiple seasons.
 */
const fetchCareerStats = async (years = CAREER_SEASONS) => {
  const cacheKey = `cfbd_career_v4_${years.join('-')}`;

  const cached = await pool.query(
    'SELECT data_json, fetched_at FROM player_cache WHERE cache_key = $1',
    [cacheKey]
  );

  if (cached.rows.length > 0) {
    const { data_json, fetched_at } = cached.rows[0];
    if (Date.now() - new Date(fetched_at).getTime() < CACHE_TTL_MS) {
      return typeof data_json === 'string' ? JSON.parse(data_json) : data_json;
    }
  }

  const yearResults = await Promise.all(years.map(y => fetchAllPlayerStats(y)));
  const validResults = yearResults.filter(r => r != null);
  if (validResults.length === 0) return null;

  const career = {};
  for (const yearData of validResults) {
    for (const [name, stats] of Object.entries(yearData)) {
      if (!career[name]) {
        career[name] = { team: stats.team, passing: null, rushing: null, receiving: null, ppa: null };
      }
      const c = career[name];
      if (stats.team) c.team = stats.team;

      if (stats.passing) {
        if (!c.passing) c.passing = { YDS: 0, TD: 0, INT: 0, ATT: 0, COMP: 0 };
        c.passing.YDS += stats.passing.YDS || 0;
        c.passing.TD += stats.passing.TD || 0;
        c.passing.INT += stats.passing.INT || 0;
        c.passing.ATT += stats.passing.ATT || 0;
        c.passing.COMP += stats.passing.COMP || 0;
      }
      if (stats.rushing) {
        if (!c.rushing) c.rushing = { YDS: 0, TD: 0, CAR: 0 };
        c.rushing.YDS += stats.rushing.YDS || 0;
        c.rushing.TD += stats.rushing.TD || 0;
        c.rushing.CAR += stats.rushing.CAR || 0;
      }
      if (stats.receiving) {
        if (!c.receiving) c.receiving = { REC: 0, YDS: 0, TD: 0, TARGETS: 0 };
        c.receiving.REC += stats.receiving.REC || 0;
        c.receiving.YDS += stats.receiving.YDS || 0;
        c.receiving.TD += stats.receiving.TD || 0;
        c.receiving.TARGETS += stats.receiving.TARGETS || 0;
      }
      if (stats.ppa) c.ppa = stats.ppa;
    }
  }

  // Recalculate rate stats
  for (const c of Object.values(career)) {
    if (c.passing && c.passing.ATT > 0) {
      c.passing.PCT = +((c.passing.COMP / c.passing.ATT) * 100).toFixed(1);
    }
  }

  // A career built while some requests were rejected is missing whole
  // categories for some seasons. Return it, but don't cache it, so the next
  // request fills the gaps instead of serving partial totals for a day.
  const complete =
    validResults.length === years.length && validResults.every((r) => r.complete);
  if (!complete) {
    console.warn('[CFBDProxy] Career stats incomplete — not cached');
    return career;
  }

  // Cache the career result
  await pool.query(
    `INSERT INTO player_cache (cache_key, data_json, source, fetched_at)
     VALUES ($1, $2, 'cfbd', NOW())
     ON CONFLICT (cache_key) DO UPDATE SET data_json = $2, fetched_at = NOW()`,
    [cacheKey, JSON.stringify(career)]
  );

  console.info(`[CFBDProxy] Career stats cached for ${Object.keys(career).length} players`);
  return career;
};

/**
 * Per-season lines with market-share metrics for the named players only.
 * Returns { profiles: { [normalizedName]: [seasonLine, ...] }, missing },
 * or null when the stats source is unavailable.
 *
 * Team totals are summed from the same player rows, so shares stay
 * consistent with the player stats (which include postseason games) and no
 * extra API calls are needed beyond the cached season stats.
 *
 * `missing` maps a season to the stat categories that could not be loaded.
 * Shares need every category, so lines from those seasons carry
 * `incomplete: true` and no derived metrics.
 */
const fetchSeasonProfiles = async (names, years = CAREER_SEASONS) => {
  const missing = {};
  const profiles = {};
  let anyLines = false;

  const perSeason = await Promise.all(years.map((year) => fetchSeasonLines(year, names)));
  perSeason.forEach((result, i) => {
    if (result.missing.length > 0) missing[years[i]] = result.missing;
    for (const [name, lines] of Object.entries(result.byName)) {
      anyLines = true;
      (profiles[name] = profiles[name] || []).push(...lines);
    }
    if (result.loaded) anyLines = true;
  });

  if (!anyLines) return null;
  for (const lines of Object.values(profiles)) lines.sort((a, b) => a.season - b.season);
  return { profiles, missing };
};

/**
 * One season's derived lines for the named players.
 * Returns { byName, missing, loaded }: `missing` lists stat categories that
 * could not be loaded (their lines carry `incomplete: true` and no derived
 * metrics); `loaded` is false when nothing at all came back.
 */
const fetchSeasonLines = async (year, names) => {
  const [passing, rushing, receiving] = await Promise.all([
    fetchSeasonStats(year, 'passing'),
    fetchSeasonStats(year, 'rushing'),
    fetchSeasonStats(year, 'receiving'),
  ]);
  const missing = Object.entries({ passing, rushing, receiving })
    .filter(([, rows]) => !rows)
    .map(([category]) => category);
  if (missing.length === 3) return { byName: {}, missing, loaded: false };

  let lines = buildSeason(year, { passing, rushing, receiving }, null);
  if (missing.length > 0) {
    lines = lines.map((line) => ({ ...line, derived: {}, incomplete: true }));
  }
  return { byName: selectByNames(lines, names), missing, loaded: true };
};

module.exports = {
  fetchCareerStats,
  fetchAllPlayerStats,
  fetchSeasonProfiles,
  fetchSeasonLines,
  // Exposed for tests only.
  _internal: { cfbdFetch, MAX_CONCURRENT },
};
