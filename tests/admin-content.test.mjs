import assert from "node:assert/strict";
import test from "node:test";
import { callMatching, createFakeAdmin, loadModule, loadRecords, loadRoute, op } from "./admin-route-harness.mjs";

globalThis.__records = await loadRecords();
globalThis.__settings = await loadModule("../lib/server/admin-settings.ts");
const history = [];
globalThis.__history = {
  recordContentChange: async (_admin, change) => { history.push(change); },
  recordBulkContentChange: async (_admin, change) => { history.push(change); },
};

const content = await loadRoute("../app/api/admin/content/route.ts");
const flags = await loadRoute("../app/api/admin/flags/route.ts");
const overview = await loadRoute("../app/api/admin/overview/route.ts");
const restoreRoute = await loadRoute("../app/api/admin/content/restore/route.ts");
const readersRoute = await loadRoute("../app/api/admin/readers/route.ts");
const settingsRoute = await loadRoute("../app/api/admin/settings/route.ts");

const asAdmin = (handler) => {
  const fake = createFakeAdmin(handler);
  globalThis.__requireAdmin = async () => ({ admin: fake.admin, userId: null, actor: "admin@test" });
  return fake;
};
const asAnonymous = () => { globalThis.__requireAdmin = async () => null; };
const request = (body, method = "POST") => new Request("http://localhost/api/admin/content", { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const get = (url) => new Request(url);

test("every admin route rejects anonymous callers", async () => {
  asAnonymous(); history.length = 0;
  for (const response of [
    await content.GET(get("http://localhost/api/admin/content")),
    await content.POST(request({ kind: "passage" })),
    await content.PATCH(request({ kind: "passage", id: "p1" }, "PATCH")),
    await content.DELETE(request({ kind: "passage", id: "p1" }, "DELETE")),
    await flags.POST(request({ readerId: "r1", reason: "x" })),
    await flags.PATCH(request({ id: "f1" }, "PATCH")),
    await overview.GET(get("http://localhost/api/admin/overview?section=reading")),
  ]) assert.equal(response.status, 403);
  assert.equal(history.length, 0);
});

test("creates a passage and records a publish revision", async () => {
  const fake = asAdmin(); history.length = 0;
  const response = await content.POST(request({ kind: "passage", title: "Rain", referenceText: "First line\nSecond line", status: "published" }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  const upsert = callMatching(fake.calls, "reader_passages", "upsert");
  const row = op(upsert, "upsert").args[0];
  assert.equal(row.title, "Rain");
  assert.deepEqual(row.lines, ["First line", "Second line"]);
  assert.equal(row.status, "published");
  assert.equal(history.at(-1).action, "publish");
  assert.equal(history.at(-1).actor, "admin@test");
});

test("rejects a passage with no text before touching the database", async () => {
  const fake = asAdmin(); history.length = 0;
  const response = await content.POST(request({ kind: "passage", title: "Only a title" }));
  assert.equal(response.status, 400);
  assert.equal(op(callMatching(fake.calls, "reader_passages", "upsert") ?? { ops: [] }, "upsert"), undefined);
  assert.equal(history.length, 0);
});

test("updates a passage by id", async () => {
  const fake = asAdmin(); history.length = 0;
  const response = await content.PATCH(request({ kind: "passage", id: "p-1", title: "Rain v2", referenceText: "line", status: "draft" }, "PATCH"));
  assert.equal(response.status, 200);
  const update = callMatching(fake.calls, "reader_passages", "update");
  assert.equal(op(update, "update").args[0].status, "draft");
  assert.deepEqual(op(update, "eq").args, ["id", "p-1"]);
  assert.equal(history.at(-1).action, "update");
});

test("archiving keeps the pre-archive snapshot for rollback", async () => {
  const snapshot = { id: "p-1", title: "Old", reference_text: "line", lines: ["line"], sequence: 1, difficulty_editorial: "Standard", word_count_whitespace: 1, status: "published" };
  const fake = asAdmin((call) => call.table === "reader_passages" && op(call, "select") ? { data: snapshot, error: null } : { data: null, error: null });
  history.length = 0;
  const response = await content.DELETE(request({ kind: "passage", id: "p-1", archive: true }, "DELETE"));
  assert.equal(response.status, 200);
  const update = callMatching(fake.calls, "reader_passages", "update");
  assert.equal(op(update, "update").args[0].status, "archived");
  assert.equal(history.at(-1).action, "archive");
  assert.equal(history.at(-1).snapshot.status, "published");
});

test("saves a quiz by replacing its questions", async () => {
  const fake = asAdmin(); history.length = 0;
  const response = await content.PATCH(request({ kind: "quiz", id: "q1", titleEn: "Quiz", status: "published", questions: [{ questionEn: "Q1", options: ["a", "b"], correctIndex: 0 }] }, "PATCH"));
  assert.equal(response.status, 200);
  assert.ok(callMatching(fake.calls, "admin_quiz_questions", "delete"));
  const insert = callMatching(fake.calls, "admin_quiz_questions", "insert");
  assert.equal(op(insert, "insert").args[0][0].id, "q1-1");
  assert.equal(history.at(-1).action, "publish");
  assert.equal(history.at(-1).snapshot.questions.length, 1);
});

test("activates a published quiz and clears the previous active row", async () => {
  const fake = asAdmin((call) => call.table === "admin_quizzes" && op(call, "select") ? { data: { id: "q1", status: "published" }, error: null } : { data: null, error: null });
  history.length = 0;
  const response = await content.PATCH(request({ kind: "quiz-active", id: "q1", active: true }, "PATCH"));
  assert.equal(response.status, 200);
  const updates = fake.calls.filter((call) => call.table === "admin_quizzes" && op(call, "update"));
  assert.equal(updates.length, 2);
  assert.equal(op(updates[0], "update").args[0].is_active, false);
  assert.deepEqual(op(updates[0], "eq").args, ["is_active", true]);
  assert.equal(op(updates[1], "update").args[0].is_active, true);
  assert.equal(history.at(-1).action, "activate");
});

test("refuses to activate an unpublished quiz", async () => {
  asAdmin((call) => call.table === "admin_quizzes" && op(call, "select") ? { data: { id: "q1", status: "draft" }, error: null } : { data: null, error: null });
  const response = await content.PATCH(request({ kind: "quiz-active", id: "q1", active: true }, "PATCH"));
  assert.equal(response.status, 400);
});

test("bulk passages accepts a plain JSON array", async () => {
  const fake = asAdmin((call) => call.table === "reader_passages" && op(call, "select") ? { data: [], error: null } : { data: null, error: null });
  history.length = 0;
  const response = await content.POST(request({ kind: "bulk-passages", data: [{ title: "A", referenceText: "a" }, { title: "B", referenceText: "b" }], status: "draft", duplicatePolicy: "error" }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.imported, 2);
  assert.equal(op(callMatching(fake.calls, "reader_passages", "upsert"), "upsert").args[0].length, 2);
  assert.equal(history.at(-1).snapshots.length, 2);
});

test("bulk passages skips existing titles when asked", async () => {
  const fake = asAdmin((call) => call.table === "reader_passages" && op(call, "select")
    ? { data: op(call, "in")?.args[0] === "title" ? [{ id: "old-1", title: "A" }] : [], error: null }
    : { data: null, error: null });
  const response = await content.POST(request({ kind: "bulk-passages", data: [{ title: "A", referenceText: "a" }, { title: "B", referenceText: "b" }], status: "draft", duplicatePolicy: "skip" }));
  const body = await response.json();
  assert.equal(body.imported, 1);
  assert.equal(body.skipped, 1);
  const rows = op(callMatching(fake.calls, "reader_passages", "upsert"), "upsert").args[0];
  assert.deepEqual(rows.map((row) => row.title), ["B"]);
});

test("bulk passages overwrites a matching title by reusing its id", async () => {
  const fake = asAdmin((call) => call.table === "reader_passages" && op(call, "select")
    ? { data: op(call, "in")?.args[0] === "title" ? [{ id: "old-1", title: "A" }] : [], error: null }
    : { data: null, error: null });
  const response = await content.POST(request({ kind: "bulk-passages", data: [{ title: "A", referenceText: "a" }, { title: "B", referenceText: "b" }], status: "draft", duplicatePolicy: "overwrite" }));
  assert.equal(response.status, 200);
  const rows = op(callMatching(fake.calls, "reader_passages", "upsert"), "upsert").args[0];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "old-1");
});

test("bulk passages stops on duplicates under the error policy", async () => {
  const fake = asAdmin((call) => call.table === "reader_passages" && op(call, "select")
    ? { data: op(call, "in")?.args[0] === "title" ? [{ id: "old-1", title: "A" }] : [], error: null }
    : { data: null, error: null });
  const response = await content.POST(request({ kind: "bulk-passages", data: [{ title: "A", referenceText: "a" }], duplicatePolicy: "error" }));
  assert.equal(response.status, 400);
  assert.equal(callMatching(fake.calls, "reader_passages", "upsert"), undefined);
});

test("bulk quiz can skip duplicate questions", async () => {
  const fake = asAdmin((call) => call.table === "admin_quiz_questions" && op(call, "select") ? { data: [{ question_hi: "Q1" }], error: null } : { data: null, error: null });
  const response = await content.POST(request({ kind: "bulk-quiz", status: "draft", duplicatePolicy: "skip", data: { titleEn: "Quiz", questions: [{ questionEn: "Q1", options: ["a", "b"], correctIndex: 0 }, { questionEn: "Q2", options: ["a", "b"], correctIndex: 1 }] } }));
  assert.equal(response.status, 200);
  const inserted = op(callMatching(fake.calls, "admin_quiz_questions", "insert"), "insert").args[0];
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].question_en, "Q2");
});

test("paginated section returns counts and applies search plus range", async () => {
  const fake = asAdmin((call) => call.table === "reading_attempts" && op(call, "select")
    ? { data: [{ reader_id: "r1", created_at: "2026-01-01", passage_title: "Rain", words_per_minute: 120, total_score: 70, duration_seconds: 40 }], count: 7, error: null }
    : { data: null, error: null });
  const response = await overview.GET(get("http://localhost/api/admin/overview?section=reading&q=rain&page=2&pageSize=5"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.total, 7);
  assert.equal(body.page, 2);
  assert.equal(body.pageSize, 5);
  assert.equal(body.items.length, 1);
  const call = callMatching(fake.calls, "reading_attempts", "select");
  assert.deepEqual(op(call, "ilike").args, ["passage_title", "%rain%"]);
  assert.deepEqual(op(call, "range").args, [5, 9]);
});

test("pagination clamps page and page size", async () => {
  const fake = asAdmin((call) => call.table === "moderation_flags" && op(call, "select") ? { data: [], count: 0, error: null } : { data: null, error: null });
  const response = await overview.GET(get("http://localhost/api/admin/overview?section=flags&page=0&pageSize=1000"));
  const body = await response.json();
  assert.equal(body.page, 1);
  assert.equal(body.pageSize, 100);
  assert.deepEqual(op(callMatching(fake.calls, "moderation_flags", "select"), "range").args, [0, 99]);
});

test("flag update records a transition and resolution time", async () => {
  const fake = asAdmin((call) => call.table === "moderation_flags" && op(call, "select") ? { data: { id: "f1", status: "open", assigned_to: null }, error: null } : { data: null, error: null });
  const response = await flags.PATCH(request({ id: "f1", status: "cleared", note: "Confirmed", assignedTo: "mod@test" }, "PATCH"));
  assert.equal(response.status, 200);
  const update = callMatching(fake.calls, "moderation_flags", "update");
  assert.equal(op(update, "update").args[0].status, "cleared");
  assert.equal(op(update, "update").args[0].assigned_to, "mod@test");
  assert.equal(op(update, "update").args[0].notes, "Confirmed");
  assert.equal(typeof op(update, "update").args[0].resolved_at, "string");
  const event = op(callMatching(fake.calls, "moderation_flag_events", "insert"), "insert").args[0];
  assert.equal(event.from_status, "open");
  assert.equal(event.to_status, "cleared");
  assert.equal(event.actor, "admin@test");
  assert.equal(event.note, "Confirmed");
});

test("flag update rejects unknown statuses", async () => {
  const fake = asAdmin((call) => call.table === "moderation_flags" && op(call, "select") ? { data: { id: "f1", status: "open", assigned_to: null }, error: null } : { data: null, error: null });
  const response = await flags.PATCH(request({ id: "f1", status: "deleted" }, "PATCH"));
  assert.equal(response.status, 400);
  assert.equal(callMatching(fake.calls, "moderation_flags", "update"), undefined);
});

test("restores a passage from a stored revision", async () => {
  const snapshot = { id: "p-1", title: "Old", reference_text: "line", lines: ["line"], sequence: 1, difficulty_editorial: "Standard", word_count_whitespace: 1, status: "published" };
  const fake = asAdmin((call) => call.table === "content_revisions" && op(call, "select") ? { data: { id: "rev1", kind: "passage", content_id: "p-1", snapshot }, error: null } : { data: null, error: null });
  history.length = 0;
  const response = await restoreRoute.POST(request({ kind: "passage", id: "p-1", revisionId: "rev1" }));
  assert.equal(response.status, 200);
  assert.equal(op(callMatching(fake.calls, "reader_passages", "upsert"), "upsert").args[0].status, "published");
  assert.equal(history.at(-1).action, "restore");
});

test("scheduling helpers respect the publish window", () => {
  const { isScheduledLive, scheduleInput } = globalThis.__records;
  const now = Date.parse("2026-06-01T00:00:00Z");
  assert.equal(isScheduledLive({ publish_at: "2026-05-01T00:00:00Z" }, now), true);
  assert.equal(isScheduledLive({ publish_at: "2026-07-01T00:00:00Z" }, now), false);
  assert.equal(isScheduledLive({ unpublish_at: "2026-05-01T00:00:00Z" }, now), false);
  assert.equal(isScheduledLive({ unpublish_at: "2026-07-01T00:00:00Z" }, now), true);
  assert.equal(scheduleInput("2026-07-01T10:00").value, new Date("2026-07-01T10:00").toISOString());
  assert.equal(scheduleInput("not a date").invalid, true);
});

test("passage writes store a schedule and reject an inverted window", async () => {
  const fake = asAdmin();
  const response = await content.POST(request({ kind: "passage", title: "Scheduled", referenceText: "line", status: "published", publishAt: "2026-07-01T10:00:00Z", unpublishAt: "2026-07-02T10:00:00Z" }));
  assert.equal(response.status, 200);
  const row = op(callMatching(fake.calls, "reader_passages", "upsert"), "upsert").args[0];
  assert.equal(row.publish_at, "2026-07-01T10:00:00.000Z");
  assert.equal(row.unpublish_at, "2026-07-02T10:00:00.000Z");
  const inverted = await content.POST(request({ kind: "passage", title: "Bad", referenceText: "line", publishAt: "2026-07-02T10:00:00Z", unpublishAt: "2026-07-01T10:00:00Z" }));
  assert.equal(inverted.status, 400);
});

test("suspending a reader applies a ban duration and records the reason", async () => {
  const fake = asAdmin();
  const response = await readersRoute.PATCH(request({ readerId: "r1", action: "suspend", reason: "Spam", days: 3 }, "PATCH"));
  assert.equal(response.status, 200);
  assert.equal(fake.calls.find((call) => call.terminal === "updateUserById").options.attributes.ban_duration, "72h");
  const row = op(callMatching(fake.calls, "reader_suspensions", "insert"), "insert").args[0];
  assert.equal(row.action, "suspend");
  assert.equal(row.reason, "Spam");
  assert.equal(row.actor, "admin@test");
  assert.ok(Date.parse(row.expires_at) > Date.now());
});

test("banning and reinstating use permanent and cleared ban durations", async () => {
  const fake = asAdmin();
  await readersRoute.PATCH(request({ readerId: "r1", action: "ban", reason: "Abuse" }, "PATCH"));
  assert.equal(fake.calls.find((call) => call.terminal === "updateUserById").options.attributes.ban_duration, "876000h");
  await readersRoute.PATCH(request({ readerId: "r1", action: "reinstate" }, "PATCH"));
  assert.equal(fake.calls.filter((call) => call.terminal === "updateUserById").at(-1).options.attributes.ban_duration, "none");
});

test("reader actions require a reason and an admin", async () => {
  asAdmin();
  assert.equal((await readersRoute.PATCH(request({ readerId: "r1", action: "ban" }, "PATCH"))).status, 400);
  asAnonymous();
  assert.equal((await readersRoute.PATCH(request({ readerId: "r1", action: "ban", reason: "x" }, "PATCH"))).status, 403);
});

test("risk settings return defaults and clamp saved thresholds", async () => {
  asAdmin((call) => call.table === "admin_settings" && op(call, "select") ? { data: null, error: null } : { data: null, error: null });
  const initial = await settingsRoute.GET(get("http://localhost/api/admin/settings"));
  assert.deepEqual((await initial.json()).settings, globalThis.__settings.defaultRiskSettings);

  const fake = asAdmin();
  const response = await settingsRoute.PATCH(request({ readingWpm: 5000, readingScore: 99, readingMinSeconds: 0, quizRepeatCount: 4, quizRepeatMinutes: 15 }, "PATCH"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.settings.readingWpm, 1000);
  assert.equal(body.settings.readingMinSeconds, 1);
  const row = op(callMatching(fake.calls, "admin_settings", "upsert"), "upsert").args[0];
  assert.equal(row.key, "risk_thresholds");
  assert.equal(row.updated_by, "admin@test");
});

test("risk settings reject non-numeric values", async () => {
  asAdmin();
  assert.equal((await settingsRoute.PATCH(request({ readingWpm: "fast" }, "PATCH"))).status, 400);
});

test("refuses a revision that belongs to other content", async () => {
  asAdmin((call) => call.table === "content_revisions" && op(call, "select") ? { data: { id: "rev1", kind: "quiz", content_id: "other", snapshot: {} }, error: null } : { data: null, error: null });
  const response = await restoreRoute.POST(request({ kind: "passage", id: "p-1", revisionId: "rev1" }));
  assert.equal(response.status, 404);
});
