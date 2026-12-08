import { requireAdmin } from "@/lib/server/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth) return Response.json({ error: "Admin access is required." }, { status: 403 });
  const url = new URL(request.url); const kind = url.searchParams.get("kind"); const id = url.searchParams.get("id");
  if ((kind !== "passage" && kind !== "quiz") || !id) return Response.json({ error: "A content kind and ID are required." }, { status: 400 });
  const [revisions, events] = await Promise.all([
    auth.admin.from("content_revisions").select("id,kind,content_id,action,actor,created_at").eq("kind", kind).eq("content_id", id).order("created_at", { ascending: false }).limit(50),
    auth.admin.from("content_audit_events").select("id,kind,content_id,action,actor,created_at").eq("kind", kind).eq("content_id", id).order("created_at", { ascending: false }).limit(100),
  ]);
  const failure = revisions.error ?? events.error;
  if (failure) return Response.json({ error: failure.message }, { status: 500 });
  return Response.json({ revisions: revisions.data ?? [], events: events.data ?? [] });
}
