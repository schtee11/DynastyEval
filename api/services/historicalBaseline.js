// The historical baseline: college production for past drafted players next
// to what they did in the NFL. Current prospects are compared against it.

const pool = require('../db/pool');
const history = require('../data/historicalDraftees.json');
const { norm, normFuzzy } = require('./derivedMetrics');
const { selectLines, summarize } = require('./productionSummary');
const { fetchSeasonLines } = require('./cfbdProxy');

const CACHE_KEY = `baseline_v2_${history.classes.join('_')}_${history.generated}`;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// College seasons that can belong to these draft classes.
const baselineSeasons = () => {
  const [first, last] = history.classes;
  const seasons = [];
  for (let s = first - 4; s <= last - 1; s += 1) seasons.push(s);
  return seasons;
};

/**
 * Pure: turn draftees plus their season lines into baseline rows. Players
 * with no season at their listed school are left out, since any lines found
 * for them may belong to someone else with the same name.
 */
const buildBaselineRows = (draftees, linesByName) => {
  const rows = [];
  for (const d of draftees) {
    const all = linesByName[norm(d.name)] || linesByName[normFuzzy(d.name)] || [];
    const inWindow = all.filter((l) => l.season >= d.draftYear - 4 && l.season <= d.draftYear - 1);
    const { lines, schoolMatches } = selectLines(inWindow, d);
    if (schoolMatches === 0) continue;

    const summary = summarize(lines, { position: d.position, age: d.age, draftYear: d.draftYear });
    if (summary.peakHeadline == null && summary.peakDominator == null) continue;

    rows.push({
      name: d.name,
      position: d.position,
      draftYear: d.draftYear,
      round: d.round,
      pick: d.pick,
      hit: d.hit,
      bestFinish: d.bestFinish,
      bestPpg: d.bestPpg,
      ...summary,
    });
  }
  return rows;
};

const readCache = async () => {
  const cached = await pool.query(
    'SELECT data_json, fetched_at FROM player_cache WHERE cache_key = $1',
    [CACHE_KEY]
  );
  if (cached.rows.length === 0) return null;
  const { data_json, fetched_at } = cached.rows[0];
  if (Date.now() - new Date(fetched_at).getTime() >= CACHE_TTL_MS) return null;
  return typeof data_json === 'string' ? JSON.parse(data_json) : data_json;
};

const writeCache = (payload) =>
  pool.query(
    `INSERT INTO player_cache (cache_key, data_json, source, fetched_at)
     VALUES ($1, $2, 'baseline', NOW())
     ON CONFLICT (cache_key) DO UPDATE SET data_json = $2, fetched_at = NOW()`,
    [CACHE_KEY, JSON.stringify(payload)]
  );

const compute = async () => {
  const names = history.draftees.map((d) => d.name);
  const linesByName = {};
  const missingSeasons = [];

  // One season at a time keeps memory flat: only draftees' lines are kept.
  for (const season of baselineSeasons()) {
    const { byName, missing } = await fetchSeasonLines(season, names);
    if (missing.length > 0) missingSeasons.push(season);
    for (const [name, lines] of Object.entries(byName)) {
      (linesByName[name] = linesByName[name] || []).push(...lines);
    }
  }

  const rows = buildBaselineRows(history.draftees, linesByName);
  const payload = {
    classes: history.classes,
    lastNflSeason: history.lastNflSeason,
    scoring: history.scoring,
    hitDefinition: history.hitDefinition,
    drafted: history.draftees.length,
    matched: rows.length,
    rows,
  };

  // Only a complete baseline is cached; a partial one is rebuilt next time.
  if (missingSeasons.length === 0) await writeCache(payload);
  else console.warn(`[Baseline] Incomplete (seasons ${missingSeasons.join(', ')}) — not cached`);
  return { payload, complete: missingSeasons.length === 0 };
};

let building = null;
// The most recent build, kept in memory so an incomplete baseline can still
// be served (marked partial) while missing seasons are retried.
let lastBuilt = null;

/**
 * Returns { status: 'ready', baseline } when the baseline is available, or
 * { status: 'building' } after starting the build in the background. The
 * first build pulls about a decade of season stats, so callers poll instead
 * of holding a request open.
 */
const getBaseline = async () => {
  const cached = await readCache();
  if (cached) return { status: 'ready', baseline: cached };

  if (!building) {
    building = compute()
      .then((result) => {
        lastBuilt = result;
        return result;
      })
      .catch((err) => {
        console.error('[Baseline] Build failed:', err.message);
        return null;
      })
      .finally(() => {
        building = null;
      });
  }
  if (lastBuilt) {
    return { status: 'ready', baseline: { ...lastBuilt.payload, partial: !lastBuilt.complete } };
  }
  return { status: 'building' };
};

module.exports = { getBaseline, buildBaselineRows, baselineSeasons };
