const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/unused';

const { teamKey } = require('../services/teamNames');
const { selectLines, summarize } = require('../services/productionSummary');
const { buildBaselineRows, baselineSeasons } = require('../services/historicalBaseline');
const { seasonOutcomes, finishAt, buildDraftees } = require('../scripts/buildHistoricalDraftees');

const line = (season, team, name, rec, derived, extra = {}) => ({
  season, team, name,
  passing: null, rushing: null, receiving: { rec, yds: rec * 12, td: 3 },
  derived: { teamPlays: 900, ...derived }, ...extra,
});

test('school names from different sources reduce to the same key', () => {
  assert.equal(teamKey('Ohio St.'), teamKey('Ohio State'));
  assert.equal(teamKey('Miami (FL)'), teamKey('Miami'));
  assert.equal(teamKey('Mississippi'), teamKey('Ole Miss'));
  assert.equal(teamKey('North Carolina St.'), teamKey('NC State'));
  assert.equal(teamKey('San José State'), teamKey('San Jose St.'));
  assert.equal(teamKey('Appalachian St.'), teamKey('App State'));
  assert.equal(teamKey("Hawai'i"), teamKey('Hawaii'));
  assert.notEqual(teamKey('Mississippi St.'), teamKey('Mississippi'));
  assert.notEqual(teamKey('Miami (OH)'), teamKey('Miami (FL)'));
});

test('summarize finds breakout age from draft age and peak values', () => {
  const lines = [
    line(2018, 'LSU', 'x', 20, { recDominator: 0.1, yptpa: 0.9 }),
    line(2019, 'LSU', 'x', 80, { recDominator: 0.31, yptpa: 2.8 }),
  ];
  const s = summarize(lines, { position: 'WR', age: 21, draftYear: 2020 });
  assert.deepEqual(s, { breakoutSeason: 2019, breakoutAge: 20, peakDominator: 0.31, peakHeadline: 2.8 });
});

test('baseline keeps only players matched at their school, inside their college window', () => {
  const draftees = [
    { name: 'Good Match', position: 'WR', college: 'Ohio St.', draftYear: 2020, pick: 10, round: 1, age: 21, hit: true, bestFinish: 5, bestPpg: 17 },
    { name: 'Wrong School', position: 'WR', college: 'Texas', draftYear: 2020, pick: 50, round: 2, age: 22, hit: false, bestFinish: 60, bestPpg: 8 },
    { name: 'No Lines', position: 'RB', college: 'Iowa', draftYear: 2021, pick: 90, round: 3, age: 22, hit: false, bestFinish: null, bestPpg: null },
  ];
  const linesByName = {
    'good match': [
      line(2019, 'Ohio State', 'good match', 70, { recDominator: 0.3, yptpa: 2.5 }),
      // Same name, but years after he was drafted: must be ignored.
      line(2022, 'Ohio State', 'good match', 90, { recDominator: 0.5, yptpa: 4.0 }),
    ],
    'wrong school': [line(2019, 'Somewhere', 'wrong school', 60, { recDominator: 0.4, yptpa: 3.0 })],
  };
  const rows = buildBaselineRows(draftees, linesByName);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Good Match');
  assert.equal(rows[0].peakHeadline, 2.5);
  assert.equal(rows[0].breakoutAge, 20);
  assert.equal(rows[0].hit, true);
});

test('baseline seasons cover four years before the first class through the last', () => {
  const seasons = baselineSeasons();
  assert.equal(seasons[0], 2012);
  assert.equal(seasons[seasons.length - 1], 2022);
});

test('selectLines accepts a lone other-school season but not an ambiguous one', () => {
  const all = [
    line(2017, 'Old U', 'p', 30, {}),
    line(2018, 'A', 'p', 30, {}),
    line(2018, 'B', 'p', 30, {}),
    line(2019, 'Texas', 'p', 60, {}),
  ];
  const { lines, schoolMatches } = selectLines(all, { college: 'Texas', position: 'WR' });
  assert.deepEqual(lines.map((l) => l.season), [2017, 2019]);
  assert.equal(schoolMatches, 1);
});

test('NFL finish is ranked at the drafted position, and hits use the right cutoff', () => {
  const stat = (id, position, pts, games = 16) => ({
    player_id: id, position, season_type: 'REG', fantasy_points_ppr: String(pts), games: String(games),
  });
  // Player "moved" is labelled TE in the stats file but was drafted as a WR.
  const rows = [
    stat('moved', 'TE', 100),
    ...Array.from({ length: 30 }, (_, i) => stat(`wr${i}`, 'WR', 300 - i)),
    ...Array.from({ length: 5 }, (_, i) => stat(`te${i}`, 'TE', 50 - i)),
  ];
  const season = seasonOutcomes(rows);
  assert.equal(finishAt(season, season.totals.get('moved'), 'WR'), 31);

  const draftRows = [
    { season: '2020', round: '1', pick: '5', position: 'WR', pfr_player_name: 'Moved Guy', college: 'X', age: '21', gsis_id: 'moved' },
    { season: '2020', round: '1', pick: '6', position: 'WR', pfr_player_name: 'Star', college: 'X', age: '21', gsis_id: 'wr3' },
    { season: '2020', round: '7', pick: '250', position: 'QB', pfr_player_name: 'Never Played', college: 'X', age: 'NA', gsis_id: 'NA' },
  ];
  const out = buildDraftees({
    draftRows, outcomesBySeason: new Map([[2020, season]]),
    firstClass: 2020, lastClass: 2020, lastNflSeason: 2020,
  });
  assert.equal(out[0].bestFinish, 31);
  assert.equal(out[0].hit, false);
  assert.equal(out[1].bestFinish, 4);
  assert.equal(out[1].hit, true);
  assert.equal(out[1].bestPpg, 18.6);
  assert.equal(out[2].bestFinish, null);
  assert.equal(out[2].age, null);
  assert.equal(out[2].hit, false);
});

test('seasons with too few team plays on record are ignored', () => {
  const lines = [
    line(2015, 'Fordham', 'x', 30, { recDominator: 0.65, yptpa: 4.3, teamPlays: 150 }),
    line(2016, 'Fordham', 'x', 30, { recDominator: 0.25, yptpa: 1.9, teamPlays: 820 }),
  ];
  const s = summarize(lines, { position: 'WR', age: 22, draftYear: 2017 });
  assert.equal(s.peakHeadline, 1.9);
  assert.equal(s.breakoutSeason, 2016);
});
