/**
 * Survey Ladder: the survey page. Inside the iframe on a donation thank-you
 * page it runs as the ladder (one question per action); opened directly it
 * shows every question. Also sets up the survey's own thank-you page in the
 * iframe. Overview in index.ts
 */
import { ENGrid, EnForm } from "@4site/engrid-scripts";
import {
  SurveyQuestion,
  hasAnswer,
  isAnswered,
  preselect,
  readQuestion,
  reportRawMergeTags,
} from "./questions";
import {
  answeredOnThisDevice,
  confirmSaved,
  rememberSubmitted,
} from "./recent-answers";
import {
  LADDER_PARAM,
  SUBTHEME_PARAM,
  isEmbeddedOnThankYouPage,
  isSafeSubtheme,
  logger,
  resizeIframe,
} from "./shared";

// EngridI18n keys, with the text used when they aren't set
const ERROR_KEY = "surveyLadder.error";
const ERROR_FALLBACK = "Please choose at least one option.";
const TEXT_ERROR_KEY = "surveyLadder.errorText";
const TEXT_ERROR_FALLBACK = "Please enter an answer.";

// TypeScript 3.9's DOM types don't have it; checked in window before use
declare const ResizeObserver: {
  new (callback: () => void): { observe(target: Element): void };
};
// On a block of the survey's own thank-you page
const THANK_YOU_CLASS = "survey-ladder-thank-you";
// The brand's subtheme for this survey page, in this tab (keepSubtheme)
const SUBTHEME_KEY = "engrid-survey-ladder-subtheme"; // sessionStorage

interface SavedSubtheme {
  page: number; // The survey page, so no other page in the tab takes it
  subtheme: string;
}

export function runOnSurveyPage() {
  // On the survey's thank-you page: remember the answer just saved
  confirmSaved();

  const embedded = isEmbeddedOnThankYouPage();
  // Before the box shows (CSS waits for "ladder"), so its color doesn't change
  if (embedded) keepSubtheme();

  if (embedded && document.querySelector(`.${THANK_YOU_CLASS}`)) {
    setUpThankYouPage();
    return;
  }

  const formBlocks = Array.from(
    document.querySelectorAll<HTMLElement>(
      ".en__component--formblock.survey-ladder"
    )
  );
  if (formBlocks.length === 0) return; // Not the survey page
  if (ENGrid.getPageNumber() !== 1) return; // The survey's own thank-you page

  // Broken blocks are logged and left out
  const questions = formBlocks
    .map((formBlock) => readQuestion(formBlock))
    .filter((question): question is SurveyQuestion => question !== null);

  if (embedded) {
    runLadder(formBlocks, questions);
  } else {
    logger.log("Not embedded on a thank-you page, showing every question");
    if (questions.some((question) => question.mergeTag === "rendered")) {
      reportRawMergeTags(questions);
    }
    questions.forEach((question) => preselect(question));
  }
}

// One question per action: the first one the supporter hasn't answered
function runLadder(formBlocks: HTMLElement[], questions: SurveyQuestion[]) {
  const email = ENGrid.getFieldValue("supporter.emailAddress");
  if (!email) {
    hideSurvey("Supporter not identified (no email)");
    return;
  }

  // Only a rendered merge tag tells answered from unanswered. None rendered:
  // EN doesn't know the supporter, or the Text Block is missing
  const usable = questions.filter(
    (question) => question.mergeTag === "rendered"
  );
  if (usable.length === 0) {
    hideSurvey("No merge tag rendered");
    return;
  }
  reportRawMergeTags(questions);

  // Right after an answer, EN can still render its merge tag empty: questions
  // answered in this browser in the last 10 minutes are skipped too
  const current = usable.find((question) => {
    if (isAnswered(question)) return false;
    if (answeredOnThisDevice(question.fieldName)) {
      logger.log(
        `Skipping ${question.fieldName}: answered in this browser, not in the merge tag yet`
      );
      return false;
    }
    return true;
  });
  if (!current) {
    hideSurvey("Every question is answered");
    return;
  }

  // Keep only the current question, so only its field is posted
  formBlocks.forEach((formBlock) => {
    if (formBlock !== current.formBlock) formBlock.remove();
  });

  const form = EnForm.getInstance();
  watchAnswer(current);

  // ENgrid's A11y announces the error, ties it to the field (the group, for
  // options) and focuses it; setError makes ENgrid resend the iframe height
  form.onValidate.subscribe(() => {
    if (hasAnswer(current)) return;
    ENGrid.setError(current.field, errorMessage(current));
    form.validate = false;
  });

  // Remembered once the survey's thank-you page loads (recent-answers.ts)
  form.onSubmit.subscribe(() => rememberSubmitted(current.fieldName));

  const step = formBlocks.indexOf(current.formBlock) + 1;
  const total = formBlocks.length;

  // EN error after submit: EN shows page 1 again with its error list, and the
  // same question shows again, since its answer wasn't saved
  const serverErrors = document.querySelectorAll(".en__errorList li");
  if (serverErrors.length > 0) {
    logger.error(
      `EN returned an error on submit: ${Array.from(serverErrors)
        .map((error) => error.textContent?.trim())
        .join(" | ")}`
    );
  }

  // The survey's thank-you page gets ?chain&survey_ladder=1 too. With ?chain,
  // ENgrid's iFrame doesn't ask the parent to scroll when it loads
  // (iframe.js shouldScroll), and the flag keeps ladder mode there without
  // ENgrid's parent URL check. EN doesn't carry the query by itself
  const enForm = ENGrid.enForm;
  if (enForm?.action) {
    const action = new URL(enForm.action, window.location.href);
    action.searchParams.set("chain", "");
    action.searchParams.set(LADDER_PARAM, "1");
    enForm.action = action.toString();
  }

  // Last, once the other blocks are gone: shows the question (CSS) and drops
  // the page padding
  ENGrid.setBodyData("survey-ladder", "ladder");
  logger.log(`Showing question ${step} of ${total} (${current.fieldName})`);
  resizeIframe();
}

/**
 * The brand's look comes on the iframe URL (parent-page.ts), and EN drops the
 * query when it opens the survey's thank-you page (and page 1 again after an
 * error), so those would show the template's subtheme (SAG) and its border
 * color. With the param: kept in sessionStorage for this survey page. Without
 * it: put back from there. Only the subtheme name is stored
 */
function keepSubtheme() {
  const page = Number(ENGrid.getPageID());
  const fromUrl = ENGrid.getUrlParameter(SUBTHEME_PARAM);
  if (isSafeSubtheme(fromUrl)) {
    const saved: SavedSubtheme = { page, subtheme: fromUrl };
    try {
      window.sessionStorage.setItem(SUBTHEME_KEY, JSON.stringify(saved));
    } catch (e) {
      // Blocked or full: the next page shows the template's subtheme
    }
    return;
  }

  let saved: SavedSubtheme | null = null;
  try {
    saved = JSON.parse(window.sessionStorage.getItem(SUBTHEME_KEY) || "null");
  } catch (e) {
    return; // Blocked or not this format
  }
  if (!saved || saved.page !== page || !isSafeSubtheme(saved.subtheme)) return;
  ENGrid.setBodyData("subtheme", saved.subtheme);
  logger.log(`Subtheme "${saved.subtheme}" kept from the survey's first page`);
}

// The survey's own thank-you page, in the iframe after the answer: same box,
// filling the iframe, with the message centered (CSS)
function setUpThankYouPage() {
  ENGrid.setBodyData("survey-ladder-step", "thank-you");
  fillIframe();
  ENGrid.setBodyData("survey-ladder", "ladder"); // Shows the box (CSS)
  focusThankYou();
  resizeIframe();
}

/**
 * The parent keeps the iframe at the question's height (parent-page.ts), so
 * the box grows to fill it and the thank-you message sits in the same space.
 * Runs while .body-main is still hidden (CSS), so the body's height is
 * everything else. min-height is a floor: a taller message still grows the
 * box. A px value set once: a vh height would feed back into the height
 * ENgrid sends and keep growing the iframe
 */
function fillIframe() {
  const bodyMain = document.querySelector<HTMLElement>(".body-main");
  if (!bodyMain) return;
  const height = window.innerHeight - document.body.offsetHeight;
  if (height > 0) bodyMain.style.minHeight = `${height}px`;
}

// Screen readers land on the thank-you message after the answer.
// preventScroll: focusing inside the iframe can scroll the parent page
function focusThankYou() {
  const message = document.querySelector<HTMLElement>(`.${THANK_YOU_CLASS}`);
  if (!message) return;
  message.setAttribute("tabindex", "-1");
  message.focus({ preventScroll: true });
}

/**
 * Clears the error once there's an answer. The click on an option makes
 * ENgrid resend the iframe height; typing doesn't, so a text question resizes
 * itself (also when the supporter drags the Text Area's corner)
 */
function watchAnswer(question: SurveyQuestion) {
  if (question.kind === "choice") {
    question.options.forEach((option) =>
      option.addEventListener("change", () => {
        if (hasAnswer(question)) ENGrid.removeError(question.field);
      })
    );
    return;
  }

  const { box, field } = question;
  box.addEventListener("input", () => {
    if (!field.classList.contains("en__field--validationFailed")) return;
    if (!hasAnswer(question)) return;
    ENGrid.removeError(field);
    resizeIframe();
  });
  if (box instanceof HTMLTextAreaElement && "ResizeObserver" in window) {
    new ResizeObserver(() => resizeIframe()).observe(box);
  }
}

function errorMessage(question: SurveyQuestion): string {
  const [key, fallback] =
    question.kind === "text"
      ? [TEXT_ERROR_KEY, TEXT_ERROR_FALLBACK]
      : [ERROR_KEY, ERROR_FALLBACK];
  const text = ENGrid.t(key);
  return text && text !== key ? text : fallback;
}

function hideSurvey(reason: string) {
  logger.log(`Hiding the survey: ${reason}`);
  ENGrid.setBodyData("survey-ladder", "hidden");
  resizeIframe();
}
