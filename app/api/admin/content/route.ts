import { requireAdmin } from "@/lib/server/admin";
import { passageRecord, quizRecord } from "@/lib/server/content-records";
import { recordBulkContentChange, recordContentChange } from "@/lib/server/content-history";

type AdminAuth = NonNullable<Awaited<ReturnType<typeof requireAdmin>>>;

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const url = new URL(request.url); const id = url.searchParams.get("passageId"); const quizId = url.searchParams.get("quizId");
  if (quizId) {
    const { data: quiz, error } = await auth.admin.from("admin_quizzes").select("id,title_en,title_hi,status,is_active,updated_at").eq("id", quizId).maybeSingle();
    if (error || !quiz) return Response.json({ error: error?.message ?? "Quiz not found." }, { status: error ? 500 : 404 });
    const { data: questions, error: questionError } = await auth.admin.from("admin_quiz_questions").select("id,question_en,question_hi,options,correct_index,position").eq("quiz_id", quizId).order("position");
    return questionError ? Response.json({ error: questionError.message }, { status: 500 }) : Response.json({ quiz: { ...quiz, questions } });
  }
  const query = auth.admin.from("reader_passages").select("id,title,sequence,difficulty_editorial,lines,reference_text,word_count_whitespace,status,updated_at");
  const { data, error } = id ? await query.eq("id", id).maybeSingle() : await query.order("updated_at", { ascending: false }).limit(100);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (id) return Response.json({ passage: data });
  const { data: quizzes, error: quizError } = await auth.admin.from("admin_quizzes").select("id,title_en,title_hi,status,is_active,updated_at").order("updated_at", { ascending: false }).limit(100);
  return quizError ? Response.json({ error: quizError.message }, { status: 500 }) : Response.json({ passages: data ?? [], quizzes: quizzes ?? [] });
}

async function insertQuiz(auth: AdminAuth, value: Record<string, unknown>, defaultStatus: unknown, duplicatePolicy: "error" | "skip" = "error") {
  const parsed = quizRecord(value, defaultStatus);
  if (!parsed) return { error: "Every quiz needs a title and valid questions with two or more options." };
  let questions = parsed.questions;

  const questionTexts = questions.map((question) => question.question_hi).slice(0, 50);
  if (questionTexts.length) {
    const { data: existing, error: duplicateError } = await auth.admin.from("admin_quiz_questions").select("question_hi").in("question_hi", questionTexts);
    if (duplicateError) return { error: duplicateError.message };
    const duplicates = new Set((existing ?? []).map((question) => question.question_hi));
    if (duplicates.size) {
      if (duplicatePolicy === "skip") {
        questions = questions.filter((question) => !duplicates.has(question.question_hi)).map((question, index) => ({ ...question, position: index, id: `${parsed.quiz.id}-${index + 1}` }));
        if (!questions.length) return { error: "Every question in this quiz already exists in another quiz." };
      } else {
        const sample = [...duplicates][0] ?? "";
        return { error: `Duplicate detected: The question "${sample.substring(0, 30)}..." already exists in another quiz.` };
      }
    }
  }

  const { error: quizError } = await auth.admin.from("admin_quizzes").insert(parsed.quiz);
  if (quizError) return { error: quizError.message };
  const { error: questionError } = await auth.admin.from("admin_quiz_questions").insert(questions);
  if (questionError) { await auth.admin.from("admin_quizzes").delete().eq("id", parsed.quiz.id); return { error: questionError.message }; }
  return { id: parsed.quiz.id, quiz: parsed.quiz, questions };
}

async function passageConflicts(auth: AdminAuth, rows: Array<{ id: string; title: string }>) {
  const ids = rows.map((row) => row.id).filter(Boolean);
  const titles = rows.map((row) => row.title).filter(Boolean);
  const [byId, byTitle] = await Promise.all([
    ids.length ? auth.admin.from("reader_passages").select("id").in("id", ids) : Promise.resolve({ data: [] as Array<{ id: string }>, error: null }),
    titles.length ? auth.admin.from("reader_passages").select("id,title").in("title", titles) : Promise.resolve({ data: [] as Array<{ id: string; title: string }>, error: null }),
  ]);
  if (byId.error) return { error: byId.error.message };
  if (byTitle.error) return { error: byTitle.error.message };
  return { ids: new Set((byId.data ?? []).map((row) => row.id)), titles: new Map((byTitle.data ?? []).map((row) => [row.title, row.id])) };
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || !["passage", "quiz", "bulk-passages", "bulk-quiz"].includes(String(body.kind))) return Response.json({ error: "Invalid content request." }, { status: 400 });
  if (body.kind === "passage") {
    const row = passageRecord(body, body.status, 0);
    if (!row) return Response.json({ error: "A title and passage text are required." }, { status: 400 });
    const { error } = await auth.admin.from("reader_passages").upsert(row);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    await recordContentChange(auth.admin, { kind: "passage", contentId: row.id, action: row.status === "published" ? "publish" : "create", actor: auth.actor, snapshot: row });
    return Response.json({ ok: true, id: row.id });
  }
  if (body.kind === "quiz") {
    const result = await insertQuiz(auth, body, body.status);
    if (result.error || !result.quiz || !result.questions) return Response.json({ error: result.error }, { status: 400 });
    await recordContentChange(auth.admin, { kind: "quiz", contentId: result.quiz.id, action: result.quiz.status === "published" ? "publish" : "create", actor: auth.actor, snapshot: { quiz: result.quiz, questions: result.questions } });
    return Response.json({ ok: true, id: result.id });
  }
  if (body.kind === "bulk-passages") {
    const source = Array.isArray(body.items) ? body.items : Array.isArray(body.data) ? body.data : (body.data as { samples?: unknown } | null)?.samples;
    if (!Array.isArray(source) || !source.length || source.length > 500) return Response.json({ error: "Upload a JSON array (or { samples: [...] }) with 1–500 passages." }, { status: 400 });
    const candidates = source.map((item, index) => item && typeof item === "object" ? passageRecord(item as Record<string, unknown>, body.status, index) : null);
    if (candidates.some((row) => !row)) return Response.json({ error: "One or more passages is missing a title or text." }, { status: 400 });
    let rows = candidates.filter((row): row is NonNullable<typeof row> => row !== null);
    const policy = body.duplicatePolicy === "skip" ? "skip" : body.duplicatePolicy === "error" ? "error" : "overwrite";
    let skipped = 0;
    const conflicts = await passageConflicts(auth, rows);
    if ("error" in conflicts) return Response.json({ error: conflicts.error }, { status: 500 });
    const takenIds = new Set(conflicts.ids);
    const takenTitles = new Map(conflicts.titles);
    const duplicates = rows.map((row) => {
      const duplicate = takenIds.has(row.id) || takenTitles.has(row.title);
      takenIds.add(row.id);
      if (!takenTitles.has(row.title)) takenTitles.set(row.title, row.id);
      return duplicate;
    });
    if (policy === "error" && duplicates.some(Boolean)) return Response.json({ error: "Duplicate passages detected. Choose skip or overwrite in the import preview." }, { status: 400 });
    if (policy === "skip") { rows = rows.filter((_, index) => !duplicates[index]); skipped = duplicates.filter(Boolean).length; }
    if (policy === "overwrite") {
      const mapped = rows.map((row, index) => { const existingId = conflicts.titles.get(row.title); return duplicates[index] && existingId ? { ...row, id: existingId } : row; });
      const unique = new Map(mapped.map((row) => [row.id, row]));
      skipped = mapped.length - unique.size;
      rows = [...unique.values()];
    }
    if (!rows.length) return Response.json({ ok: true, imported: 0, skipped });
    const { error } = await auth.admin.from("reader_passages").upsert(rows);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    await recordBulkContentChange(auth.admin, { kind: "passage", action: rows.every((row) => row.status === "published") ? "publish" : "create", actor: auth.actor, snapshots: rows.map((row) => ({ id: row.id, snapshot: row })) });
    return Response.json({ ok: true, imported: rows.length, skipped });
  }
  const source = body.data && typeof body.data === "object" ? body.data as Record<string, unknown> : body;
  const result = await insertQuiz(auth, source, body.status, body.duplicatePolicy === "skip" ? "skip" : "error");
  if (result.error || !result.quiz || !result.questions) return Response.json({ error: result.error }, { status: 400 });
  await recordContentChange(auth.admin, { kind: "quiz", contentId: result.quiz.id, action: result.quiz.status === "published" ? "publish" : "create", actor: auth.actor, snapshot: { quiz: result.quiz, questions: result.questions } });
  return Response.json({ ok: true, imported: 1, id: result.id });
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.id !== "string") return Response.json({ error: "A content ID is required." }, { status: 400 });
  if (body.kind === "quiz-active") {
    const desired = body.active === true;
    const { data: quiz, error: readError } = await auth.admin.from("admin_quizzes").select("id,status").eq("id", body.id).maybeSingle();
    if (readError) return Response.json({ error: readError.message }, { status: 500 });
    if (!quiz) return Response.json({ error: "Quiz not found." }, { status: 404 });
    if (desired && quiz.status !== "published") return Response.json({ error: "Publish the quiz before making it active." }, { status: 400 });
    if (desired) {
      const { error: clearError } = await auth.admin.from("admin_quizzes").update({ is_active: false }).eq("is_active", true);
      if (clearError) return Response.json({ error: clearError.message }, { status: 500 });
    }
    const { error } = await auth.admin.from("admin_quizzes").update({ is_active: desired }).eq("id", body.id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    await recordContentChange(auth.admin, { kind: "quiz", contentId: body.id, action: desired ? "activate" : "deactivate", actor: auth.actor, snapshot: null });
    return Response.json({ ok: true, id: body.id, is_active: desired });
  }
  if (body.kind === "quiz") {
    const parsed = quizRecord(body, body.status);
    if (!parsed) return Response.json({ error: "Every quiz needs valid questions." }, { status: 400 });
    const { error: quizError } = await auth.admin.from("admin_quizzes").update({ title_en: parsed.quiz.title_en, title_hi: parsed.quiz.title_hi, status: parsed.quiz.status, publish_at: parsed.quiz.publish_at, unpublish_at: parsed.quiz.unpublish_at, updated_at: new Date().toISOString() }).eq("id", body.id);
    if (quizError) return Response.json({ error: quizError.message }, { status: 500 });
    const { error: deleteError } = await auth.admin.from("admin_quiz_questions").delete().eq("quiz_id", body.id);
    if (deleteError) return Response.json({ error: deleteError.message }, { status: 500 });
    const questions = parsed.questions.map((question, position) => ({ ...question, id: `${body.id}-${position + 1}`, quiz_id: body.id }));
    const { error: questionError } = await auth.admin.from("admin_quiz_questions").insert(questions);
    if (questionError) return Response.json({ error: questionError.message }, { status: 500 });
    await recordContentChange(auth.admin, { kind: "quiz", contentId: body.id, action: parsed.quiz.status === "published" ? "publish" : "update", actor: auth.actor, snapshot: { quiz: { ...parsed.quiz, id: body.id }, questions } });
    return Response.json({ ok: true, id: body.id });
  }
  if (body.kind !== "passage") return Response.json({ error: "Unsupported content type." }, { status: 400 });
  const row = passageRecord({ ...body, id: body.id }, body.status, 0);
  if (!row) return Response.json({ error: "A title and passage text are required." }, { status: 400 });
  const { error } = await auth.admin.from("reader_passages").update({ ...row, updated_at: new Date().toISOString() }).eq("id", row.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  await recordContentChange(auth.admin, { kind: "passage", contentId: row.id, action: row.status === "published" ? "publish" : "update", actor: auth.actor, snapshot: row });
  return Response.json({ ok: true, id: row.id });
}

export async function DELETE(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as { kind?: unknown; id?: unknown; archive?: unknown } | null;
  if (!body || typeof body.id !== "string" || (body.kind !== "passage" && body.kind !== "quiz")) return Response.json({ error: "A content ID is required." }, { status: 400 });
  const kind = body.kind;
  let snapshot: unknown = null;
  if (kind === "passage") {
    const { data } = await auth.admin.from("reader_passages").select("id,title,sequence,difficulty_editorial,lines,reference_text,word_count_whitespace,status,publish_at,unpublish_at").eq("id", body.id).maybeSingle();
    snapshot = data;
  } else {
    const { data: quiz } = await auth.admin.from("admin_quizzes").select("id,title_en,title_hi,status,publish_at,unpublish_at").eq("id", body.id).maybeSingle();
    const { data: questions } = await auth.admin.from("admin_quiz_questions").select("id,question_en,question_hi,options,correct_index,position").eq("quiz_id", body.id).order("position");
    snapshot = quiz ? { quiz, questions: questions ?? [] } : null;
  }
  const table = kind === "quiz" ? "admin_quizzes" : "reader_passages";
  const query = body.archive === true
    ? auth.admin.from(table).update({ status: "archived", updated_at: new Date().toISOString() }).eq("id", body.id)
    : auth.admin.from(table).delete().eq("id", body.id);
  const { error } = await query;
  if (error) return Response.json({ error: error.message }, { status: 500 });
  await recordContentChange(auth.admin, { kind, contentId: body.id, action: body.archive === true ? "archive" : "delete", actor: auth.actor, snapshot });
  return Response.json({ ok: true });
}
