// Turns the backend's per-season stat lines into a prospect's production
// profile: which lines are his, when he broke out, and his peak seasons.
// Pure functions only, so the logic is unit-testable.

export const normName = (n) =>
  (n || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

export const normNameFuzzy = (n) =>
  normName(n).replace(/\b(jr|sr|ii|iii|iv|v)\s*$/g, '').trim();

// School names differ between the prospect list and the stats source.
const TEAM_ALIASES = {
  'miami fl': 'miami',
  mississippi: 'ole miss',
  pitt: 'pittsburgh',
  'southern california': 'usc',
  'north carolina state': 'nc state',
  'central florida': 'ucf',
  'texas christian': 'tcu',
  'brigham young': 'byu',
  'louisiana state': 'lsu',
  'southern methodist': 'smu',
  connecticut: 'uconn',
  'louisiana monroe': 'ul monroe',
  'florida international': 'fiu',
  'texas san antonio': 'utsa',
  'nevada las vegas': 'unlv',
  'alabama birmingham': 'uab',
  cal: 'california',
};

export const normTeam = (t) => {
  const base = (t || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return TEAM_ALIASES[base] || base;
};

// Dominator thresholds commonly used to mark a breakout season.
export const BREAKOUT_THRESHOLDS = { WR: 0.2, TE: 0.15, RB: 0.15 };

const MIN_QB_ATTEMPTS = 50;
// Below this many team plays the season is only partly covered by the stats
// source (lower-division schools), which inflates every share.
export const MIN_TEAM_PLAYS = 400;

// Does this line contain the kind of production the position produces?
// Filters out a same-named player at another position.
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
 * Choose the season lines that belong to this prospect.
 *
 * A name can return lines from several teams: another player with the same
 * name, or this player before a transfer. For each season:
 *   1. a line at the prospect's listed school wins;
 *   2. otherwise a single candidate is accepted and flagged as another team
 *      (most often a pre-transfer season);
 *   3. otherwise the season is skipped as ambiguous.
 *
 * Returns { lines, confidence, ambiguousSeasons }. Confidence is 'low' when
 * nothing matched the listed school, since the lines may be someone else's.
 */
export const selectProspectLines = (allLines, { college, position }) => {
  const wantTeam = normTeam(college);
  const bySeason = new Map();
  for (const line of allLines || []) {
    if (!isRelevantLine(line, position)) continue;
    if (!bySeason.has(line.season)) bySeason.set(line.season, []);
    bySeason.get(line.season).push(line);
  }

  const lines = [];
  const ambiguousSeasons = [];
  let schoolMatches = 0;

  for (const season of [...bySeason.keys()].sort((a, b) => a - b)) {
    const candidates = bySeason.get(season);
    const atSchool = candidates.find((c) => normTeam(c.team) === wantTeam);
    // A line found under an earlier name is only trusted at the listed
    // school; elsewhere it is far more likely to be a different person.
    const elsewhere = candidates.filter((c) => !c.viaAlias);
    if (atSchool) {
      lines.push({ ...atSchool, otherTeam: false });
      schoolMatches += 1;
    } else if (elsewhere.length === 1 && candidates.length === 1) {
      lines.push({ ...candidates[0], otherTeam: true });
    } else {
      ambiguousSeasons.push(season);
    }
  }

  const confidence = lines.length === 0 ? 'none' : schoolMatches > 0 ? 'ok' : 'low';
  return { lines, confidence, ambiguousSeasons };
};

// The single number that best summarizes a season for each position.
export const headlineMetric = (position) => {
  switch (position) {
    case 'QB':
      return { key: 'ypa', label: 'Yards / Attempt', format: 'decimal1' };
    case 'RB':
      return { key: 'scrimYdsPerTeamPlay', label: 'Scrimmage Yds / Team Play', format: 'decimal2' };
    default:
      return { key: 'yptpa', label: 'Yds / Team Pass Att', format: 'decimal2' };
  }
};

export const dominatorKey = (position) =>
  position === 'RB' ? 'totalDominator' : position === 'QB' ? null : 'recDominator';

// Seasons the server could not load in full have no derived metrics and
// must not count toward breakout or peak values.
const partialCoverage = (line) => (line.derived?.teamPlays ?? 0) < MIN_TEAM_PLAYS;

const qualifies = (line, position) =>
  !line.incomplete &&
  !partialCoverage(line) &&
  (position !== 'QB' || (line.passing?.att || 0) >= MIN_QB_ATTEMPTS);

/**
 * Summarize a prospect's selected lines.
 *
 * Age per season is estimated from the listed age: the stats source has no
 * birthdates, so breakout age is approximate (within about a year).
 */
export const summarizeProduction = (lines, { position, age, draftYear }) => {
  const head = headlineMetric(position);
  const domKey = dominatorKey(position);
  const threshold = BREAKOUT_THRESHOLDS[position] ?? null;

  const seasonAge = (season) =>
    age != null && Number.isFinite(age) && Number.isFinite(draftYear) ? age - (draftYear - season) : null;

  let breakout = null;
  let peakHeadline = null;
  let peakDominator = null;

  for (const line of lines) {
    const d = line.derived || {};
    if (!qualifies(line, position)) continue;

    const dom = domKey ? d[domKey] : null;
    if (threshold != null && dom != null && dom >= threshold && !breakout) {
      breakout = { season: line.season, team: line.team, dominator: dom, age: seasonAge(line.season) };
    }
    if (dom != null && (!peakDominator || dom > peakDominator.value)) {
      peakDominator = { value: dom, season: line.season };
    }
    const hv = d[head.key];
    if (hv != null && (!peakHeadline || hv > peakHeadline.value)) {
      peakHeadline = { value: hv, season: line.season };
    }
  }

  return {
    position,
    headline: head,
    threshold,
    breakout,
    peakHeadline,
    peakDominator,
    seasons: lines.map((l) => ({ ...l, derived: l.derived || {}, age: seasonAge(l.season) })),
    hasIncompleteSeason: lines.some((l) => l.incomplete),
    hasPartialCoverage: lines.some((l) => !l.incomplete && partialCoverage(l)),
  };
};

/**
 * Build a production profile for every prospect from the backend response.
 * Returns a Map keyed by player id.
 */
export const buildClassProfiles = (players, profilesByName, draftYear) => {
  const out = new Map();
  for (const player of players || []) {
    const own =
      profilesByName[normName(player.name)] || profilesByName[normNameFuzzy(player.name)] || [];
    const viaAlias = (player.aliases || []).flatMap((alias) =>
      (profilesByName[normName(alias)] || []).map((line) => ({ ...line, viaAlias: true }))
    );
    const all = [...own, ...viaAlias];
    const selection = selectProspectLines(all, player);
    const summary = summarizeProduction(selection.lines, {
      position: player.position,
      age: player.age == null || player.age === '' ? null : Number(player.age),
      draftYear,
    });
    out.set(player.id, { ...summary, confidence: selection.confidence, ambiguousSeasons: selection.ambiguousSeasons });
  }
  return out;
};

/**
 * Search links for film and outside stat pages. These are searches, not
 * curated picks, so they work for every prospect without upkeep.
 */
export const buildProspectLinks = (player) => {
  const q = (s) => encodeURIComponent(s);
  const who = [player.name, player.college].filter(Boolean).join(' ');
  return [
    {
      label: 'Highlights',
      kind: 'film',
      url: `https://www.youtube.com/results?search_query=${q(`${who} highlights`)}`,
    },
    {
      label: 'Full-game cut-ups',
      kind: 'film',
      url: `https://www.youtube.com/results?search_query=${q(`${who} full game cut up`)}`,
    },
    {
      label: 'Sports Reference',
      kind: 'stats',
      url: `https://www.sports-reference.com/cfb/search/search.fcgi?search=${q(player.name)}`,
    },
  ];
};

export const formatShare = (v) => (v == null ? '–' : `${(v * 100).toFixed(1)}%`);

export const formatMetric = (v, format) => {
  if (v == null) return '–';
  if (format === 'decimal1') return v.toFixed(1);
  if (format === 'decimal2') return v.toFixed(2);
  return String(v);
};
