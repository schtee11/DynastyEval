import { compareToHistory, hitLabel } from './historicalComparison';

// 100 past receivers with peak values 0.00 .. 0.99*4; the top 30 by value "hit".
const rows = Array.from({ length: 100 }, (_, i) => ({
  name: `WR ${i}`, position: 'WR', draftYear: 2018, pick: 100 - i,
  peakHeadline: +(i * 0.04).toFixed(2), breakoutAge: 18 + (i % 5),
  bestFinish: i >= 70 ? 10 : 80, hit: i >= 70,
}));
const profile = (value, breakoutAge = null) => ({
  peakHeadline: { value, season: 2026 },
  breakout: breakoutAge == null ? null : { season: 2025, age: breakoutAge },
});

describe('compareToHistory', () => {
  it('reports percentile, base rate and the similar-player hit rate', () => {
    const h = compareToHistory(profile(3.6), 'WR', rows);
    expect(h.peers).toBe(100);
    expect(h.percentile).toBe(90); // 90 players below 3.6
    expect(h.baseHitRate).toBe(30);
    expect(h.similar.count).toBe(25);
    expect(h.similar.hitRate).toBe(100); // nearest 25 are all in the top 30
    expect(h.atOrAbove).toEqual({ count: 10, hitRate: 100 });
    expect(h.closest).toHaveLength(5);
    expect(h.closest[0].value).toBe(3.6);
  });

  it('a low producer lands among players who rarely hit', () => {
    const h = compareToHistory(profile(0.4), 'WR', rows);
    expect(h.percentile).toBe(10);
    expect(h.similar.hitRate).toBe(0);
    expect(h.atOrAbove.count).toBe(90);
  });

  it('compares breakout age only when the prospect has one', () => {
    expect(compareToHistory(profile(2.0), 'WR', rows).breakoutAgePercentile).toBeNull();
    // Ages cycle 18..22 evenly, so 80% of past players broke out later than 18.
    expect(compareToHistory(profile(2.0, 18), 'WR', rows).breakoutAgePercentile).toBe(80);
  });

  it('returns nothing without a value, or with too few past players', () => {
    expect(compareToHistory({ peakHeadline: null }, 'WR', rows)).toBeNull();
    expect(compareToHistory(profile(2.0), 'TE', rows)).toBeNull();
    expect(compareToHistory(profile(2.0), 'WR', rows.slice(0, 10))).toBeNull();
  });

  it('labels the hit cutoff by position', () => {
    expect(hitLabel('WR')).toBe('top-24');
    expect(hitLabel('QB')).toBe('top-12');
  });
});
