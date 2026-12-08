import { requireAdmin } from "@/lib/server/admin";

const statuses = ["open", "reviewed", "cleared", "actioned"];

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as { readerId?: unknown; reason?: unknown; source?: unknown } | null;
  if (!body || typeof body.readerId !== "string" || typeof body.reason !== "string" || !body.reason.trim()) return Response.json({ error: "Reader and reason are required." }, { status: 400 });
  const source = body.source === "quiz" || body.source === "manual" ? body.source : "reading";
  const { error } = await auth.admin.from("moderation_flags").insert({ reader_id: body.readerId, reason: body.reason.trim().slice(0, 500), source, ...(auth.userId ? { created_by: auth.userId } : {}) });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const body = await request.json().catch(() => null) as { id?: unknown; status?: unknown; note?: unknown; assignedTo?: unknown } | null;
  if (!body || typeof body.id !== "string") return Response.json({ error: "A flag ID is required." }, { status: 400 });

  const { data: flag, error: readError } = await auth.admin.from("moderation_flags").select("id,status,assigned_to").eq("id", body.id).maybeSingle();
  if (readError) return Response.json({ error: readError.message }, { status: 500 });
  if (!flag) return Response.json({ error: "Flag not found." }, { status: 404 });

  const nextStatus = body.status === undefined ? flag.status : typeof body.status === "string" && statuses.includes(body.status) ? body.status : null;
  if (nextStatus === null) return Response.json({ error: "Unknown flag status." }, { status: 400 });

  const hasAssignee = Object.prototype.hasOwnProperty.call(body, "assignedTo");
  if (hasAssignee && body.assignedTo !== null && typeof body.assignedTo !== "string") return Response.json({ error: "Assignee must be text." }, { status: 400 });
  const assignedTo = hasAssignee ? (typeof body.assignedTo === "string" ? body.assignedTo.trim().slice(0, 160) || null : null) : flag.assigned_to;
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";

  const update: Record<string, unknown> = { status: nextStatus, assigned_to: assignedTo, ...(note ? { notes: note } : {}) };
  if (nextStatus !== flag.status) update.resolved_at = nextStatus === "cleared" || nextStatus === "actioned" ? new Date().toISOString() : null;

  const { error } = await auth.admin.from("moderation_flags").update(update).eq("id", body.id);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  if (nextStatus !== flag.status || note || (hasAssignee && assignedTo !== flag.assigned_to)) {
    const { error: eventError } = await auth.admin.from("moderation_flag_events").insert({ flag_id: body.id, actor: auth.actor, from_status: flag.status, to_status: nextStatus, note: note || null });
    if (eventError) return Response.json({ error: eventError.message }, { status: 500 });
  }
  return Response.json({ ok: true, id: body.id, status: nextStatus, assigned_to: assignedTo });
}
