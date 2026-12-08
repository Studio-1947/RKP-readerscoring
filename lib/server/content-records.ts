// Shared shaping and validation for admin-managed passages and quizzes.
// Used by the content routes, the bulk-import preview, and the tests.

export const clean = (value: unknown, limit = 5000) => typeof value === "string" ? value.trim().slice(0, limit) : "";
export const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
export const status = (value: unknown) => value === "published" ? "published" : "draft";

export function scheduleInput(value: unknown): { value: string | null; invalid: boolean } {
  if (value === null || value === undefined || value === "") return { value: null, invalid: false };
  if (typeof value !== "string") return { value: null, invalid: true };
  const time = Date.parse(value);
  return Number.isNaN(time) ? { value: null, invalid: true } : { value: new Date(time).toISOString(), invalid: false };
}

// A published row is served only while its schedule window is open. Evaluated at
// read time so scheduled publishing needs no background job.
export function isScheduledLive(row: { publish_at?: unknown; unpublish_at?: unknown }, now = Date.now()) {
  const publish = typeof row.publish_at === "string" ? Date.parse(row.publish_at) : NaN;
  const unpublish = typeof row.unpublish_at === "string" ? Date.parse(row.unpublish_at) : NaN;
  if (!Number.isNaN(publish) && publish > now) return false;
  if (!Number.isNaN(unpublish) && unpublish <= now) return false;
  return true;
}

function scheduleFields(value: Record<string, unknown>, errors: string[]) {
  const publish = scheduleInput(value.publishAt ?? value.publish_at);
  const unpublish = scheduleInput(value.unpublishAt ?? value.unpublish_at);
  if (publish.invalid) errors.push("Publish time must be a valid date.");
  if (unpublish.invalid) errors.push("Unpublish time must be a valid date.");
  if (publish.value && unpublish.value && publish.value >= unpublish.value) errors.push("Unpublish time must be after the publish time.");
  return { publish_at: publish.value, unpublish_at: unpublish.value };
}

function passageDraft(value: Record<string, unknown>) {
  const title = clean(value.title, 160);
  const suppliedLines = Array.isArray(value.lines) ? value.lines.map((line) => clean(line, 2000)).filter(Boolean) : [];
  const reference = clean(value.referenceText ?? value.reference_text, 12000) || suppliedLines.join("\n");
  const lines = suppliedLines.length ? suppliedLines : reference.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const errors: string[] = [];
  if (!title) errors.push("A title is required.");
  if (!reference) errors.push("Passage text is required.");
  else if (!lines.length) errors.push("At least one non-empty line is required.");
  const schedule = scheduleFields(value, errors);
  return { title, reference, lines, errors, ...schedule };
}

export function passageIssues(value: Record<string, unknown>) {
  return passageDraft(value).errors;
}

export function passageRecord(value: Record<string, unknown>, defaultStatus: unknown, index: number) {
  const draft = passageDraft(value);
  if (draft.errors.length) return null;
  const suppliedId = clean(value.id, 100).replace(/[^a-zA-Z0-9_-]/g, "");
  return {
    id: suppliedId || `${slug(draft.title) || "passage"}-${Date.now().toString(36)}-${index + 1}`,
    title: draft.title,
    reference_text: draft.reference,
    lines: draft.lines,
    sequence: Number(value.sequence) || index + 1,
    difficulty_editorial: clean(value.difficulty ?? value.difficulty_editorial, 50) || "Standard",
    word_count_whitespace: Number(value.wordCount ?? value.word_count_whitespace) || draft.reference.split(/\s+/).filter(Boolean).length,
    status: status(value.status ?? defaultStatus),
    publish_at: draft.publish_at,
    unpublish_at: draft.unpublish_at,
  };
}

export function quizDraft(value: Record<string, unknown>) {
  const titleEn = clean(value.titleEn ?? value.title_en, 160);
  const titleHi = clean(value.titleHi ?? value.title_hi, 160) || titleEn;
  const supplied = Array.isArray(value.questions) ? value.questions : [];
  const errors: string[] = [];
  if (!titleEn) errors.push("A quiz title is required.");
  if (!supplied.length) errors.push("At least one question is required.");
  if (supplied.length > 100) errors.push("A quiz can contain at most 100 questions.");
  const schedule = scheduleFields(value, errors);
  const questionErrors: string[][] = [];
  const questions = supplied.map((question, position) => {
    const item = question && typeof question === "object" ? question as Record<string, unknown> : {};
    const options = Array.isArray(item.options) ? item.options.map((option) => String(option).trim()).filter(Boolean) : [];
    const text = clean(item.questionEn ?? item.question_en, 1000);
    const correct = Number(item.correctIndex ?? item.correct_index);
    const local: string[] = [];
    if (!text) local.push("English question text is required.");
    if (options.length < 2) local.push("At least two options are required.");
    if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) local.push("A valid correct answer is required.");
    local.forEach((message) => errors.push(`Question ${position + 1}: ${message}`));
    questionErrors.push(local);
    return { question_en: text, question_hi: clean(item.questionHi ?? item.question_hi, 1000) || text, options, correct_index: correct, position };
  });
  return { titleEn, titleHi, questions, questionErrors, errors, ...schedule };
}

export function quizIssues(value: Record<string, unknown>) {
  return quizDraft(value).errors;
}

export function quizRecord(value: Record<string, unknown>, defaultStatus: unknown) {
  const draft = quizDraft(value);
  if (draft.errors.length) return null;
  const suppliedId = clean(value.id, 100).replace(/[^a-zA-Z0-9_-]/g, "");
  const quizId = suppliedId || `${slug(draft.titleEn)}-${Date.now().toString(36)}`;
  return {
    quiz: { id: quizId, title_en: draft.titleEn, title_hi: draft.titleHi, status: status(value.status ?? defaultStatus), publish_at: draft.publish_at, unpublish_at: draft.unpublish_at },
    questions: draft.questions.map((question) => ({ id: `${quizId}-${question.position + 1}`, quiz_id: quizId, ...question })),
  };
}
