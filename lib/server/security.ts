import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/server/supabase";

const proofTtlMs = 10 * 60 * 1_000;

function base64Url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

export function issueTranscriptionProof(id: string) {
  const secret = process.env.TRANSCRIPTION_PROOF_SECRET;
  if (!secret) throw new Error("TRANSCRIPTION_PROOF_SECRET is not configured.");
  const payload = base64Url(JSON.stringify({ id, expiresAt: Date.now() + proofTtlMs }));
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyTranscriptionProof(proof: unknown) {
  const secret = process.env.TRANSCRIPTION_PROOF_SECRET;
  if (!secret || typeof proof !== "string") return null;
  const [payload, signature] = proof.split(".");
  if (!payload || !signature) return null;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { id?: unknown; expiresAt?: unknown };
    if (typeof value.id !== "string" || typeof value.expiresAt !== "number" || value.expiresAt < Date.now()) return null;
    return value.id;
  } catch { return null; }
}

export async function allowRateLimit(request: Request, scope: string, limit: number, windowMs: number) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const subject = forwarded || request.headers.get("x-real-ip") || "unknown";
  try {
    const { data, error } = await createAdminClient().rpc("consume_rate_limit", { p_scope: scope, p_subject: subject, p_limit: limit, p_window_seconds: Math.ceil(windowMs / 1000) });
    return !error && data === true;
  } catch { return false; }
}
