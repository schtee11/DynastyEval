const express = require('express');
const pool = require('../db/pool');
const { fetchSleeperRookies } = require('../services/sleeperProxy');
const { fetchCareerStats, fetchAllPlayerStats, fetchSeasonProfiles } = require('../services/cfbdProxy');
const { seasonsFor, parseDraftYear } = require('../config/season');
const { getBaseline } = require('../services/historicalBaseline');

const router = express.Router();

// GET /api/players — all rookies with stats
router.get('/', async (req, res) => {
  try {
    // ?draftYear picks the class; ?scope=last returns only that class's
    // final college season instead of four-season totals.
    const draftYear = parseDraftYear(req.query.draftYear);
    const seasons = seasonsFor(draftYear);
    const years = req.query.scope === 'last' ? seasons.slice(-1) : seasons;

    const [rookies, careerStats] = await Promise.all([
      fetchSleeperRookies(),
      fetchCareerStats(years).catch(() => null),
    ]);

    const stats = careerStats || {};

    // Fetch manual stat overrides from database
    let manualStats = {};
    try {
      const msResult = await pool.query('SELECT * FROM manual_stats');
      for (const row of msResult.rows) {
        const key = row.player_name.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
        manualStats[key] = {
          yprr: row.yprr ? parseFloat(row.yprr) : null,
          targetShare: row.target_share ? parseFloat(row.target_share) : null,
          adot: row.adot ? parseFloat(row.adot) : null,
        };
      }
    } catch {}

    res.json({
      players: rookies,
      careerStats: stats,
      manualStats,
      source: 'sleeper+cfbd',
    });
  } catch (err) {
    console.error('[Players] Fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch player data' });
  }
});

// GET /api/players/baseline — past drafted players' college production and
// NFL outcomes. Answers 202 with { status: 'building' } while the first
// build runs; clients should ask again shortly.
router.get('/baseline', async (req, res) => {
  try {
    const result = await getBaseline();
    res.status(result.status === 'ready' ? 200 : 202).json(result);
  } catch (err) {
    console.error('[Players] Baseline error:', err.message);
    res.status(500).json({ error: 'Failed to load historical baseline' });
  }
});

// POST /api/players/profiles — per-season lines with market-share metrics
// Body: { names: ["Player Name", ...] } (the prospect pool, up to 500 names)
router.post('/profiles', async (req, res) => {
  try {
    const names = Array.isArray(req.body?.names)
      ? req.body.names.filter((n) => typeof n === 'string' && n.trim()).slice(0, 500)
      : [];
    if (names.length === 0) {
      return res.status(400).json({ error: 'names must be a non-empty array of strings' });
    }

    const draftYear = parseDraftYear(req.body?.draftYear);
    const seasons = seasonsFor(draftYear);
    const result = await fetchSeasonProfiles(names, seasons);
    res.json({
      draftYear,
      seasons,
      available: result != null,
      profiles: result ? result.profiles : {},
      // { season: [categories that could not be loaded] }
      missing: result ? result.missing : {},
    });
  } catch (err) {
    console.error('[Players] Profiles error:', err.message);
    res.status(500).json({ error: 'Failed to fetch season profiles' });
  }
});

// GET /api/players/debug/lookup/:name — look up a specific player's raw career stats
router.get('/debug/lookup/:name', async (req, res) => {
  try {
    const careerStats = await fetchCareerStats();
    if (!careerStats) return res.json({ error: 'No career data' });

    const search = req.params.name.toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

    // Find exact or partial match
    const matches = {};
    for (const [name, stats] of Object.entries(careerStats)) {
      if (name.includes(search)) {
        matches[name] = stats;
      }
    }

    res.json({ search, matchCount: Object.keys(matches).length, matches });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/players/debug/stat-types — show what CFBD actually returns
router.get('/debug/stat-types', async (req, res) => {
  try {
    const data = await fetchAllPlayerStats();
    if (!data) return res.json({ error: 'No data', statTypes: {} });

    // Collect samples per category type
    const samples = { qb: null, receiver: null, rusher: null };
    for (const [name, stats] of Object.entries(data)) {
      if (!samples.qb && stats.passing) samples.qb = { name, keys: { passing: Object.keys(stats.passing), rushing: stats.rushing ? Object.keys(stats.rushing) : null } };
      if (!samples.receiver && stats.receiving) samples.receiver = { name, keys: { receiving: Object.keys(stats.receiving) }, raw: stats.receiving };
      if (!samples.rusher && stats.rushing && !stats.passing) samples.rusher = { name, keys: { rushing: Object.keys(stats.rushing), receiving: stats.receiving ? Object.keys(stats.receiving) : null }, raw: stats.rushing };
      if (samples.qb && samples.receiver && samples.rusher) break;
    }

    res.json({ totalPlayers: Object.keys(data).length, samples });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/players/debug/cfbd-status — probe CFBD with the server's configured
// key and report what comes back. Used to disambiguate "no key set" from
// "key invalid" from "rate-limited" when stats come back empty.
router.get('/debug/cfbd-status', async (req, res) => {
  const apiKey = process.env.CFBD_API_KEY || '';
  const probe = async (path, params = {}) => {
    const url = new URL(`https://apinext.collegefootballdata.com${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    try {
      const r = await fetch(url.toString(), {
        headers: apiKey
          ? { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
          : { Accept: 'application/json' },
      });
      const text = await r.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch {}
      return {
        url: url.toString(),
        status: r.status,
        sentAuth: !!apiKey,
        retryAfter: r.headers.get('retry-after') || null,
        rateLimitHeaders: {
          limit: r.headers.get('x-ratelimit-limit') || null,
          remaining: r.headers.get('x-ratelimit-remaining') || null,
          reset: r.headers.get('x-ratelimit-reset') || null,
        },
        bodyPreview: parsed
          ? (Array.isArray(parsed) ? `array len=${parsed.length}` : parsed)
          : text.slice(0, 500),
      };
    } catch (err) {
      return { url: url.toString(), error: err.message };
    }
  };

  // Also probe the legacy v1 host — apinext is the new paid-tier endpoint;
  // many keys still work against api.collegefootballdata.com without throttling.
  const probeLegacy = async (path, params = {}) => {
    const url = new URL(`https://api.collegefootballdata.com${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    try {
      const r = await fetch(url.toString(), {
        headers: apiKey
          ? { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
          : { Accept: 'application/json' },
      });
      const text = await r.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch {}
      return {
        url: url.toString(),
        status: r.status,
        bodyPreview: parsed
          ? (Array.isArray(parsed) ? `array len=${parsed.length}` : parsed)
          : text.slice(0, 500),
      };
    } catch (err) {
      return { url: url.toString(), error: err.message };
    }
  };

  const [passing2025, ppa2025, legacyPassing2024] = await Promise.all([
    probe('/stats/player/season', { year: 2025, category: 'passing', seasonType: 'regular' }),
    probe('/ppa/players/season', { year: 2025 }),
    probeLegacy('/stats/player/season', { year: 2024, category: 'passing', seasonType: 'regular' }),
  ]);

  res.json({
    keyConfigured: !!apiKey,
    keyLength: apiKey ? apiKey.length : 0,
    probes: { passing2025, ppa2025, legacyPassing2024 },
  });
});

// GET /api/players/debug/coverage — show Sleeper rookies vs CFBD matches.
// Reproduces the frontend match logic so we can see exactly which rookies
// don't have stats and why.
router.get('/debug/coverage', async (req, res) => {
  try {
    const [rookies, careerStats] = await Promise.all([
      fetchSleeperRookies(),
      fetchCareerStats().catch(() => null),
    ]);

    const stats = careerStats || {};
    const statKeys = Object.keys(stats);

    const norm = (n) => (n || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
    const stripSuffix = (n) => norm(n).replace(/\b(jr|sr|ii|iii|iv)\s*$/g, '').trim();

    const tryMatch = (name) => {
      const k1 = norm(name);
      if (stats[k1]) return { method: 'exact', key: k1 };
      const k2 = stripSuffix(name);
      if (k2 !== k1 && stats[k2]) return { method: 'suffix', key: k2 };
      const parts = k2.split(' ');
      if (parts.length >= 2) {
        const last = parts[parts.length - 1];
        const lastMatches = statKeys.filter((k) => k.endsWith(' ' + last));
        if (lastMatches.length === 1) return { method: 'lastname', key: lastMatches[0] };
        if (lastMatches.length > 1) return { method: 'ambiguous-lastname', candidates: lastMatches };
      }
      return null;
    };

    const matched = [];
    const unmatched = [];
    for (const r of rookies) {
      const m = tryMatch(r.name);
      const row = { name: r.name, position: r.position, team: r.team, college: r.college };
      if (m && m.key) matched.push({ ...row, ...m });
      else unmatched.push({ ...row, candidates: m?.candidates || null });
    }

    res.json({
      totalRookies: rookies.length,
      cfbdEntries: statKeys.length,
      matched: matched.length,
      unmatched: unmatched.length,
      byMethod: matched.reduce((acc, m) => { acc[m.method] = (acc[m.method] || 0) + 1; return acc; }, {}),
      sampleMatched: matched.slice(0, 10),
      unmatchedList: unmatched,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/players/:id/stats — individual player career stats
router.get('/:id/stats', async (req, res) => {
  try {
    const careerStats = await fetchCareerStats();
    if (!careerStats) {
      return res.json({ stats: null });
    }

    const name = decodeURIComponent(req.params.id).toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
    const stats = careerStats[name] || null;

    res.json({ stats });
  } catch (err) {
    console.error('[Players] Stats error:', err.message);
    res.status(500).json({ error: 'Failed to fetch player stats' });
  }
});

module.exports = router;
