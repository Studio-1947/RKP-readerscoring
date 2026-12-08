import type { SupabaseClient } from "@supabase/supabase-js";

export type ContentKind = "passage" | "quiz";
export type ContentAction = "create" | "update" | "publish" | "archive" | "delete" | "restore" | "activate" | "deactivate";

// Revision/audit failures must not undo a content write that already succeeded,
// so this records best-effort and logs instead of throwing.
export async function recordContentChange(admin: SupabaseClient, change: { kind: ContentKind; contentId: string; action: ContentAction; actor?: string | null; snapshot?: unknown }) {
  const { error: revisionError } = await admin.from("content_revisions").insert({ kind: change.kind, content_id: change.contentId, action: change.action, actor: change.actor ?? null, snapshot: change.snapshot ?? null });
  if (revisionError) console.error("content history: revision insert failed", revisionError.message);
  const { error: auditError } = await admin.from("content_audit_events").insert({ kind: change.kind, content_id: change.contentId, action: change.action, actor: change.actor ?? null, details: { action: change.action } });
  if (auditError) console.error("content history: audit insert failed", auditError.message);
}

export async function recordBulkContentChange(admin: SupabaseClient, change: { kind: ContentKind; action: ContentAction; actor?: string | null; snapshots: Array<{ id: string; snapshot: unknown }> }) {
  if (change.snapshots.length) {
    const { error } = await admin.from("content_revisions").insert(change.snapshots.map((item) => ({ kind: change.kind, content_id: item.id, action: change.action, actor: change.actor ?? null, snapshot: item.snapshot })));
    if (error) console.error("content history: bulk revision insert failed", error.message);
  }
  const { error: auditError } = await admin.from("content_audit_events").insert({ kind: change.kind, content_id: "bulk", action: change.action, actor: change.actor ?? null, details: { imported: change.snapshots.length } });
  if (auditError) console.error("content history: bulk audit insert failed", auditError.message);
}
