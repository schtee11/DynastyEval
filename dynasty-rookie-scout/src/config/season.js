// Single source of truth for which rookie class the app shows.
//
// The class is chosen with the switcher in the header and remembered in this
// browser. Changing it reloads the app, so every module below reads one
// consistent value for the whole session.

export const SUPPORTED_CLASSES = [2026, 2027];

const DEFAULT_CLASS = SUPPORTED_CLASSES.includes(Number(process.env.REACT_APP_DRAFT_YEAR))
  ? Number(process.env.REACT_APP_DRAFT_YEAR)
  : 2026;

const CLASS_KEY = 'drs_class_year';

const readSavedClass = () => {
  try {
    const saved = Number(window.localStorage.getItem(CLASS_KEY));
    return SUPPORTED_CLASSES.includes(saved) ? saved : null;
  } catch {
    return null;
  }
};

export const DRAFT_YEAR = readSavedClass() ?? DEFAULT_CLASS;

// The last college season played by this class, and the four-season window
// that covers a typical college career.
export const LAST_SEASON = DRAFT_YEAR - 1;
export const CAREER_SEASONS = [LAST_SEASON - 3, LAST_SEASON - 2, LAST_SEASON - 1, LAST_SEASON];

// Before a class is drafted its players are not NFL rookies yet, so the app
// works from the prospect list alone. The draft is held in late April.
export const IS_PRE_DRAFT = new Date() < new Date(DRAFT_YEAR, 3, 20);

// The class the app was first built around. Data saved before the switcher
// existed (boards, local keys) belongs to it, so its storage keys stay as-is.
export const IS_ORIGINAL_CLASS = DRAFT_YEAR === 2026;

/** Storage key that is separate per class, leaving the original class's key unchanged. */
export const classScopedKey = (key) => (IS_ORIGINAL_CLASS ? key : `${key}_${DRAFT_YEAR}`);

/** Query string that tells the backend which class and stat window to serve. */
export const classQuery = () => {
  if (IS_ORIGINAL_CLASS) return '';
  return `?draftYear=${DRAFT_YEAR}${IS_PRE_DRAFT ? '&scope=last' : ''}`;
};

/** Switch class: remember the choice and reload from the home page. */
export const setClassYear = (year) => {
  if (!SUPPORTED_CLASSES.includes(Number(year)) || Number(year) === DRAFT_YEAR) return;
  try {
    window.localStorage.setItem(CLASS_KEY, String(year));
  } catch {
    return; // storage unavailable: the choice cannot be kept, so do nothing
  }
  window.location.assign('/');
};

// Keep the browser tab title in step with the chosen class.
try {
  document.title = `Dynasty Rookie Scout — ${DRAFT_YEAR} NFL Draft Class`;
} catch {
  // no document (tests, server rendering): nothing to do
}
