const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSeason,
  selectByNames,
  teamTotalsFromTeamStats,
  teamTotalsFromPlayers,
  mergeTeamTotals,
  buildPlayerSeasonRows,
} = require('../services/derivedMetrics');

// Raw rows in the "long" format the stats endpoint returns.
const stat = (player, team, category, statType, value, position = null) => ({
  season: 2025, player, team, position, category, statType, stat: String(value),
});

const passing = [
  stat('Quinn Starter', 'State', 'passing', 'ATT', 400, 'QB'),
  stat('Quinn Starter', 'State', 'passing', 'COMPLETIONS', 260, 'QB'),
  stat('Quinn Starter', 'State', 'passing', 'YDS', 3200, 'QB'),
  stat('Quinn Starter', 'State', 'passing', 'TD', 28, 'QB'),
  stat('Quinn Starter', 'State', 'passing', 'INT', 8, 'QB'),
  stat('Backup Arm', 'State', 'passing', 'ATT', 100, 'QB'),
  stat('Backup Arm', 'State', 'passing', 'COMPLETIONS', 60, 'QB'),
  stat('Backup Arm', 'State', 'passing', 'YDS', 800, 'QB'),
  stat('Backup Arm', 'State', 'passing', 'TD', 2, 'QB'),
  stat('Backup Arm', 'State', 'passing', 'INT', 3, 'QB'),
];

const rushing = [
  stat('Rico Runner', 'State', 'rushing', 'CAR', 200, 'RB'),
  stat('Rico Runner', 'State', 'rushing', 'YDS', 1200, 'RB'),
  stat('Rico Runner', 'State', 'rushing', 'TD', 12, 'RB'),
  stat('Quinn Starter', 'State', 'rushing', 'CAR', 100, 'QB'),
  stat('Quinn Starter', 'State', 'rushing', 'YDS', 300, 'QB'),
  stat('Quinn Starter', 'State', 'rushing', 'TD', 3, 'QB'),
  stat('Other Back', 'State', 'rushing', 'CAR', 100, 'RB'),
  stat('Other Back', 'State', 'rushing', 'YDS', 500, 'RB'),
  stat('Other Back', 'State', 'rushing', 'TD', 5, 'RB'),
];

const receiving = [
  stat('Chris Johnson', 'State', 'receiving', 'REC', 80, 'WR'),
  stat('Chris Johnson', 'State', 'receiving', 'YDS', 1200, 'WR'),
  stat('Chris Johnson', 'State', 'receiving', 'TD', 12, 'WR'),
  stat('Rico Runner', 'State', 'receiving', 'REC', 40, 'RB'),
  stat('Rico Runner', 'State', 'receiving', 'YDS', 400, 'RB'),
  stat('Rico Runner', 'State', 'receiving', 'TD', 3, 'RB'),
  // A different player with the same name on another team.
  stat('Chris Johnson', 'Tech', 'receiving', 'REC', 10, 'TE'),
  stat('Chris Johnson', 'Tech', 'receiving', 'YDS', 90, 'TE'),
  stat('Chris Johnson', 'Tech', 'receiving', 'TD', 1, 'TE'),
  stat('Marvin Example Jr.', 'State', 'receiving', 'REC', 20, 'WR'),
  stat('Marvin Example Jr.', 'State', 'receiving', 'YDS', 300, 'WR'),
  stat('Marvin Example Jr.', 'State', 'receiving', 'TD', 2, 'WR'),
];

const find = (lines, name, team) => lines.find((l) => l.name === name && l.team === team);

test('team totals are summed from player lines when no team stats are supplied', () => {
  const rows = buildPlayerSeasonRows(2025, { passing, rushing, receiving });
  const totals = teamTotalsFromPlayers(rows);
  assert.deepEqual(totals.State, {
    passAtt: 500, passComp: 320, passYds: 4000, passTD: 30,
    rushAtt: 400, rushYds: 2000, rushTD: 20,
  });
});

test('receiver market share, dominator and yards per team pass attempt', () => {
  const lines = buildSeason(2025, { passing, rushing, receiving }, null);
  const wr = find(lines, 'chris johnson', 'State');
  assert.equal(wr.derived.recYdsShare, 0.3); // 1200 / 4000
  assert.equal(wr.derived.recTdShare, 0.4); // 12 / 30
  assert.equal(wr.derived.recDominator, 0.35);
  assert.equal(wr.derived.yptpa, 2.4); // 1200 / 500
  assert.equal(wr.derived.recShare, 0.25); // 80 / 320
  assert.equal(wr.derived.ypr, 15);
});

test('running back shares, scrimmage yards per team play and total dominator', () => {
  const lines = buildSeason(2025, { passing, rushing, receiving }, null);
  const rb = find(lines, 'rico runner', 'State');
  assert.equal(rb.derived.rushYdsShare, 0.6); // 1200 / 2000
  assert.equal(rb.derived.carryShare, 0.5); // 200 / 400
  assert.equal(rb.derived.rushTdShare, 0.6); // 12 / 20
  assert.equal(rb.derived.scrimYds, 1600);
  assert.equal(rb.derived.scrimYdsPerTeamPlay, 1.78); // 1600 / 900
  assert.equal(rb.derived.teamPlays, 900);
  assert.equal(rb.derived.recYdsShare, 0.1); // 400 / 4000
  // (1600 / 6000 = .267) and (15 / 50 = .3) averaged
  assert.equal(rb.derived.totalDominator, 0.283);
});

test('quarterback efficiency and rushing share', () => {
  const lines = buildSeason(2025, { passing, rushing, receiving }, null);
  const qb = find(lines, 'quinn starter', 'State');
  assert.equal(qb.derived.compPct, 65);
  assert.equal(qb.derived.ypa, 8);
  assert.equal(qb.derived.tdRate, 7);
  assert.equal(qb.derived.intRate, 2);
  assert.equal(qb.derived.passAttShare, 0.8);
  assert.equal(qb.derived.rushYdsShare, 0.15); // 300 / 2000
});

test('two players who share a name stay on separate lines', () => {
  const lines = buildSeason(2025, { passing, rushing, receiving }, null);
  const state = find(lines, 'chris johnson', 'State');
  const tech = find(lines, 'chris johnson', 'Tech');
  assert.equal(state.receiving.yds, 1200);
  assert.equal(tech.receiving.yds, 90);
  // Tech has no passing rows in the fixture, so shares cannot be computed.
  assert.equal(tech.derived.recYdsShare, null);
  assert.equal(tech.derived.yptpa, null);
});

test('official team stats are preferred, with player sums filling gaps', () => {
  const teamRows = [
    { season: 2025, team: 'State', statName: 'passAttempts', statValue: 510 },
    { season: 2025, team: 'State', statName: 'netPassingYards', statValue: 4100 },
    { season: 2025, team: 'State', statName: 'passingTDs', statValue: 31 },
    { season: 2025, team: 'State', statName: 'somethingElse', statValue: 99 },
  ];
  const official = teamTotalsFromTeamStats(teamRows);
  assert.equal(official.State.passAtt, 510);

  const rows = buildPlayerSeasonRows(2025, { passing, rushing, receiving });
  const merged = mergeTeamTotals(official, teamTotalsFromPlayers(rows));
  assert.equal(merged.State.passYds, 4100); // official
  assert.equal(merged.State.rushYds, 2000); // filled from player sums
  assert.equal(merged.State.source, 'mixed');
  assert.equal(merged.Tech.source, 'players');

  const lines = buildSeason(2025, { passing, rushing, receiving }, teamRows);
  const wr = find(lines, 'chris johnson', 'State');
  assert.equal(wr.derived.yptpa, 2.35); // 1200 / 510
});

test('impossible shares are dropped instead of reported', () => {
  const teamRows = [
    { team: 'State', statName: 'netPassingYards', statValue: 1000 }, // less than one WR
  ];
  const lines = buildSeason(2025, { passing, rushing, receiving }, teamRows);
  const wr = find(lines, 'chris johnson', 'State');
  assert.equal(wr.derived.recYdsShare, null);
  assert.equal(wr.derived.recDominator, null);
});

test('selectByNames returns only requested players and handles suffixes', () => {
  const lines = buildSeason(2025, { passing, rushing, receiving }, null);
  const out = selectByNames(lines, ['Chris Johnson', 'Marvin Example', 'Nobody Here']);
  assert.deepEqual(Object.keys(out).sort(), ['chris johnson', 'marvin example']);
  assert.equal(out['chris johnson'].length, 2); // both teams, caller disambiguates
  assert.equal(out['marvin example'][0].receiving.yds, 300);
});
