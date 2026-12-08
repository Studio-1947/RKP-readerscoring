import { requireAdmin } from "@/lib/server/admin";
import { clean, passageIssues, quizDraft, quizIssues } from "@/lib/server/content-records";

type PreviewRow = { index: number; id: string; title: string; ok: boolean; errors: string[]; duplicate: boolean };

const previewResponse = (rows: PreviewRow[], errors: string[] = []) => Response.json({
  rows, errors,
  summary: { total: rows.length, valid: rows.filter((row) => row.ok).length, invalid: rows.filter((row) => !row.ok).length, duplicates: rows.filter((row) => row.duplicate).length },
});

function passageSource(body: Record<string, unknown>) {
  if (Array.isArray(body.items)) return body.items;
  if (Array.isArray(body.data)) return body.data;
  return (body.data as { samples?: unknown } | null)?.samples;
}

async function previewPassages(auth: NonNullable<Awaited<ReturnType<typeof requireAdmin>>>, body: Record<string, unknown>) {
  const source = passageSource(body);
  if (!Array.isArray(source) || !source.length || source.length > 500) return Response.json({ error: "Upload a JSON array (or { samples: [...] }) with 1–500 passages." }, { status: 400 });
  const rows: PreviewRow[] = source.map((item, index) => {
    if (!item || typeof item !== "object") return { index, id: "", title: "", ok: false, errors: ["Expected a passage object."], duplicate: false };
    const value = item as Record<string, unknown>;
    const errors = passageIssues(value);
    return { index, id: clean(value.id, 100).replace(/[^a-zA-Z0-9_-]/g, ""), title: clean(value.title, 160), ok: !errors.length, errors, duplicate: false };
  });

  const ids = rows.map((row) => row.id).filter(Boolean);
  const titles = rows.map((row) => row.title).filter(Boolean);
  const [byId, byTitle] = await Promise.all([
    ids.length ? auth.admin.from("reader_passages").select("id").in("id", ids) : Promise.resolve({ data: [], error: null }),
    titles.length ? auth.admin.from("reader_passages").select("title").in("title", titles) : Promise.resolve({ data: [], error: null }),
  ]);
  if (byId.error) return Response.json({ error: byId.error.message }, { status: 500 });
  if (byTitle.error) return Response.json({ error: byTitle.error.message }, { status: 500 });
  const existingIds = new Set((byId.data ?? []).map((row) => row.id));
  const existingTitles = new Set((byTitle.data ?? []).map((row) => row.title));
  const seenIds = new Set<string>(); const seenTitles = new Set<string>();
  rows.forEach((row) => {
    const duplicateId = row.id && (existingIds.has(row.id) || seenIds.has(row.id));
    const duplicateTitle = row.title && (existingTitles.has(row.title) || seenTitles.has(row.title));
    row.duplicate = Boolean(duplicateId || duplicateTitle);
    if (row.id) seenIds.add(row.id);
    if (row.title) seenTitles.add(row.title);
  });
  return previewResponse(rows);
}

async function previewQuiz(auth: NonNullable<Awaited<ReturnType<typeof requireAdmin>>>, body: Record<string, unknown>) {
  const source = body.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data as Record<string, unknown> : body;
  const value = { ...source, titleEn: source.titleEn ?? source.title_en, questions: source.questions };
  const draft = quizDraft(value);
  const questionTexts = draft.questions.map((question) => question.question_hi).filter(Boolean).slice(0, 50);
  const { data: existing, error } = questionTexts.length
    ? await auth.admin.from("admin_quiz_questions").select("question_hi").in("question_hi", questionTexts)
    : { data: [], error: null };
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const existingTexts = new Set((existing ?? []).map((question) => question.question_hi));
  const seenTexts = new Set<string>();
  const rows: PreviewRow[] = draft.questions.map((question, index) => {
    const errors = draft.questionErrors[index] ?? [];
    const duplicate = Boolean(question.question_hi && (existingTexts.has(question.question_hi) || seenTexts.has(question.question_hi)));
    if (question.question_hi) seenTexts.add(question.question_hi);
    return { index, id: "", title: question.question_en, ok: !errors.length, errors, duplicate };
  });
  return previewResponse(rows, quizIssues(value).filter((message) => !message.startsWith("Question ")));
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || (body.kind !== "bulk-passages" && body.kind !== "bulk-quiz")) return Response.json({ error: "Preview supports bulk passages or one bulk quiz." }, { status: 400 });
  return body.kind === "bulk-passages" ? previewPassages(auth, body) : previewQuiz(auth, body);
}
