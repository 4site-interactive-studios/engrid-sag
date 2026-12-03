/**
 * Survey Ladder: remembers, in this browser, the questions just answered. The
 * ladder reads answers from EN merge tags, and right after an answer EN can
 * still render an empty merge tag for a while, so the next donation would show
 * the same question again. Each answer is kept for 10 minutes. Nothing about
 * the supporter is stored, only the field names: another supporter on the same
 * browser within those 10 minutes also skips them. If the browser blocks
 * storage, this does nothing and the ladder works from the merge tags alone.
 *
 * Two steps, because the survey's thank-you page can't tell which question was
 * answered (EN opens it with a clean URL, dropping any query on the form's
 * action):
 * - on submit, the field waits in sessionStorage: the answer isn't saved yet,
 *   and sessionStorage belongs to this tab only and goes away with it
 * - when the survey's thank-you page loads, EN has saved it, so it moves to
 *   localStorage, which every tab of this browser reads
 * Overview in index.ts
 */
import { ENGrid } from "@4site/engrid-scripts";
import { logger } from "./shared";

const ANSWERED_KEY = "engrid-survey-ladder-answered"; // localStorage
const PENDING_KEY = "engrid-survey-ladder-pending"; // sessionStorage
const KEEP_MS = 10 * 60 * 1000;

// Field name → when the answer was saved
type Answered = Record<string, number>;

interface Pending {
  page: number; // The survey page, to confirm on its own thank-you page
  field: string;
}

// On submit: the answer isn't saved yet (EN can still return an error)
export function rememberSubmitted(fieldName: string) {
  const pending: Pending = {
    page: Number(ENGrid.getPageID()),
    field: fieldName,
  };
  writeJson("sessionStorage", PENDING_KEY, pending);
}

/**
 * On every page load: on the survey's own thank-you page (same page ID, page
 * 2 or later), the pending answer is saved, so it moves to localStorage. An
 * EN error shows page 1 again, so nothing moves then
 */
export function confirmSaved() {
  const pending = readJson<Pending>("sessionStorage", PENDING_KEY);
  if (!pending) return;
  if (ENGrid.getPageNumber() <= 1) return;
  if (pending.page !== Number(ENGrid.getPageID())) return;

  const answered = prune(readJson<Answered>("localStorage", ANSWERED_KEY));
  answered[pending.field] = Date.now();
  writeJson("localStorage", ANSWERED_KEY, answered);
  removeItem("sessionStorage", PENDING_KEY);
  logger.log(`Remembered the answer to ${pending.field} in this browser`);
}

// Answered in this browser in the last 10 minutes
export function answeredOnThisDevice(fieldName: string) {
  const at = readJson<Answered>("localStorage", ANSWERED_KEY)?.[fieldName];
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

// Storage can throw (blocked, private mode, full): treated as empty
function readJson<T>(
  kind: "localStorage" | "sessionStorage",
  key: string
): T | null {
  try {
    const value = window[kind].getItem(key);
    return value ? (JSON.parse(value) as T) : null;
  } catch (e) {
    return null;
  }
}

function writeJson(
  kind: "localStorage" | "sessionStorage",
  key: string,
  value: unknown
) {
  try {
    window[kind].setItem(key, JSON.stringify(value));
  } catch (e) {
    // Blocked or full: the ladder works from the merge tags alone
  }
}

function removeItem(kind: "localStorage" | "sessionStorage", key: string) {
  try {
    window[kind].removeItem(key);
  } catch (e) {
    // Blocked: nothing to remove
  }
}
