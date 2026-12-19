import React from 'react';
import { DRAFT_YEAR, SUPPORTED_CLASSES, setClassYear } from '../config/season';

// Lets the user move between rookie classes. Choosing a class reloads the app.
const ClassSwitcher = () => (
  <select
    aria-label="Rookie class"
    value={DRAFT_YEAR}
    onChange={(e) => setClassYear(Number(e.target.value))}
    style={{
      fontFamily: "'Inter', sans-serif", fontSize: 12, fontWeight: 600,
      color: 'var(--text-secondary)', background: 'var(--bg-tertiary)',
      border: '1px solid var(--border-primary)', borderRadius: 'var(--radius-sm)',
      padding: '4px 6px', cursor: 'pointer', flexShrink: 0,
    }}
  >
    {SUPPORTED_CLASSES.map((year) => (
      <option key={year} value={year}>{year}</option>
    ))}
  </select>
);

export default ClassSwitcher;
