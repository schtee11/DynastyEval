// Single source of truth for which rookie class the app shows.
// Set REACT_APP_DRAFT_YEAR at build time to roll the app to a new class.

export const DRAFT_YEAR = Number(process.env.REACT_APP_DRAFT_YEAR) || 2026;

// The last college season played by this class, and the four-season window
// that covers a typical college career.
export const LAST_SEASON = DRAFT_YEAR - 1;
export const CAREER_SEASONS = [LAST_SEASON - 3, LAST_SEASON - 2, LAST_SEASON - 1, LAST_SEASON];
