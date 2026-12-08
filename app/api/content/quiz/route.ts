import { isScheduledLive } from "@/lib/server/content-records";
import { createAdminClient } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const admin = createAdminClient();
    // Admins choose the active quiz explicitly. Until they do, keep serving the
    // most recently updated published quiz as a fallback. Only quizzes whose
    // schedule window is open are eligible.
    const { data: candidates, error } = await admin.from("admin_quizzes").select("id,title_hi,title_en,is_active,publish_at,unpublish_at").eq("status", "published").order("updated_at", { ascending: false }).limit(50);
    if (error) return Response.json({ quiz: null });
    const live = (candidates ?? []).filter((row) => isScheduledLive(row));
    const quiz = live.find((row) => row.is_active) ?? live[0];
    if (!quiz) return Response.json({ quiz: null });
    // Answer keys are deliberately never sent to the browser. The submission
    // endpoint scores against this server-side data after all answers arrive.
    const { data: questions, error: questionError } = await admin.from("admin_quiz_questions").select("id,question_hi,question_en,options,position").eq("quiz_id", quiz.id).order("position");
    if (questionError || !questions?.length) return Response.json({ quiz: null });
    return Response.json({ quiz: { id: quiz.id, title: { hi: quiz.title_hi, en: quiz.title_en }, questions } });
  } catch { return Response.json({ quiz: null }); }
}
