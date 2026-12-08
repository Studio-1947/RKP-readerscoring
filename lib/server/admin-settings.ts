import type { SupabaseClient } from "@supabase/supabase-js";

export type RiskSettings = {
  readingWpm: number;
  readingScore: number;
  readingMinSeconds: number;
  quizRepeatCount: number;
  quizRepeatMinutes: number;
};

export const defaultRiskSettings: RiskSettings = { readingWpm: 280, readingScore: 98, readingMinSeconds: 8, quizRepeatCount: 3, quizRepeatMinutes: 10 };

const clamp = (value: unknown, min: number, max: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : null;
};

export function normalizeRiskSettings(value: unknown): RiskSettings | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const readingWpm = clamp(source.readingWpm, 50, 1000);
  const readingScore = clamp(source.readingScore, 50, 100);
  const readingMinSeconds = clamp(source.readingMinSeconds, 1, 600);
  const quizRepeatCount = clamp(source.quizRepeatCount, 2, 20);
  const quizRepeatMinutes = clamp(source.quizRepeatMinutes, 1, 1440);
  if (readingWpm === null || readingScore === null || readingMinSeconds === null || quizRepeatCount === null || quizRepeatMinutes === null) return null;
  return { readingWpm, readingScore, readingMinSeconds, quizRepeatCount, quizRepeatMinutes };
}

export async function loadRiskSettings(admin: SupabaseClient): Promise<RiskSettings> {
  const { data } = await admin.from("admin_settings").select("value").eq("key", "risk_thresholds").maybeSingle();
  return normalizeRiskSettings(data?.value) ?? defaultRiskSettings;
}
