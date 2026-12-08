import { requireAdmin } from "@/lib/server/admin";
import { clean, passageIssues, quizRecord, scheduleInput } from "@/lib/server/content-records";
import { recordContentChange } from "@/lib/server/content-history";

const contentStatus = (value: unknown) => value === "published" ? "published" : value === "archived" ? "archived" : "draft";

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as { kind?: unknown; id?: unknown; revisionId?: unknown } | null;
  if (!body || (body.kind !== "passage" && body.kind !== "quiz") || typeof body.id !== "string" || typeof body.revisionId !== "string") return Response.json({ error: "A content kind, content ID, and revision ID are required." }, { status: 400 });

  const { data: revision, error: readError } = await auth.admin.from("content_revisions").select("id,kind,content_id,snapshot").eq("id", body.revisionId).maybeSingle();
  if (readError) return Response.json({ error: readError.message }, { status: 500 });
  if (!revision || revision.kind !== body.kind || revision.content_id !== body.id || !revision.snapshot) return Response.json({ error: "That revision does not belong to this content." }, { status: 404 });
  const snapshot = revision.snapshot as Record<string, unknown>;

  if (body.kind === "passage") {
    const errors = passageIssues(snapshot);
    if (errors.length) return Response.json({ error: `This revision cannot be restored: ${errors[0]}` }, { status: 400 });
    const row = {
      id: body.id,
      title: clean(snapshot.title, 160),
      reference_text: clean(snapshot.reference_text, 12000),
      lines: Array.isArray(snapshot.lines) ? snapshot.lines : [],
      sequence: Number(snapshot.sequence) || 0,
      difficulty_editorial: clean(snapshot.difficulty_editorial, 50) || "Standard",
      word_count_whitespace: Number(snapshot.word_count_whitespace) || 0,
      status: contentStatus(snapshot.status),
      publish_at: scheduleInput(snapshot.publish_at).value,
      unpublish_at: scheduleInput(snapshot.unpublish_at).value,
      updated_at: new Date().toISOString(),
    };
    const { error } = await auth.admin.from("reader_passages").upsert(row);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    await recordContentChange(auth.admin, { kind: "passage", contentId: body.id, action: "restore", actor: auth.actor, snapshot: row });
    return Response.json({ ok: true, id: body.id });
  }

  const quizSnapshot = snapshot.quiz && typeof snapshot.quiz === "object" ? snapshot.quiz as Record<string, unknown> : null;
  if (!quizSnapshot) return Response.json({ error: "That revision has no quiz snapshot." }, { status: 400 });
  const sourceQuestions = Array.isArray(snapshot.questions) ? snapshot.questions as Array<Record<string, unknown>> : [];
  const parsed = quizRecord({ ...quizSnapshot, id: body.id, questions: sourceQuestions.map((question) => ({ questionEn: question.question_en, questionHi: question.question_hi, options: question.options, correctIndex: question.correct_index })) }, quizSnapshot.status);
  if (!parsed) return Response.json({ error: "That revision cannot be restored as a valid quiz." }, { status: 400 });
  parsed.quiz.status = contentStatus(quizSnapshot.status);

  const { error: quizError } = await auth.admin.from("admin_quizzes").upsert({ ...parsed.quiz, updated_at: new Date().toISOString() });
  if (quizError) return Response.json({ error: quizError.message }, { status: 500 });
  const { error: deleteError } = await auth.admin.from("admin_quiz_questions").delete().eq("quiz_id", body.id);
  if (deleteError) return Response.json({ error: deleteError.message }, { status: 500 });
  const questions = parsed.questions.map((question, position) => ({ ...question, id: `${body.id}-${position + 1}`, quiz_id: body.id }));
  const { error: questionError } = await auth.admin.from("admin_quiz_questions").insert(questions);
  if (questionError) return Response.json({ error: questionError.message }, { status: 500 });
  await recordContentChange(auth.admin, { kind: "quiz", contentId: body.id, action: "restore", actor: auth.actor, snapshot: { quiz: parsed.quiz, questions } });
  return Response.json({ ok: true, id: body.id });
}
