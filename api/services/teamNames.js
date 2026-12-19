// Reconciles school names across sources. Draft records, rankings pages and
// the stats provider all spell schools differently ("Ohio St.", "Miami (FL)",
// "App State"), so names are reduced to one comparable key.

// Each group lists spellings (already lower-cased, punctuation removed) that
// mean the same school. The first entry is the key.
const ALIAS_GROUPS = [
  ['miami', 'miami fl'],
  ['ole miss', 'mississippi'],
  ['nc state', 'north carolina state'],
  ['ucf', 'central florida'],
  ['uab', 'ala birmingham', 'alabama birmingham'],
  ['utep', 'texas el paso'],
  ['utsa', 'texas san antonio', 'ut san antonio'],
  ['usc', 'southern california'],
  ['fiu', 'florida international'],
  ['middle tennessee', 'middle tenn state', 'middle tennessee state'],
  ['southern miss', 'southern mississippi'],
  ['pittsburgh', 'pitt'],
  ['smu', 'southern methodist'],
  ['tcu', 'texas christian'],
  ['byu', 'brigham young'],
  ['lsu', 'louisiana state'],
  ['uconn', 'connecticut'],
  ['umass', 'massachusetts'],
  ['ul monroe', 'la monroe', 'louisiana monroe'],
  ['app state', 'appalachian state'],
  ['boston college', 'boston col'],
  ['california', 'cal'],
  ['sam houston', 'sam houston state'],
  ['unlv', 'nevada las vegas'],
];

const ALIASES = new Map();
for (const group of ALIAS_GROUPS) {
  for (const name of group) ALIASES.set(name, group[0]);
}

const teamKey = (team) => {
  const base = (team || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // accents: "San José" -> "San Jose"
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/['\u2019`]/g, '') // "Hawai'i" -> "hawaii"
    .replace(/\bst\.?(?=\s|$)/g, 'state') // "Ohio St." -> "ohio state"
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ALIASES.get(base) || base;
};

module.exports = { teamKey };
