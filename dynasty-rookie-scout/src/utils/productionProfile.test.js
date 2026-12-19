import {
  selectProspectLines,
  summarizeProduction,
  buildClassProfiles,
  buildProspectLinks,
  normTeam,
} from './productionProfile';

const recLine = (season, team, rec, yds, td, derived = {}) => ({
  season, team, name: 'chris johnson',
  passing: null, rushing: null,
  receiving: { rec, yds, td },
  derived: { recDominator: null, yptpa: null, teamPlays: 900, ...derived },
});

describe('normTeam', () => {
  it('reconciles school name variants', () => {
    expect(normTeam('Miami (FL)')).toBe('miami');
    expect(normTeam('Mississippi')).toBe(normTeam('Ole Miss'));
    expect(normTeam('Texas A&M')).toBe('texas aandm');
  });
});

describe('selectProspectLines', () => {
  it('prefers the line at the listed school when two players share a name', () => {
    const lines = [
      recLine(2025, 'State', 80, 1200, 12),
      recLine(2025, 'Tech', 10, 90, 1),
    ];
    const out = selectProspectLines(lines, { college: 'State', position: 'WR' });
    expect(out.lines).toHaveLength(1);
    expect(out.lines[0].team).toBe('State');
    expect(out.lines[0].otherTeam).toBe(false);
    expect(out.confidence).toBe('ok');
  });

  it('accepts a single line at another school as a likely transfer season', () => {
    const lines = [recLine(2023, 'Old U', 30, 400, 3), recLine(2025, 'State', 80, 1200, 12)];
    const out = selectProspectLines(lines, { college: 'State', position: 'WR' });
    expect(out.lines.map((l) => [l.season, l.otherTeam])).toEqual([[2023, true], [2025, false]]);
  });

  it('skips a season with several same-named players and none at the school', () => {
    const lines = [
      recLine(2024, 'A', 30, 400, 3),
      recLine(2024, 'B', 20, 200, 1),
      recLine(2025, 'State', 80, 1200, 12),
    ];
    const out = selectProspectLines(lines, { college: 'State', position: 'WR' });
    expect(out.lines.map((l) => l.season)).toEqual([2025]);
    expect(out.ambiguousSeasons).toEqual([2024]);
  });

  it('ignores a same-named player at a different position', () => {
    const qb = {
      season: 2025, team: 'State', passing: { att: 300 }, rushing: null, receiving: null, derived: {},
    };
    const out = selectProspectLines([qb], { college: 'State', position: 'WR' });
    expect(out.lines).toHaveLength(0);
    expect(out.confidence).toBe('none');
  });

  it('flags low confidence when nothing matches the listed school', () => {
    const out = selectProspectLines([recLine(2025, 'Elsewhere', 50, 700, 5)], {
      college: 'State', position: 'WR',
    });
    expect(out.confidence).toBe('low');
  });
});

describe('summarizeProduction', () => {
  const lines = [
    recLine(2023, 'State', 20, 250, 1, { recDominator: 0.08, yptpa: 0.6 }),
    recLine(2024, 'State', 60, 900, 8, { recDominator: 0.24, yptpa: 2.1 }),
    recLine(2025, 'State', 80, 1200, 12, { recDominator: 0.35, yptpa: 2.4 }),
  ];

  it('finds the first season over the breakout threshold and estimates age', () => {
    const s = summarizeProduction(lines, { position: 'WR', age: 21, draftYear: 2026 });
    expect(s.breakout).toMatchObject({ season: 2024, dominator: 0.24, age: 19 });
    expect(s.peakDominator).toEqual({ value: 0.35, season: 2025 });
    expect(s.peakHeadline).toEqual({ value: 2.4, season: 2025 });
    expect(s.seasons.map((x) => x.age)).toEqual([18, 19, 20]);
  });

  it('reports no breakout when the threshold is never reached', () => {
    const s = summarizeProduction([lines[0]], { position: 'WR', age: 21, draftYear: 2026 });
    expect(s.breakout).toBeNull();
  });

  it('uses the lower threshold for tight ends', () => {
    const te = [recLine(2025, 'State', 40, 500, 4, { recDominator: 0.16, yptpa: 1.1 })];
    expect(summarizeProduction(te, { position: 'TE', age: 22, draftYear: 2026 }).breakout.season).toBe(2025);
    expect(summarizeProduction(te, { position: 'WR', age: 22, draftYear: 2026 }).breakout).toBeNull();
  });

  it('ignores tiny-sample quarterback seasons for peak efficiency', () => {
    const qb = [
      { season: 2024, team: 'State', passing: { att: 12 }, derived: { ypa: 14.0, teamPlays: 900 } },
      { season: 2025, team: 'State', passing: { att: 400 }, derived: { ypa: 8.0, teamPlays: 900 } },
    ];
    const s = summarizeProduction(qb, { position: 'QB', age: 22, draftYear: 2026 });
    expect(s.peakHeadline).toEqual({ value: 8.0, season: 2025 });
    expect(s.breakout).toBeNull();
  });
});

describe('buildClassProfiles', () => {
  it('keys profiles by player id and matches names with suffixes', () => {
    const players = [
      { id: 7, name: 'Marvin Example Jr.', position: 'WR', college: 'State', age: 21 },
      { id: 8, name: 'No Stats', position: 'RB', college: 'State', age: 22 },
    ];
    const byName = { 'marvin example': [recLine(2025, 'State', 80, 1200, 12, { recDominator: 0.3, yptpa: 2.4 })] };
    const out = buildClassProfiles(players, byName, 2026);
    expect(out.get(7).seasons).toHaveLength(1);
    expect(out.get(7).breakout.season).toBe(2025);
    expect(out.get(8).confidence).toBe('none');
  });
});

describe('buildProspectLinks', () => {
  it('builds encoded search links', () => {
    const links = buildProspectLinks({ name: "Ja'Marr Test", college: 'Texas A&M' });
    expect(links).toHaveLength(3);
    for (const l of links) {
      expect(l.url.startsWith('https://')).toBe(true);
      expect(l.url).not.toMatch(/[ &']Test/);
    }
    expect(links[0].url).toContain('Texas%20A%26M');
  });
});

describe('incomplete seasons', () => {
  it('are shown but never counted toward breakout or peaks', () => {
    const lines = [
      { season: 2024, team: 'State', receiving: { rec: 60, yds: 900, td: 8 }, derived: {}, incomplete: true },
      {
        season: 2025, team: 'State', receiving: { rec: 80, yds: 1200, td: 12 },
        derived: { recDominator: 0.35, yptpa: 2.4, teamPlays: 900 },
      },
    ];
    const s = summarizeProduction(lines, { position: 'WR', age: 21, draftYear: 2026 });
    expect(s.seasons).toHaveLength(2);
    expect(s.hasIncompleteSeason).toBe(true);
    expect(s.breakout.season).toBe(2025);
    expect(s.peakHeadline.season).toBe(2025);
  });
});

describe('earlier names (aliases)', () => {
  const players = [
    { id: 1, name: 'Ryan Coleman-Williams', aliases: ['Ryan Williams'], position: 'WR', college: 'Alabama', age: null },
  ];

  it('merges seasons filed under an earlier name at the listed school', () => {
    const byName = {
      'ryan colemanwilliams': [recLine(2026, 'Alabama', 70, 1000, 9, { recDominator: 0.3, yptpa: 2.2 })],
      'ryan williams': [recLine(2025, 'Alabama', 50, 700, 5, { recDominator: 0.22, yptpa: 1.8 })],
    };
    const profile = buildClassProfiles(players, byName, 2027).get(1);
    expect(profile.seasons.map((s) => s.season)).toEqual([2025, 2026]);
    expect(profile.breakout.season).toBe(2025);
  });

  it('never accepts an earlier-name line from a different school', () => {
    const byName = {
      'ryan colemanwilliams': [recLine(2026, 'Alabama', 70, 1000, 9, { recDominator: 0.3, yptpa: 2.2 })],
      'ryan williams': [recLine(2025, 'Somewhere Else', 40, 500, 4, { recDominator: 0.25, yptpa: 1.5 })],
    };
    const profile = buildClassProfiles(players, byName, 2027).get(1);
    expect(profile.seasons.map((s) => s.season)).toEqual([2026]);
  });

  it('handles a player with no listed age', () => {
    const byName = { 'ryan colemanwilliams': [recLine(2026, 'Alabama', 70, 1000, 9, { recDominator: 0.3, yptpa: 2.2 })] };
    const profile = buildClassProfiles(players, byName, 2027).get(1);
    expect(profile.breakout.age).toBeNull();
    expect(profile.seasons[0].age).toBeNull();
  });
});

describe('partly covered seasons', () => {
  it('are left out of breakout and peaks when the team has too few plays on record', () => {
    const lines = [
      recLine(2025, 'Small College', 20, 400, 5, { recDominator: 0.6, yptpa: 5.0, teamPlays: 140 }),
      recLine(2026, 'Small College', 60, 900, 8, { recDominator: 0.3, yptpa: 2.2, teamPlays: 850 }),
    ];
    const s = summarizeProduction(lines, { position: 'WR', age: 22, draftYear: 2027 });
    expect(s.hasPartialCoverage).toBe(true);
    expect(s.peakHeadline).toEqual({ value: 2.2, season: 2026 });
    expect(s.breakout.season).toBe(2026);
  });
});
