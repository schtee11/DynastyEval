#!/usr/bin/env node
// Builds src/services/rookieProspects<YEAR>.js from a rankings data file.
//
//   node scripts/generateProspects.js 2027
//
// The data file (scripts/data/rankings-<YEAR>.json) holds ranked lists read
// from public rankings pages. To refresh a class, update the lists in that
// file and run this script again; nothing in the output is typed by hand.
//
// Only sourced facts go into the output: name, position, school, size where a
// source lists it, and consensus ranks. Age, breakout age, comps, projected
// draft slot and route-based stats are left empty on purpose. Production
// numbers are calculated at runtime from season stats instead.

const fs = require('fs');
const path = require('path');

// A list this long is treated as a full ranking: a player missing from it is
// counted as ranked just past its end. Shorter lists (a top 25) say nothing
// about players they leave out, so those gaps are ignored.
const DEEP_LIST_MIN = 50;

const norm = (n) =>
  (n || '').toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

const consensusOrder = (players, sources) => {
  const scored = players.map((p) => {
    const ranks = [];
    for (const src of sources) {
      const r = p.sourceRanks[src.id];
      if (r != null) ranks.push(r);
      else if (src.entries.length >= DEEP_LIST_MIN) ranks.push(src.entries.length + 1);
    }
    const listed = sources.some((src) => p.sourceRanks[src.id] != null);
    return {
      player: p,
      listed,
      mean: ranks.reduce((s, r) => s + r, 0) / ranks.length,
      best: Math.min(...ranks),
    };
  });
  return scored
    .filter((s) => s.listed)
    .sort((a, b) => a.mean - b.mean || a.best - b.best || a.player.name.localeCompare(b.player.name))
    .map((s) => s.player);
};

const build = (data) => {
  const byName = new Map();
  for (const src of data.sources) {
    for (const e of src.entries) {
      const key = norm(e.name);
      if (!byName.has(key)) {
        byName.set(key, {
          name: e.name, position: e.position, college: e.school,
          height: null, weight: null, sourceRanks: {},
        });
      }
      const p = byName.get(key);
      if (p.position !== e.position || p.college !== e.school) {
        throw new Error(`Sources disagree on ${e.name}: ${p.position} ${p.college} vs ${e.position} ${e.school}`);
      }
      p.sourceRanks[src.id] = e.rank;
      if (e.height && !p.height) p.height = e.height;
      if (e.weight && !p.weight) p.weight = e.weight;
    }
  }

  const players = [...byName.values()];
  const sfSources = data.sources.filter((s) => s.format === 'superflex');
  const oneQbSources = data.sources.filter((s) => s.format === 'oneQB');

  const sfOrder = consensusOrder(players, sfSources);
  const oneQbOrder = consensusOrder(players, oneQbSources);
  const sfRank = new Map(sfOrder.map((p, i) => [p, i + 1]));
  const oneQbRank = new Map(oneQbOrder.map((p, i) => [p, i + 1]));

  const declared = new Set((data.declared?.players || []).map(norm));
  const aliases = data.aliases || {};

  // Superflex order first, then anyone ranked only in 1QB.
  const ordered = [...sfOrder, ...oneQbOrder.filter((p) => !sfRank.has(p))];

  return ordered.map((p, i) => ({
    id: data.draftYear * 1000 + i + 1,
    sleeperId: null,
    name: p.name,
    position: p.position,
    college: p.college,
    age: null,
    height: p.height,
    weight: p.weight,
    projectedRound: null,
    projectedPick: null,
    projectedTeam: null,
    breakoutAge: null,
    playerComps: [],
    dynastyADP: null,
    rank: {
      oneQB: oneQbRank.get(p) ?? 'UNR',
      superflex: sfRank.get(p) ?? 'UNR',
    },
    injuries: [],
    advancedStats: null,
    cfbdLookup: { team: p.college, year: data.lastSeason },
    aliases: aliases[p.name] || [],
    declared: declared.has(norm(p.name)) ? true : null,
    sourceRanks: p.sourceRanks,
  }));
};

const render = (data, prospects) => {
  const year = data.draftYear;
  const sourceLines = data.sources
    .map((s) => `//   - ${s.label} (${s.published}): ${s.url}`)
    .join('\n');
  const declaredLine = data.declared
    ? `// Declared flags: ${data.declared.source.label} (${data.declared.source.published}): ${data.declared.source.url}\n`
    : '';
  return `// ${year} NFL Draft prospect pool — GENERATED FILE, do not edit by hand.
// Regenerate with: node scripts/generateProspects.js ${year}
// Source data: scripts/data/rankings-${year}.json (rankings read ${data.retrieved})
//
// Ranks are a consensus of:
${sourceLines}
${declaredLine}//
// Only sourced facts are stored. Age, breakout age, comps, projected draft
// slot and route-based stats are intentionally empty; production numbers are
// calculated from season stats at runtime. \`declared: true\` means a source
// reported the player has declared; \`null\` means not yet known.

const prospects${year}Raw = ${JSON.stringify(prospects, null, 2)};

const prospects${year} = prospects${year}Raw;

export const getProspects = () => prospects${year};
export const getProspectByName = (name) =>
  prospects${year}.find((p) => p.name.toLowerCase() === name.toLowerCase());
export const getProspectById = (id) => prospects${year}.find((p) => p.id === id);

export default prospects${year};
`;
};

const main = () => {
  const year = Number(process.argv[2]);
  if (!Number.isInteger(year)) {
    console.error('Usage: node scripts/generateProspects.js <draftYear>');
    process.exit(1);
  }
  const dataPath = path.join(__dirname, 'data', `rankings-${year}.json`);
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  if (data.draftYear !== year) throw new Error(`Data file is for ${data.draftYear}, not ${year}`);

  const prospects = build(data);
  const outPath = path.join(__dirname, '..', 'src', 'services', `rookieProspects${year}.js`);
  fs.writeFileSync(outPath, render(data, prospects));

  const byPos = prospects.reduce((m, p) => ({ ...m, [p.position]: (m[p.position] || 0) + 1 }), {});
  console.log(`Wrote ${prospects.length} prospects to ${path.relative(process.cwd(), outPath)}`, byPos);
};

if (require.main === module) main();

module.exports = { build, consensusOrder };
