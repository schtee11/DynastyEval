// Pure functions that turn raw CollegeFootballData season stat rows into
// per-season player lines with market-share metrics. No network or database
// access here, so everything in this file is unit-testable.

const norm = (n) =>
  (n || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

const normFuzzy = (n) => norm(n).replace(/\b(jr|sr|ii|iii|iv|v)\s*$/g, '').trim();

const num = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

// Share-style ratio. Returns null when the denominator is missing, and also
// when the result is impossible (>1), which signals mismatched source data.
const share = (a, b, digits = 3) => {
  if (!(b > 0)) return null;
  const r = a / b;
  if (r < 0 || r > 1) return null;
  return +r.toFixed(digits);
};

const rate = (a, b, digits = 2) => (b > 0 ? +(a / b).toFixed(digits) : null);

const avg = (...vals) => {
  const present = vals.filter((v) => v != null);
  if (present.length !== vals.length || present.length === 0) return null;
  return +(present.reduce((s, v) => s + v, 0) / present.length).toFixed(3);
};

/**
 * Index one category's raw rows ("long" format: one row per player per
 * statType) by player + team, so two players who share a name stay separate.
 */
const indexCategory = (rows) => {
  const out = new Map();
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    const name = norm(row.player);
    const team = row.team || '';
    if (!name || !team) continue;
    const key = `${name}|${team}`;
    if (!out.has(key)) {
      out.set(key, { name, displayName: row.player, team, position: row.position || null, stats: {} });
    }
    const statType = (row.statType || '').toUpperCase();
    const val = parseFloat(row.stat);
    if (statType && Number.isFinite(val)) out.get(key).stats[statType] = val;
  }
  return out;
};

/**
 * Merge the passing, rushing and receiving categories for one season into
 * one line per player + team.
 */
const buildPlayerSeasonRows = (season, { passing, rushing, receiving }) => {
  const pass = indexCategory(passing);
  const rush = indexCategory(rushing);
  const recv = indexCategory(receiving);
  const keys = new Set([...pass.keys(), ...rush.keys(), ...recv.keys()]);

  const rows = [];
  for (const key of keys) {
    const p = pass.get(key);
    const r = rush.get(key);
    const c = recv.get(key);
    const base = p || r || c;
    rows.push({
      season,
      name: base.name,
      displayName: base.displayName,
      team: base.team,
      cfbdPosition: (p || r || c).position,
      passing: p
        ? {
            att: num(p.stats.ATT),
            comp: num(p.stats.COMPLETIONS),
            yds: num(p.stats.YDS),
            td: num(p.stats.TD),
            int: num(p.stats.INT),
          }
        : null,
      rushing: r
        ? { car: num(r.stats.CAR), yds: num(r.stats.YDS), td: num(r.stats.TD) }
        : null,
      receiving: c
        ? { rec: num(c.stats.REC), yds: num(c.stats.YDS), td: num(c.stats.TD) }
        : null,
    });
  }
  return rows;
};

const emptyTotals = () => ({
  passAtt: 0, passComp: 0, passYds: 0, passTD: 0, rushAtt: 0, rushYds: 0, rushTD: 0,
});

/**
 * Team totals built by summing every player line for the team. Used as the
 * fallback when the team-stats endpoint is missing a team or a field.
 */
const teamTotalsFromPlayers = (rows) => {
  const out = {};
  for (const row of rows) {
    if (!out[row.team]) out[row.team] = emptyTotals();
    const t = out[row.team];
    if (row.passing) {
      t.passAtt += row.passing.att;
      t.passComp += row.passing.comp;
      t.passYds += row.passing.yds;
      t.passTD += row.passing.td;
    }
    if (row.rushing) {
      t.rushAtt += row.rushing.car;
      t.rushYds += row.rushing.yds;
      t.rushTD += row.rushing.td;
    }
  }
  return out;
};

// Team-stats endpoint stat names mapped onto our totals. Several aliases are
// accepted per field because the endpoint's names have changed across API
// versions.
const TEAM_STAT_ALIASES = {
  passAtt: ['passAttempts'],
  passComp: ['passCompletions'],
  passYds: ['netPassingYards', 'passingYards'],
  passTD: ['passingTDs'],
  rushAtt: ['rushingAttempts'],
  rushYds: ['rushingYards'],
  rushTD: ['rushingTDs'],
};

/**
 * Team totals from the team season stats endpoint ("long" format: one row
 * per team per statName).
 */
const teamTotalsFromTeamStats = (rows) => {
  const out = {};
  if (!Array.isArray(rows)) return out;
  const lookup = {};
  for (const [field, names] of Object.entries(TEAM_STAT_ALIASES)) {
    for (const n of names) lookup[n.toLowerCase()] = field;
  }
  for (const row of rows) {
    const team = row.team;
    const field = lookup[String(row.statName || '').toLowerCase()];
    if (!team || !field) continue;
    const val = num(row.statValue ?? row.stat);
    if (!out[team]) out[team] = emptyTotals();
    // First alias to supply a value wins.
    if (!out[team][field]) out[team][field] = val;
  }
  return out;
};

/**
 * Prefer official team totals; fill any missing team or field from the
 * player-summed totals.
 */
const mergeTeamTotals = (official, summed) => {
  const out = {};
  const teams = new Set([...Object.keys(official || {}), ...Object.keys(summed || {})]);
  for (const team of teams) {
    const o = (official || {})[team] || {};
    const s = (summed || {})[team] || {};
    const merged = emptyTotals();
    let usedFallback = false;
    for (const field of Object.keys(merged)) {
      if (o[field] > 0) merged[field] = o[field];
      else {
        merged[field] = s[field] || 0;
        if (s[field] > 0) usedFallback = true;
      }
    }
    merged.source = (official || {})[team] ? (usedFallback ? 'mixed' : 'team') : 'players';
    out[team] = merged;
  }
  return out;
};

/**
 * Attach market-share and efficiency metrics to one player season line.
 *
 * Definitions:
 *  - recYdsShare / recTdShare: share of the team's passing yards / passing TDs
 *  - recDominator: average of those two (the usual WR/TE dominator rating)
 *  - yptpa: receiving yards per team pass attempt
 *  - recShare: share of the team's completions
 *  - rushYdsShare / rushTdShare / carryShare: share of the team's rushing
 *  - scrimYdsPerTeamPlay: rushing + receiving yards per team offensive play
 *  - totalDominator: average of the share of team total yards and total TDs
 *    (the usual RB dominator rating)
 *  - QB lines: completion %, yards per attempt, TD and INT rate, and the
 *    share of team rushing yards
 */
const deriveSeason = (row, team) => {
  const t = team || emptyTotals();
  const rec = row.receiving || { rec: 0, yds: 0, td: 0 };
  const rush = row.rushing || { car: 0, yds: 0, td: 0 };
  const pass = row.passing;

  const teamPlays = t.passAtt + t.rushAtt;
  const teamYds = t.passYds + t.rushYds;
  const teamTD = t.passTD + t.rushTD;
  const scrimYds = rec.yds + rush.yds;
  const scrimTD = rec.td + rush.td;

  const recYdsShare = share(rec.yds, t.passYds);
  const recTdShare = share(rec.td, t.passTD);
  const totalYdsShare = share(Math.max(scrimYds, 0), teamYds);
  const totalTdShare = share(scrimTD, teamTD);

  const derived = {
    recYdsShare,
    recTdShare,
    recDominator: avg(recYdsShare, recTdShare),
    recShare: share(rec.rec, t.passComp),
    yptpa: rate(rec.yds, t.passAtt),
    ypr: rate(rec.yds, rec.rec, 1),
    rushYdsShare: share(Math.max(rush.yds, 0), t.rushYds),
    rushTdShare: share(rush.td, t.rushTD),
    carryShare: share(rush.car, t.rushAtt),
    ypc: rate(rush.yds, rush.car, 1),
    scrimYds,
    scrimTD,
    scrimYdsPerTeamPlay: rate(scrimYds, teamPlays),
    // Team offensive plays behind these shares. A very low number means the
    // source only has a few of the team's games (typical for lower-division
    // schools), so the shares are not comparable.
    teamPlays,
    totalDominator: avg(totalYdsShare, totalTdShare),
  };

  if (pass && pass.att > 0) {
    derived.compPct = +((pass.comp / pass.att) * 100).toFixed(1);
    derived.ypa = rate(pass.yds, pass.att, 1);
    derived.tdRate = +((pass.td / pass.att) * 100).toFixed(1);
    derived.intRate = +((pass.int / pass.att) * 100).toFixed(1);
    derived.passAttShare = share(pass.att, t.passAtt);
  }

  return { ...row, derived, teamTotalsSource: team ? team.source || null : null };
};

/**
 * Build every derived player season line for one season.
 */
const buildSeason = (season, categories, teamStatRows) => {
  const rows = buildPlayerSeasonRows(season, categories);
  const totals = mergeTeamTotals(
    teamTotalsFromTeamStats(teamStatRows),
    teamTotalsFromPlayers(rows)
  );
  return rows.map((row) => deriveSeason(row, totals[row.team]));
};

/**
 * Group derived season lines by player name for the requested names only.
 * A name can map to lines from more than one team in a season (two players
 * sharing a name, or one player who transferred); the caller decides which
 * lines belong to its prospect using the team on each line.
 */
const selectByNames = (seasonLines, names) => {
  const wanted = new Map();
  for (const raw of names) {
    const exact = norm(raw);
    if (!exact) continue;
    wanted.set(exact, exact);
    const fuzzy = normFuzzy(raw);
    if (fuzzy && !wanted.has(fuzzy)) wanted.set(fuzzy, exact);
  }
  const out = {};
  for (const line of seasonLines) {
    const key = wanted.get(line.name) || wanted.get(normFuzzy(line.name));
    if (!key) continue;
    if (!out[key]) out[key] = [];
    out[key].push(line);
  }
  for (const lines of Object.values(out)) {
    lines.sort((a, b) => a.season - b.season || a.team.localeCompare(b.team));
  }
  return out;
};

module.exports = {
  norm,
  normFuzzy,
  buildPlayerSeasonRows,
  teamTotalsFromPlayers,
  teamTotalsFromTeamStats,
  mergeTeamTotals,
  deriveSeason,
  buildSeason,
  selectByNames,
};
