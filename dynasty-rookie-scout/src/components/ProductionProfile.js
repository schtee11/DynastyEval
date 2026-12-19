import React, { useEffect, useMemo, useState } from 'react';
import { loadProductionProfiles } from '../services/productionApi';
import { computePercentile, getPercentileColor } from '../utils/helpers';
import { DRAFT_YEAR, IS_PRE_DRAFT } from '../config/season';
import {
  buildProspectLinks,
  formatMetric,
  formatShare,
} from '../utils/productionProfile';

const card = {
  background: 'var(--bg-secondary)',
  borderRadius: 'var(--radius-lg)',
  border: '1px solid var(--border-primary)',
  padding: 24,
  marginTop: 24,
};

const heading = {
  fontFamily: "'Barlow Condensed', sans-serif",
  fontWeight: 700,
  fontSize: 16,
  color: 'var(--accent-text)',
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  margin: '0 0 12px',
};

const note = {
  fontFamily: "'Inter', sans-serif",
  fontSize: 12,
  color: 'var(--text-tertiary)',
  lineHeight: 1.5,
};

const int = (v) => (v == null ? '–' : Math.round(v).toLocaleString());

// Season table columns by position. `get` receives one season line.
const COLUMNS = {
  QB: [
    { label: 'Cmp%', get: (l) => (l.derived.compPct != null ? l.derived.compPct.toFixed(1) : '–') },
    { label: 'Yds', get: (l) => int(l.passing?.yds) },
    { label: 'Y/A', get: (l) => formatMetric(l.derived.ypa, 'decimal1') },
    { label: 'TD', get: (l) => int(l.passing?.td) },
    { label: 'INT', get: (l) => int(l.passing?.int) },
    { label: 'Rush Yds', get: (l) => int(l.rushing?.yds) },
    { label: 'Rush TD', get: (l) => int(l.rushing?.td) },
    { label: 'Rush Yds %', get: (l) => formatShare(l.derived.rushYdsShare), title: 'Share of team rushing yards' },
  ],
  RB: [
    { label: 'Car', get: (l) => int(l.rushing?.car) },
    { label: 'Rush Yds', get: (l) => int(l.rushing?.yds) },
    { label: 'Y/C', get: (l) => formatMetric(l.derived.ypc, 'decimal1') },
    { label: 'Rec', get: (l) => int(l.receiving?.rec) },
    { label: 'Rec Yds', get: (l) => int(l.receiving?.yds) },
    { label: 'TD', get: (l) => int(l.derived.scrimTD) },
    { label: 'Rush Yds %', get: (l) => formatShare(l.derived.rushYdsShare), title: 'Share of team rushing yards' },
    { label: 'Rec Yds %', get: (l) => formatShare(l.derived.recYdsShare), title: 'Share of team passing yards' },
    { label: 'Scrim/Play', get: (l) => formatMetric(l.derived.scrimYdsPerTeamPlay, 'decimal2'), title: 'Scrimmage yards per team offensive play' },
    { label: 'Dom', get: (l) => formatShare(l.derived.totalDominator), title: 'Average share of team total yards and touchdowns' },
  ],
  REC: [
    { label: 'Rec', get: (l) => int(l.receiving?.rec) },
    { label: 'Yds', get: (l) => int(l.receiving?.yds) },
    { label: 'Y/R', get: (l) => formatMetric(l.derived.ypr, 'decimal1') },
    { label: 'TD', get: (l) => int(l.receiving?.td) },
    { label: 'Yds %', get: (l) => formatShare(l.derived.recYdsShare), title: 'Share of team passing yards' },
    { label: 'TD %', get: (l) => formatShare(l.derived.recTdShare), title: 'Share of team passing touchdowns' },
    { label: 'Rec %', get: (l) => formatShare(l.derived.recShare), title: 'Share of team completions' },
    { label: 'Y/TPA', get: (l) => formatMetric(l.derived.yptpa, 'decimal2'), title: 'Receiving yards per team pass attempt' },
    { label: 'Dom', get: (l) => formatShare(l.derived.recDominator), title: 'Average share of team passing yards and touchdowns' },
  ],
};

const Tile = ({ label, value, sub, color }) => (
  <div style={{
    flex: '1 1 140px', minWidth: 140, padding: '12px 14px',
    background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md, 8px)',
    borderLeft: `3px solid ${color || 'var(--border-primary)'}`,
  }}>
    <div style={{
      fontFamily: "'Inter', sans-serif", fontSize: 11, fontWeight: 600, letterSpacing: 0.5,
      textTransform: 'uppercase', color: 'var(--text-tertiary)',
    }}>
      {label}
    </div>
    <div style={{
      fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 24,
      color: 'var(--text-primary)', lineHeight: 1.2, marginTop: 2,
    }}>
      {value}
    </div>
    {sub && <div style={{ ...note, marginTop: 2 }}>{sub}</div>}
  </div>
);

const cell = {
  padding: '7px 10px', textAlign: 'right', whiteSpace: 'nowrap',
  fontFamily: "'Inter', sans-serif", fontSize: 12, fontVariantNumeric: 'tabular-nums',
  borderBottom: '1px solid var(--border-subtle)',
};

const ProductionProfile = ({ player, allPlayers }) => {
  const [state, setState] = useState({ status: 'loading', available: false, profiles: null });

  useEffect(() => {
    let cancelled = false;
    const pool = allPlayers && allPlayers.length > 0 ? allPlayers : [player];
    loadProductionProfiles(pool)
      .then((res) => {
        if (!cancelled) {
          setState({
            status: 'ready', available: res.available, profiles: res.profiles, missing: res.missing || {},
          });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error', available: false, profiles: null });
      });
    return () => {
      cancelled = true;
    };
  }, [allPlayers, player]);

  const profile = state.profiles ? state.profiles.get(player.id) : null;

  // Where this player's peak season sits among classmates at his position.
  const classPercentile = useMemo(() => {
    if (!state.profiles || !profile?.peakHeadline) return null;
    const peers = (allPlayers || [])
      .filter((p) => p.position === player.position)
      .map((p) => state.profiles.get(p.id)?.peakHeadline?.value)
      .filter((v) => v != null);
    if (peers.length < 5) return null;
    return computePercentile(profile.peakHeadline.value, peers);
  }, [state.profiles, profile, allPlayers, player.position]);

  const links = buildProspectLinks(player);
  const columns = COLUMNS[player.position] || COLUMNS.REC;
  const seasons = profile?.seasons || [];

  return (
    <div style={card}>
      <h3 style={heading}>Production Profile</h3>

      {IS_PRE_DRAFT && (
        <div style={{ ...note, marginBottom: 12 }}>
          {player.declared === true
            ? `Reported as declared for the ${DRAFT_YEAR} draft.`
            : `Not yet reported as declared for the ${DRAFT_YEAR} draft; he may return to school.`}
        </div>
      )}

      {state.status === 'loading' && <div style={note}>Loading season-by-season stats…</div>}

      {state.status === 'error' && (
        <div style={note}>Season stats could not be loaded. Reload the page to try again.</div>
      )}

      {state.status === 'ready' && !state.available && (
        <div style={note}>
          The stats source is not configured on the server, so season stats are unavailable.
        </div>
      )}

      {state.status === 'ready' && state.available && seasons.length === 0 && (
        <div style={note}>
          No college stat lines were found for {player.name}
          {profile?.ambiguousSeasons?.length > 0
            ? ` (seasons ${profile.ambiguousSeasons.join(', ')} had several players with this name and none at ${player.college}).`
            : '.'}
        </div>
      )}

      {state.status === 'ready' && seasons.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
            {profile.threshold != null && (
              <Tile
                label="Breakout"
                value={profile.breakout ? profile.breakout.season : 'None'}
                sub={
                  profile.breakout
                    ? `${formatShare(profile.breakout.dominator)} dominator${
                        profile.breakout.age != null ? ` · age ~${profile.breakout.age}` : ''
                      }`
                    : `Never reached ${Math.round(profile.threshold * 100)}% dominator`
                }
                color={profile.breakout ? '#16a34a' : '#94a3b8'}
              />
            )}
            {profile.peakDominator && (
              <Tile
                label="Peak Dominator"
                value={formatShare(profile.peakDominator.value)}
                sub={`${profile.peakDominator.season} season`}
              />
            )}
            {profile.peakHeadline && (
              <Tile
                label={`Peak ${profile.headline.label}`}
                value={formatMetric(profile.peakHeadline.value, profile.headline.format)}
                sub={
                  classPercentile != null
                    ? `${profile.peakHeadline.season} · ${classPercentile}th percentile of class ${player.position}s`
                    : `${profile.peakHeadline.season} season`
                }
                color={classPercentile != null ? getPercentileColor(classPercentile) : undefined}
              />
            )}
          </div>

          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 520 }}>
              <thead>
                <tr>
                  <th style={{ ...cell, textAlign: 'left', color: 'var(--text-tertiary)', fontWeight: 600 }}>Season</th>
                  <th style={{ ...cell, textAlign: 'left', color: 'var(--text-tertiary)', fontWeight: 600 }}>Team</th>
                  {columns.map((c) => (
                    <th key={c.label} title={c.title} style={{ ...cell, color: 'var(--text-tertiary)', fontWeight: 600 }}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {seasons.map((line) => (
                  <tr key={`${line.season}-${line.team}`}>
                    <td style={{ ...cell, textAlign: 'left', color: 'var(--text-primary)', fontWeight: 600 }}>
                      {line.season}
                      {line.age != null && (
                        <span style={{ color: 'var(--text-tertiary)', fontWeight: 400 }}> · ~{line.age}</span>
                      )}
                    </td>
                    <td style={{ ...cell, textAlign: 'left', color: line.otherTeam ? 'var(--text-tertiary)' : 'var(--text-secondary)' }}>
                      {line.team}{line.otherTeam ? ' *' : ''}{line.incomplete ? ' †' : ''}
                    </td>
                    {columns.map((c) => (
                      <td key={c.label} style={{ ...cell, color: 'var(--text-primary)' }}>{c.get(line)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ ...note, marginTop: 10 }}>
            Shares are of the team's season totals and are not adjusted for games missed. Ages are
            estimated from the listed age.
            {seasons.some((s) => s.otherTeam) &&
              ` * Season at a different school than ${player.college}; matched by name, so confirm it is the same player.`}
            {profile.confidence === 'low' &&
              ` No season matched ${player.college}, so these lines may belong to a different player with the same name.`}
            {profile.hasIncompleteSeason &&
              ' † Some stats for this season could not be loaded, so its totals are partial and its shares are hidden. Reopen this page in a minute to retry.'}
                        {profile.ambiguousSeasons.length > 0 &&
              ` Skipped ${profile.ambiguousSeasons.join(', ')}: several players share this name.`}
          </div>
        </>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
        {links.map((link) => (
          <a
            key={link.label}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600,
              padding: '8px 12px', borderRadius: 'var(--radius-sm)', textDecoration: 'none',
              color: 'var(--accent-text)', background: 'var(--bg-tertiary)',
              border: '1px solid var(--border-primary)',
            }}
          >
            {link.kind === 'film' ? '▶ ' : ''}{link.label} ↗
          </a>
        ))}
      </div>
    </div>
  );
};

export default ProductionProfile;
