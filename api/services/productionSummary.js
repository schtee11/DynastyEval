// Chooses which season lines belong to a player and summarizes them:
// breakout season and peak values. Used to build the historical baseline.
//
// The same rules run in the browser for current prospects
// (dynasty-rookie-scout/src/utils/productionProfile.js). Keep the two in
// step, or a prospect and his historical comparison stop meaning the same
// thing.

const { teamKey } = require('./teamNames');

const BREAKOUT_THRESHOLDS = { WR: 0.2, TE: 0.15, RB: 0.15 };
const MIN_QB_ATTEMPTS = 50;
// Below this many team plays the season is only partly covered by the stats
// source (lower-division schools), which inflates every share.
const MIN_TEAM_PLAYS = 400;

const isRelevantLine = (line, position) => {
  switch (position) {
    case 'QB':
      return (line.passing?.att || 0) >= 10;
    case 'RB':
      return (line.rushing?.car || 0) >= 1 || (line.receiving?.rec || 0) >= 1;
    case 'WR':
    case 'TE':
      return (line.receiving?.rec || 0) >= 1;
    default:
      return true;
  }
};

/**
 * Per season: a line at the player's school wins; otherwise a lone candidate
 * is accepted as a likely pre-transfer season; otherwise the season is
 * skipped as ambiguous.
 */
const selectLines = (allLines, { college, position }) => {
  const want = teamKey(college);
  const bySeason = new Map();
  for (const line of allLines || []) {
    if (!isRelevantLine(line, position)) continue;
    if (!bySeason.has(line.season)) bySeason.set(line.season, []);
    bySeason.get(line.season).push(line);
  }

  const lines = [];
  let schoolMatches = 0;
  for (const season of [...bySeason.keys()].sort((a, b) => a - b)) {
    const candidates = bySeason.get(season);
    const atSchool = candidates.find((c) => teamKey(c.team) === want);
    if (atSchool) {
      lines.push(atSchool);
      schoolMatches += 1;
    } else if (candidates.length === 1) {
      lines.push(candidates[0]);
    }
  }
  return { lines, schoolMatches };
};

const headlineKey = (position) =>
  position === 'QB' ? 'ypa' : position === 'RB' ? 'scrimYdsPerTeamPlay' : 'yptpa';

const dominatorKey = (position) =>
  position === 'RB' ? 'totalDominator' : position === 'QB' ? null : 'recDominator';

const qualifies = (line, position) =>
  !line.incomplete &&
  (line.derived?.teamPlays ?? 0) >= MIN_TEAM_PLAYS &&
  (position !== 'QB' || (line.passing?.att || 0) >= MIN_QB_ATTEMPTS);

/**
 * Breakout (first season over the position's dominator threshold) and peak
 * values. `age` is the player's age at the draft; season ages count back
 * from it.
 */
const summarize = (lines, { position, age, draftYear }) => {
  const hKey = headlineKey(position);
  const dKey = dominatorKey(position);
  const threshold = BREAKOUT_THRESHOLDS[position] ?? null;
  const seasonAge = (season) =>
    age != null && Number.isFinite(age) ? age - (draftYear - season) : null;

  let breakoutSeason = null;
  let peakDominator = null;
  let peakHeadline = null;
  for (const line of lines) {
    if (!qualifies(line, position)) continue;
    const d = line.derived || {};
    const dom = dKey ? d[dKey] : null;
    if (threshold != null && dom != null && dom >= threshold && breakoutSeason == null) {
      breakoutSeason = line.season;
    }
    if (dom != null && (peakDominator == null || dom > peakDominator)) peakDominator = dom;
    const hv = d[hKey];
    if (hv != null && (peakHeadline == null || hv > peakHeadline)) peakHeadline = hv;
  }

  return {
    breakoutSeason,
    breakoutAge: breakoutSeason != null ? seasonAge(breakoutSeason) : null,
    peakDominator,
    peakHeadline,
  };
};

module.exports = { selectLines, summarize, BREAKOUT_THRESHOLDS, MIN_TEAM_PLAYS };
