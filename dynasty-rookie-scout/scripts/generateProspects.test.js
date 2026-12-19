const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./generateProspects');

const entry = (rank, name, position = 'WR', school = 'State', extra = {}) => ({ rank, name, position, school, ...extra });
const deep = (id, format, names) => ({
  id, format,
  // Pad to a "deep" list so missing players count as ranked past its end.
  entries: [
    ...names.map((n, i) => entry(i + 1, n)),
    ...Array.from({ length: 50 }, (_, i) => entry(names.length + i + 1, `Filler ${id} ${i}`)),
  ],
});

test('superflex rank is the mean across lists, renumbered', () => {
  const data = {
    draftYear: 2027, lastSeason: 2026,
    sources: [
      deep('a', 'superflex', ['Alpha', 'Bravo', 'Charlie']),
      { id: 'b', format: 'superflex', entries: [entry(1, 'Bravo'), entry(2, 'Alpha'), entry(3, 'Delta')] },
    ],
  };
  const out = build(data);
  const rank = (n) => out.find((p) => p.name === n).rank.superflex;
  // Alpha: (1+2)/2, Bravo: (2+1)/2 tie -> best single rank ties -> name order
  assert.equal(rank('Alpha'), 1);
  assert.equal(rank('Bravo'), 2);
  assert.equal(rank('Charlie'), 3); // short list b says nothing about him
  // Delta is only in the short list, so the deep list counts him as 54th
  assert.ok(rank('Delta') > 3);
});

test('a player missing from the only 1QB list is unranked there', () => {
  const data = {
    draftYear: 2027, lastSeason: 2026,
    sources: [
      deep('sf', 'superflex', ['Alpha', 'Quarterback']),
      deep('one', 'oneQB', ['Alpha']),
    ],
  };
  const out = build(data);
  assert.equal(out.find((p) => p.name === 'Quarterback').rank.oneQB, 'UNR');
  assert.equal(out.find((p) => p.name === 'Alpha').rank.oneQB, 1);
});

test('ids are unique to the class and unsourced fields stay empty', () => {
  const data = {
    draftYear: 2027, lastSeason: 2026,
    sources: [{ id: 'a', format: 'superflex', entries: [entry(1, 'Alpha', 'WR', 'State', { height: '6-3', weight: 220 })] }],
    declared: { players: ['Alpha'] },
    aliases: { Alpha: ['Al Pha'] },
  };
  const [p] = build(data);
  assert.equal(p.id, 2027001);
  assert.equal(p.height, '6-3');
  assert.equal(p.declared, true);
  assert.deepEqual(p.aliases, ['Al Pha']);
  assert.equal(p.age, null);
  assert.equal(p.breakoutAge, null);
  assert.equal(p.dynastyADP, null);
  assert.deepEqual(p.playerComps, []);
});

test('conflicting position or school between lists is an error', () => {
  const data = {
    draftYear: 2027, lastSeason: 2026,
    sources: [
      { id: 'a', format: 'superflex', entries: [entry(1, 'Alpha', 'WR', 'State')] },
      { id: 'b', format: 'superflex', entries: [entry(1, 'Alpha', 'WR', 'Tech')] },
    ],
  };
  assert.throws(() => build(data), /disagree/);
});
