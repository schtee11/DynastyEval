const express = require('express');
const { fetchSleeperRookies } = require('../services/sleeperProxy');
const { fetchCareerStats, fetchSeasonProfiles } = require('../services/cfbdProxy');
const { DRAFT_YEAR, CAREER_SEASONS } = require('../config/season');

const router = express.Router();

// GET /api/players — all rookies with stats
router.get('/', async (req, res) => {
  try {
    const [rookies, careerStats] = await Promise.all([
      fetchSleeperRookies(),
      fetchCareerStats().catch(() => null),
    ]);

    res.json({
      players: rookies,
      careerStats: careerStats || {},
      source: 'sleeper+cfbd',
    });
  } catch (err) {
    console.error('[Players] Fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch player data' });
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

    const profiles = await fetchSeasonProfiles(names);
    res.json({
      draftYear: DRAFT_YEAR,
      seasons: CAREER_SEASONS,
      available: profiles != null,
      profiles: profiles || {},
    });
  } catch (err) {
    console.error('[Players] Profiles error:', err.message);
    res.status(500).json({ error: 'Failed to fetch season profiles' });
  }
});

// GET /api/players/:id/stats — individual player career stats
router.get('/:id/stats', async (req, res) => {
  try {
    const careerStats = await fetchCareerStats();
    if (!careerStats) {
      return res.json({ stats: null });
    }

    // Search by normalized name (id here is the player name, URL-encoded)
    const name = decodeURIComponent(req.params.id).toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
    const stats = careerStats[name] || null;

    res.json({ stats });
  } catch (err) {
    console.error('[Players] Stats error:', err.message);
    res.status(500).json({ error: 'Failed to fetch player stats' });
  }
});

module.exports = router;
