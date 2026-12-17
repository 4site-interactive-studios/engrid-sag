/**
 * Survey Ladder: reading the questions on the survey page. Each question is a
 * Form Block with the class "survey-ladder" holding one custom field: Checkbox
 * or Radio (a "choice" question) or Text or Text Area (a "text" question). Its
 * saved answer comes from a merge tag in the Text Block with the class
 * "survey-ladder-saved". Overview in index.ts
 */
import { configError, logger } from "./shared";

const SAVED_CLASS = "survey-ladder-saved";

export type MergeTagState = "rendered" | "raw" | "missing";

export type TextBox = HTMLInputElement | HTMLTextAreaElement;

export type SurveyQuestion = {
  formBlock: HTMLElement;
  field: HTMLElement; // The .en__field wrapper, for errors
  fieldName: string; // e.g. supporter.NOT_TAGGED_20
  mergeTag: MergeTagState;
  saved: string[]; // Values from the merge tag (one for a text question)
} & (
  | { kind: "choice"; options: HTMLInputElement[] }
  | { kind: "text"; box: TextBox }
);

const CHOICE_SELECTOR =
  'input[type="checkbox"][name^="supporter."], input[type="radio"][name^="supporter."]';
const TEXT_SELECTOR =
  'textarea[name^="supporter."], input[type="text"][name^="supporter."]';

// Null for a broken block, which is logged and left out
export function readQuestion(formBlock: HTMLElement): SurveyQuestion | null {
  const options = Array.from(
    formBlock.querySelectorAll<HTMLInputElement>(CHOICE_SELECTOR)
  );
  const boxes = Array.from(formBlock.querySelectorAll<TextBox>(TEXT_SELECTOR));
  const names = [...options, ...boxes]
    .map((input) => input.name)
    .filter((name, index, all) => all.indexOf(name) === index);
  if (names.length !== 1) {
    configError(
      `A survey-ladder Form Block needs exactly one Checkbox, Radio, Text or Text Area field, found ${
        names.length
      }${names.length ? ` (${names.join(", ")})` : ""}. Skipped`
    );
    return null;
  }

  const fieldName = names[0];
  const key = fieldName.replace(/^supporter\./, "");
  const isText = boxes.length > 0;
  const field = (isText ? boxes[0] : options[0]).closest<HTMLElement>(
    ".en__field"
  );
  if (!field) {
    configError(`${fieldName} has no .en__field wrapper. Skipped`);
    return null;
  }

  // A text field's label already points to its box (for=)
  if (!isText) labelGroup(field, key);

  const savedElement = document.querySelector(
    `.${SAVED_CLASS}--${CSS.escape(key)}`
  );
  const text = savedElement?.textContent || "";
  let mergeTag: MergeTagState = "rendered";
  if (!savedElement) {
    mergeTag = "missing";
    configError(
      `No merge tag found for ${fieldName} (expected .${SAVED_CLASS}--${key}). Skipped on thank-you pages`
    );
  } else if (
    isText ? /^\s*\{[^{}]*\}\s*$/.test(text) : text.indexOf("{") !== -1
  ) {
    // Choice: any brace, not only {user_data~...}, so a tag with a typo in
    // its syntax is caught too, instead of being read as an answer. Text: the
    // supporter's own words can have braces, so only a tag left as it is
    // (the whole text in braces)
    mergeTag = "raw";
  }

  const common = { formBlock, field, fieldName, mergeTag };
  if (isText) {
    const answer = mergeTag === "rendered" ? text.trim() : "";
    return {
      ...common,
      kind: "text",
      box: boxes[0],
      saved: answer ? [answer] : [],
    };
  }
  return {
    ...common,
    kind: "choice",
    options,
    saved:
      mergeTag === "rendered"
        ? parseSaved(text, options, options[0].type === "radio")
        : [],
  };
}

// For a known supporter, a raw merge tag is one EN didn't process (e.g. a typo
// in its syntax). A wrong field name renders empty and can't be told apart
export function reportRawMergeTags(questions: SurveyQuestion[]) {
  questions
    .filter((question) => question.mergeTag === "raw")
    .forEach((question) =>
      configError(
        `The merge tag for ${question.fieldName} didn't render (check its syntax). Skipped on thank-you pages`
      )
    );
}

// Answered: the merge tag has saved values, or EN pre-filled the field
export function isAnswered(question: SurveyQuestion): boolean {
  return question.saved.length > 0 || hasAnswer(question);
}

// What's on the page now: an option checked, or text in the box
export function hasAnswer(question: SurveyQuestion): boolean {
  if (question.kind === "text") return question.box.value.trim() !== "";
  return question.options.some((option) => option.checked);
}

/**
 * Pre-fills the saved answer when EN didn't (e.g. a ?chain redirect), so
 * submitting the page keeps it. A text answer comes from the merge tag's
 * text, so line breaks EN turned into <br> come back as one line
 */
export function preselect(question: SurveyQuestion) {
  if (question.saved.length === 0) return;
  if (hasAnswer(question)) return;
  if (question.kind === "text") {
    question.box.value = question.saved[0];
    return;
  }
  const { options, saved } = question;
  options.forEach((option) => {
    option.checked = saved.indexOf(option.value) !== -1;
  });
  const unknown = saved.filter(
    (value) => !options.some((option) => option.value === value)
  );
  if (unknown.length > 0) {
    logger.log(
      `Saved values not in ${question.fieldName}'s options: ${unknown.join(
        " | "
      )}`
    );
  }
}

/**
 * Screen readers read the question with its options as one group. ENgrid's
 * A11y does this for Radio fields only; this does the same for Checkbox ones.
 */
function labelGroup(field: HTMLElement, key: string) {
  if (field.getAttribute("role") === "group") return;
  const label = field.querySelector<HTMLElement>(":scope > .en__field__label");
  if (!label) return;
  if (!label.id) label.id = `survey-ladder-label--${key}`;
  if (label.getAttribute("for") === "") label.removeAttribute("for");
  field.setAttribute("role", "group");
  field.setAttribute("aria-labelledby", label.id);
}

// EN joins the checked values of a Checkbox with commas. Matches the field's
// own options, longest first, so a value with a comma (e.g. "Yes, regularly")
// isn't split. A value no longer in the options (renamed or removed) runs up
// to the next comma. Radio saves a single value
function parseSaved(
  text: string,
  options: HTMLInputElement[],
  singleValue: boolean
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (singleValue) return [trimmed];

  const values = options
    .map((option) => option.value)
    .filter((value) => value !== "")
    .sort((a, b) => b.length - a.length);
  const saved: string[] = [];
  let rest = trimmed;
  while ((rest = rest.replace(/^[\s,]+/, ""))) {
    const known = values.find(
      (value) => rest === value || rest.startsWith(`${value},`)
    );
    const comma = rest.indexOf(",");
    const value = known ?? (comma === -1 ? rest : rest.slice(0, comma));
    saved.push(value.trim());
    rest = rest.slice(value.length);
  }
  return saved;
}
