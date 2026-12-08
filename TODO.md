# Admin Console Completion Checklist

This file is the implementation tracker for the admin-console audit. Check an item only after its code and verification are complete.

**Status: 13 of 16 complete.** Content operations are done; moderation and administration are complete except role-based permissions and the full audit log/MFA; reliability is complete except explicit content fallback. Migrations `001`–`022` are applied to the production Supabase project. See `docs/ADMIN_CONSOLE_WALKTHROUGH.md` for the full implementation walkthrough.

## Content operations

- [x] Add server-side passage update, archive, and delete operations. Verified with lint and TypeScript typecheck.
- [x] Add passage list, preview, edit, archive, and delete controls in the admin UI. Verified with `npm run check`.
- [x] Add quiz list, preview, edit, archive, and delete controls. Verified with `npm run check`.
- [x] Let admins select the active published quiz rather than relying on most-recent update time. Uses `admin_quizzes.is_active` (migration `017_active_quiz.sql`); the reader endpoint prefers the active quiz and falls back to the most recently updated published one. Verified with `npm run check`.
- [x] Add content version history, rollback, author attribution, and publish audit events. `content_revisions` and `content_audit_events` (migration `019_content_history.sql`) are written on every create/update/publish/archive/delete/activate, with `GET /api/admin/content/history` and `POST /api/admin/content/restore`; the passage and quiz editors expose version and audit lists with restore. Verified with `npm run check`.
- [x] Add bulk-import preview, per-row validation results, duplicate resolution, and an error export. `POST /api/admin/content/preview` returns per-row validation and duplicate results; imports support overwrite/skip/error duplicate policies, and the UI offers a preview table plus a problem-rows CSV download. Verified with `npm run check`.
- [x] Add scheduled publishing/unpublishing. `publish_at`/`unpublish_at` on passages and quizzes (migration `020_scheduled_content.sql`); read and attempt endpoints serve content only while its window is open, and the admin forms/badges show schedules. Verified with `npm run check`.

## Moderation and administration

- [x] Add flag status transitions, notes, assignee, and resolution history. `PATCH /api/admin/flags` records each change in `moderation_flag_events` (migration `018_moderation_flag_workflow.sql`); the review tab edits status, assignee, and notes and shows the history. Verified with `npm run check`.
- [x] Add reader suspension/ban actions and audit events. `PATCH /api/admin/readers` suspends (with days), bans, or reinstates via Supabase `ban_duration` and records actor, reason, and expiry in `reader_suspensions` (migration `021_reader_suspensions.sql`); the reader directory shows status and actions. Verified with `npm run check`.
- [x] Make suspicious-activity thresholds configurable and add quiz anomaly signals. Thresholds live in `admin_settings` (migration `022_admin_settings.sql`) and are editable from the review tab via `/api/admin/settings`; the overview applies them and adds repeated-quiz-attempt signals. Verified with `npm run check`.
- [x] Add paginated/searchable reader, attempt, flag, passage, and quiz views. `GET /api/admin/overview?section=readers|reading|quiz|flags|passages|quizzes&q=&page=&pageSize=`; all admin lists use the shared search/pager controls. Verified with `npm run check`.
- [ ] Add role-based permissions: content editor, moderator, analyst, super-admin.
- [ ] Add a complete admin activity audit log and replace static shared-admin credentials with managed identity/MFA.

## Reliability and quality

- [ ] Define explicit passage/quiz fallback behavior when dynamic content is unavailable.
- [x] Make the document-parse upload path work for bearer-token admins as well as cookie-session admins. The admin request helper attaches the Supabase bearer token and skips the JSON content type for `FormData` uploads. Verified with `npm run check`.
- [x] Add integration tests for content CRUD, moderation transitions, authorization, and pagination. `tests/admin-content.test.mjs` runs the real route handlers against a fake Supabase client (26 tests) plus the existing suite, for 38 total. Verified with `npm run check`.
