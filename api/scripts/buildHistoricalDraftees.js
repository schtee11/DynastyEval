#!/usr/bin/env node
// Builds api/data/historicalDraftees.json: every QB, RB, WR and TE drafted in
// the chosen classes, with what he did in fantasy over his first three NFL
// seasons. This is the yardstick current prospects are compared against.
//
// Input: a folder of public nflverse CSV files
//   draft_picks.csv                         (nflverse-data release "draft_picks")
//   stats_<YEAR>.csv for each NFL season    (release "stats_player", file
//                                            stats_player_reg_<YEAR>.csv)
//
//   node scripts/buildHistoricalDraftees.js <folder> [firstClass] [lastClass] [lastNflSeason]
//
// Outcome definitions (PPR scoring, regular season):
//   - A season's finish is the player's rank in total points at his position.
//   - bestFinish / bestPpg look at the first three seasons after the draft
//     (bestPpg needs at least 8 games in the season).
//   - hit: a top-24 finish for RB and WR, top-12 for QB and TE, in that window.

const fs = require('fs');
const path = require('path');

const POSITIONS = new Set(['QB', 'RB', 'WR', 'TE']);
const HIT_FINISH = { QB: 12, TE: 12, RB: 24, WR: 24 };
const OUTCOME_SEASONS = 3;
const MIN_GAMES_FOR_PPG = 8;

// Minimal CSV reader that understands quoted fields.
const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body
    .filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
};

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Season totals for every player in one NFL season, plus each position's
 * point totals for ranking.
 * Returns { totals: Map<playerId, { position, points, games }>, pointsByPosition }.
 */
const seasonOutcomes = (rows) => {
  const totals = new Map();
  for (const r of rows) {
    if (!POSITIONS.has(r.position) || !r.player_id) continue;
    if (r.season_type && r.season_type !== 'REG') continue;
    const cur = totals.get(r.player_id) || { position: r.position, points: 0, games: 0 };
    cur.points += num(r.fantasy_points_ppr);
    cur.games += num(r.games);
    totals.set(r.player_id, cur);
  }
  const pointsByPosition = {};
  for (const t of totals.values()) {
    (pointsByPosition[t.position] = pointsByPosition[t.position] || []).push(t.points);
  }
  return { totals, pointsByPosition };
};

/**
 * A player's finish at the position he was drafted at. The stats files label
 * players with their current position, so a receiver who later moved to
 * tight end is still ranked against receivers here.
 */
const finishAt = (season, playerTotals, position) => {
  const peers = season.pointsByPosition[position] || [];
  const better = peers.filter((pts) => pts > playerTotals.points).length;
  return better + 1;
};

const buildDraftees = ({ draftRows, outcomesBySeason, firstClass, lastClass, lastNflSeason }) => {
  const out = [];
  for (const r of draftRows) {
    const draftYear = Number(r.season);
    if (draftYear < firstClass || draftYear > lastClass) continue;
    if (!POSITIONS.has(r.position)) continue;

    const windowSeasons = [];
    for (let s = draftYear; s < draftYear + OUTCOME_SEASONS && s <= lastNflSeason; s += 1) {
      windowSeasons.push(s);
    }

    let bestFinish = null;
    let bestPpg = null;
    let seasonsPlayed = 0;
    const id = r.gsis_id && r.gsis_id !== 'NA' ? r.gsis_id : null;
    for (const s of windowSeasons) {
      const season = outcomesBySeason.get(s);
      const o = id && season ? season.totals.get(id) : null;
      if (!o || o.games === 0) continue;
      seasonsPlayed += 1;
      const finish = finishAt(season, o, r.position);
      if (bestFinish == null || finish < bestFinish) bestFinish = finish;
      if (o.games >= MIN_GAMES_FOR_PPG) {
        const ppg = +(o.points / o.games).toFixed(1);
        if (bestPpg == null || ppg > bestPpg) bestPpg = ppg;
      }
    }

    out.push({
      name: r.pfr_player_name,
      position: r.position,
      college: r.college,
      draftYear,
      round: Number(r.round),
      pick: Number(r.pick),
      age: r.age && r.age !== 'NA' ? Number(r.age) : null,
      outcomeSeasons: windowSeasons.length,
      seasonsPlayed,
      bestFinish,
      bestPpg,
      hit: bestFinish != null && bestFinish <= HIT_FINISH[r.position],
    });
  }
  return out;
};

const main = () => {
  const [dir, first = '2016', last = '2023', lastNfl = '2025'] = process.argv.slice(2);
  if (!dir) {
    console.error('Usage: node scripts/buildHistoricalDraftees.js <folder> [firstClass] [lastClass] [lastNflSeason]');
    process.exit(1);
  }
  const firstClass = Number(first);
  const lastClass = Number(last);
  const lastNflSeason = Number(lastNfl);

  const draftRows = parseCsv(fs.readFileSync(path.join(dir, 'draft_picks.csv'), 'utf8'));
  const outcomesBySeason = new Map();
  for (let s = firstClass; s <= lastNflSeason; s += 1) {
    const file = path.join(dir, `stats_${s}.csv`);
    outcomesBySeason.set(s, seasonOutcomes(parseCsv(fs.readFileSync(file, 'utf8'))));
  }

  const draftees = buildDraftees({ draftRows, outcomesBySeason, firstClass, lastClass, lastNflSeason });
  const payload = {
    generated: new Date().toISOString().slice(0, 10),
    source: 'nflverse-data (draft_picks, stats_player regular season)',
    classes: [firstClass, lastClass],
    lastNflSeason,
    scoring: 'PPR',
    hitDefinition: 'Top-24 positional finish (RB, WR) or top-12 (QB, TE) in any of the first three seasons',
    draftees,
  };
  const outPath = path.join(__dirname, '..', 'data', 'historicalDraftees.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload));

  const summary = {};
  for (const d of draftees) {
    const s = (summary[d.position] = summary[d.position] || { n: 0, hits: 0 });
    s.n += 1;
    if (d.hit) s.hits += 1;
  }
  console.log(`Wrote ${draftees.length} draftees to ${path.relative(process.cwd(), outPath)}`);
  for (const [pos, s] of Object.entries(summary)) {
    console.log(`  ${pos}: ${s.n} drafted, ${s.hits} hits (${((s.hits / s.n) * 100).toFixed(0)}%)`);
  }
};

if (require.main === module) main();

module.exports = { parseCsv, seasonOutcomes, finishAt, buildDraftees };
