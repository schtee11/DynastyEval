// Picks the prospect list for the class chosen in config/season.js.

import { DRAFT_YEAR } from '../config/season';
import * as class2026 from './rookieProspects2026';
import * as class2027 from './rookieProspects2027';

const CLASSES = { 2026: class2026, 2027: class2027 };
const active = CLASSES[DRAFT_YEAR] || class2026;

export const getProspects = active.getProspects;
export const getProspectByName = active.getProspectByName;
export const getProspectById = active.getProspectById;
