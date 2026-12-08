import { requireAdmin } from "@/lib/server/admin";

const actions = ["suspend", "ban", "reinstate"];

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as { readerId?: unknown; action?: unknown; reason?: unknown; days?: unknown } | null;
  if (!body || typeof body.readerId !== "string" || typeof body.action !== "string" || !actions.includes(body.action)) return Response.json({ error: "A reader and a valid action are required." }, { status: 400 });
  const action = body.action as "suspend" | "ban" | "reinstate";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (action !== "reinstate" && !reason) return Response.json({ error: "A reason is required." }, { status: 400 });
  const days = Math.min(365, Math.max(1, Math.floor(Number(body.days) || 7)));
  const expiresAt = action === "suspend" ? new Date(Date.now() + days * 86_400_000).toISOString() : null;
  const banDuration = action === "reinstate" ? "none" : action === "ban" ? "876000h" : `${days * 24}h`;

  const { error } = await auth.admin.auth.admin.updateUserById(body.readerId, { ban_duration: banDuration });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const { error: recordError } = await auth.admin.from("reader_suspensions").insert({ reader_id: body.readerId, action, reason: reason || "Reinstated by an administrator", actor: auth.actor, expires_at: expiresAt });
  if (recordError) return Response.json({ error: recordError.message }, { status: 500 });
  return Response.json({ ok: true, action, expiresAt });
}
