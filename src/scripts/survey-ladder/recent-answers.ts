/**
 * Survey Ladder: remembers, in this browser, the questions just answered. The
 * ladder reads answers from EN merge tags, and right after an answer EN can
 * still render an empty merge tag for a while, so the next donation would show
 * the same question again. Each answer is kept for 10 minutes. Nothing about
 * the supporter is stored, only the field names: another supporter on the same
 * browser within those 10 minutes also skips them. If the browser blocks
 * storage, this does nothing and the ladder works from the merge tags alone.
 *
 * The ladder adds the answered field to the form's action URL
 * (?survey_ladder_answered=NOT_TAGGED_20), so the survey's own thank-you page,
 * which only loads once EN has saved the answer, knows what to remember.
 * Overview in index.ts
 */
import { ENGrid } from "@4site/engrid-scripts";
import { logger } from "./shared";

export const ANSWERED_PARAM = "survey_ladder_answered";
const ANSWERED_KEY = "engrid-survey-ladder-answered"; // localStorage
const KEEP_MS = 10 * 60 * 1000;

// Field name → when the answer was saved
type Answered = Record<string, number>;

/**
 * On every page load: on the survey's thank-you page (page 2 or later, with
 * the field in the URL), the answer is saved, so it's remembered. An EN error
 * shows page 1 again, so nothing is remembered then
 */
export function rememberAnsweredFromUrl() {
  if (ENGrid.getPageNumber() <= 1) return;
  const key = ENGrid.getUrlParameter(ANSWERED_PARAM);
  if (typeof key !== "string" || !/^[A-Za-z0-9_]+$/.test(key)) return;

  const fieldName = `supporter.${key}`;
  const answered = prune(readAnswered());
  answered[fieldName] = Date.now();
  try {
    window.localStorage.setItem(ANSWERED_KEY, JSON.stringify(answered));
    logger.log(`Remembered the answer to ${fieldName} in this browser`);
  } catch (e) {
    // Blocked or full: the ladder works from the merge tags alone
  }
}

// Answered in this browser in the last 10 minutes
export function answeredOnThisDevice(fieldName: string) {
  const at = readAnswered()?.[fieldName];
  return typeof at === "number" && Date.now() - at < KEEP_MS;
}

// Drops answers older than 10 minutes (and anything not in this format)
function prune(answered: Answered | null): Answered {
  const kept: Answered = {};
  if (!answered) return kept;
  Object.keys(answered).forEach((field) => {
    const at = answered[field];
    if (typeof at === "number" && Date.now() - at < KEEP_MS) kept[field] = at;
  });
  return kept;
}

// Storage can throw (blocked, private mode): treated as empty
function readAnswered(): Answered | null {
  try {
    const value = window.localStorage.getItem(ANSWERED_KEY);
    return value ? (JSON.parse(value) as Answered) : null;
  } catch (e) {
    return null;
  }
}
