// Which rookie class the API serves by default, and the college seasons
// that belong to any class.

const DRAFT_YEAR = Number(process.env.DRAFT_YEAR) || 2026;

// The four college seasons before a draft cover a typical career.
const seasonsFor = (draftYear) => {
  const last = draftYear - 1;
  return [last - 3, last - 2, last - 1, last];
};

const LAST_SEASON = DRAFT_YEAR - 1;
const CAREER_SEASONS = seasonsFor(DRAFT_YEAR);

/**
 * Read a class year sent by the client. Anything missing or implausible
 * falls back to the default class.
 */
const parseDraftYear = (value) => {
  const year = Number(value);
  const thisYear = new Date().getFullYear();
  return Number.isInteger(year) && year >= 2024 && year <= thisYear + 2 ? year : DRAFT_YEAR;
};

module.exports = { DRAFT_YEAR, LAST_SEASON, CAREER_SEASONS, seasonsFor, parseDraftYear };
