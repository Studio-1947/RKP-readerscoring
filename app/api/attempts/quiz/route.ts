import { quizId, quizQuestions, quizTitle } from "@/lib/quiz-data";
import { isScheduledLive } from "@/lib/server/content-records";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allowRateLimit } from "@/lib/server/security";
import { requireUser } from "@/lib/server/supabase";

const QUESTIONS_PER_ATTEMPT = 8;
const INDIA_TIME_ZONE = "Asia/Kolkata";

function indiaDay(value: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: INDIA_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

async function hasReachedDailyQuizLimit(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin.from("quiz_attempts").select("created_at").eq("reader_id", userId).gte("created_at", new Date(Date.now() - 36 * 60 * 60 * 1_000).toISOString());
  if (error) return null;
  const today = indiaDay(new Date());
  return (data ?? []).filter((attempt: { created_at: string }) => indiaDay(new Date(attempt.created_at)) === today).length >= 3;
}

export async function POST(request: Request) {
  if (!await allowRateLimit(request, "quiz-save", 30, 60 * 60 * 1_000)) return Response.json({ error: "Too many save requests." }, { status: 429 });
  const auth = await requireUser(request).catch(() => null);
  if (!auth) return Response.json({ error: "A reader session is required." }, { status: 401 });
  const body = await request.json().catch(() => null) as { answers?: unknown; quizId?: unknown } | null;
  if (!body?.answers || typeof body.answers !== "object" || Array.isArray(body.answers)) return Response.json({ error: "Invalid quiz submission." }, { status: 400 });
  const answers = body.answers as Record<string, unknown>;
  if (typeof body.quizId === "string") {
    const dailyLimitReached = await hasReachedDailyQuizLimit(auth.admin, auth.user.id);
    if (dailyLimitReached === null) return Response.json({ error: "Unable to validate quiz attempts." }, { status: 500 });
    if (dailyLimitReached) return Response.json({ error: "The daily quiz limit has been reached." }, { status: 429 });
    const { data: quizRow } = await auth.admin.from("admin_quizzes").select("id,title_hi,publish_at,unpublish_at").eq("id", body.quizId).eq("status", "published").maybeSingle();
    const quiz = quizRow && isScheduledLive(quizRow) ? quizRow : null;
    const ids = Object.keys(answers);
    const { data: questions } = quiz && ids.length ? await auth.admin.from("admin_quiz_questions").select("id,correct_index,options").eq("quiz_id", quiz.id).in("id", ids) : { data: null };
    if (!quiz || !questions || ids.length !== QUESTIONS_PER_ATTEMPT || questions.length !== QUESTIONS_PER_ATTEMPT || questions.some((question) => !Number.isInteger(answers[question.id]) || (answers[question.id] as number) < 0 || (answers[question.id] as number) >= (Array.isArray(question.options) ? question.options.length : 0))) return Response.json({ error: "Submit exactly eight valid answers." }, { status: 400 });
    const correctCount = questions.filter((question) => question.correct_index === answers[question.id]).length;
    const totalScore = Math.round((correctCount / questions.length) * 100);
    const { error } = await auth.admin.from("quiz_attempts").insert({ reader_id: auth.user.id, quiz_id: quiz.id, quiz_title: quiz.title_hi, correct_count: correctCount, total_questions: questions.length, total_score: totalScore });
    if (error) return Response.json({ error: "Unable to save quiz score." }, { status: 500 });
    return Response.json({ correctCount, totalQuestions: questions.length, totalScore, correctQuestionIds: questions.filter((question) => question.correct_index === answers[question.id]).map((question) => question.id) });
  }
  const questions = quizQuestions.filter((question) => Object.hasOwn(answers, question.id));
  if (questions.length !== 8 || questions.some((question) => !Number.isInteger(answers[question.id]) || (answers[question.id] as number) < 0 || (answers[question.id] as number) > 3)) return Response.json({ error: "Invalid quiz submission." }, { status: 400 });
  const correctCount = questions.filter((question) => question.correctIndex === answers[question.id]).length;
  const totalScore = Math.round((correctCount / questions.length) * 100);
  const { error } = await auth.admin.from("quiz_attempts").insert({ reader_id: auth.user.id, quiz_id: quizId, quiz_title: quizTitle.hi, correct_count: correctCount, total_questions: questions.length, total_score: totalScore });
  if (error) return Response.json({ error: "Unable to save quiz score." }, { status: 500 });
  return Response.json({ correctCount, totalQuestions: questions.length, totalScore });
}
