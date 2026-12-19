// Single source of truth for which rookie class the API serves.
// Set DRAFT_YEAR in the environment to roll the app to a new class.

const DRAFT_YEAR = Number(process.env.DRAFT_YEAR) || 2026;

// The last college season played by this class, and the four-season window
// that covers a typical college career.
const LAST_SEASON = DRAFT_YEAR - 1;
const CAREER_SEASONS = [LAST_SEASON - 3, LAST_SEASON - 2, LAST_SEASON - 1, LAST_SEASON];

module.exports = { DRAFT_YEAR, LAST_SEASON, CAREER_SEASONS };
