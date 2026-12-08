import { requireAdmin } from "@/lib/server/admin";
import { defaultRiskSettings, loadRiskSettings, normalizeRiskSettings } from "@/lib/server/admin-settings";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  return Response.json({ settings: await loadRiskSettings(auth.admin), defaults: defaultRiskSettings });
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const settings = normalizeRiskSettings(body);
  if (!settings) return Response.json({ error: "Thresholds must be valid numbers within their ranges." }, { status: 400 });
  const { error } = await auth.admin.from("admin_settings").upsert({ key: "risk_thresholds", value: settings, updated_by: auth.actor, updated_at: new Date().toISOString() });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true, settings });
}
