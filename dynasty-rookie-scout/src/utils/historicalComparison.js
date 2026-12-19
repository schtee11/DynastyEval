// Compares a prospect's production with past drafted players at his position
// and reports what those players went on to do. Pure functions only.

const MIN_PEERS = 30; // below this the comparison is not worth showing
const SIMILAR_COUNT = 25; // how many nearest past players form the "similar" group
const CLOSEST_SHOWN = 5;

const percentileOf = (value, values) => {
  if (value == null || values.length === 0) return null;
  const below = values.filter((v) => v < value).length;
  return Math.round((below / values.length) * 100);
};

const rate = (rows) =>
  rows.length === 0 ? null : Math.round((rows.filter((r) => r.hit).length / rows.length) * 100);

/**
 * @param profile  the prospect's production profile (from productionProfile.js)
 * @param position 'QB' | 'RB' | 'WR' | 'TE'
 * @param rows     baseline rows from the server
 *
 * Returns null when there is nothing meaningful to compare. Otherwise:
 *   peers            past drafted players at the position with this stat
 *   percentile       where the prospect's peak sits among them
 *   baseHitRate      how often any drafted player at the position hit
 *   similar          the nearest past players by the same stat, with their hit rate
 *   atOrAbove        past players who produced at least as much, with their hit rate
 *   closest          the few nearest past players, for a concrete picture
 *   breakoutAgePercentile  share of past players who broke out later (when ages are known)
 */
export const compareToHistory = (profile, position, rows) => {
  const value = profile?.peakHeadline?.value;
  if (value == null || !Array.isArray(rows)) return null;

  const peers = rows.filter((r) => r.position === position && r.peakHeadline != null);
  if (peers.length < MIN_PEERS) return null;

  const byDistance = [...peers].sort(
    (a, b) => Math.abs(a.peakHeadline - value) - Math.abs(b.peakHeadline - value)
  );
  const similar = byDistance.slice(0, SIMILAR_COUNT);
  const atOrAbove = peers.filter((r) => r.peakHeadline >= value);

  const breakoutAge = profile.breakout?.age;
  const peerBreakoutAges = peers.map((r) => r.breakoutAge).filter((a) => a != null);
  const breakoutAgePercentile =
    breakoutAge != null && peerBreakoutAges.length >= MIN_PEERS
      ? Math.round((peerBreakoutAges.filter((a) => a > breakoutAge).length / peerBreakoutAges.length) * 100)
      : null;

  return {
    peers: peers.length,
    percentile: percentileOf(value, peers.map((r) => r.peakHeadline)),
    baseHitRate: rate(peers),
    similar: { count: similar.length, hitRate: rate(similar) },
    atOrAbove: { count: atOrAbove.length, hitRate: rate(atOrAbove) },
    closest: similar.slice(0, CLOSEST_SHOWN).map((r) => ({
      name: r.name,
      draftYear: r.draftYear,
      pick: r.pick,
      value: r.peakHeadline,
      bestFinish: r.bestFinish,
      hit: r.hit,
    })),
    breakoutAgePercentile,
  };
};

/** "top-24" for backs and receivers, "top-12" for quarterbacks and tight ends. */
export const hitLabel = (position) => (position === 'RB' || position === 'WR' ? 'top-24' : 'top-12');
