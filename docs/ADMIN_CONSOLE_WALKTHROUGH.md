# Admin console walkthrough

This document describes the admin-console work completed against `TODO.md`:
what changed, where it lives, how the behavior works, how it was verified, and
what remains.

Status: 13 of 16 checklist items complete. All code passes `npm run check`.

## Deployment order

Apply the new migrations **before** deploying the code, because the admin and
reader queries select columns these migrations add:

1. `017_active_quiz.sql` — `admin_quizzes.is_active`, single-active index, backfill
2. `018_moderation_flag_workflow.sql` — `moderation_flags.assigned_to`, `moderation_flag_events`
3. `019_content_history.sql` — `content_revisions`, `content_audit_events`
4. `020_scheduled_content.sql` — `publish_at` / `unpublish_at` on passages and quizzes
5. `021_reader_suspensions.sql` — `reader_suspensions`
6. `022_admin_settings.sql` — `admin_settings`

All new tables enable RLS with no policies, matching the existing service-role
convention: they are reachable only through `requireAdmin()` routes.

All migrations through `022` are applied to the linked production project
(`nsrrpbunutmjfmwgnlri`); `supabase migration list --remote` shows local and
remote in sync for `001`–`022`.

## Content operations

### Passage and quiz management

`app/api/admin/content` supports create, list/detail, update, archive, delete,
and active-quiz selection for both content types. Shared shaping and validation
live in `lib/server/content-records.ts` so the API, preview, restore, and tests
use identical rules.

### Active quiz

`admin_quizzes.is_active` marks the quiz the reader app should serve.
`PATCH /api/admin/content` with `{ kind: "quiz-active", id, active }` clears the
previous active row and sets the new one; only published quizzes can be
activated. `GET /api/content/quiz` prefers the active live quiz and falls back to
the most recently updated published one.

### Scheduled publishing

Passages and quizzes carry `publish_at` / `unpublish_at`. Windows are evaluated
at read time (`isScheduledLive`), so no background job is required:

- `GET /api/content/passages` filters out content outside its window.
- `GET /api/content/quiz` only considers live quizzes.
- Reading and quiz attempt routes reject submissions for content outside its window.
- Null timestamps mean "always live", preserving existing behavior.

A published row whose `publish_at` is still in the future appears in the admin
lists with a "scheduled" badge; a closed window shows "window closed".

### Bulk import

`POST /api/admin/content/preview` validates each row without writing. Passages
report per-row errors and duplicates (against the database and within the
upload, by ID and title); quizzes report per-question errors and duplicate
question text.

Imports accept `duplicatePolicy`:

- `overwrite` (passages) — a matching title reuses the existing row ID, so the
  upsert replaces it.
- `skip` — duplicates are dropped and reported as `skipped`.
- `error` — any duplicate rejects the whole import.

The importer UI shows the preview table, a duplicate-policy select, and a
"Download problem rows (CSV)" export of invalid or duplicate rows.

### Version history and audit

Every content change writes to `content_revisions` and `content_audit_events`
through `lib/server/content-history.ts`:

- create, update, publish, archive, delete, restore, activate, deactivate
- actor is the admin email (environment session) or the Supabase user
  email/ID (bearer session)
- archive and delete store the **pre-change** snapshot so the content can be
  restored; restore itself stores a new revision

`GET /api/admin/content/history?kind=passage|quiz&id=` returns the 50 most
recent revisions and 100 most recent audit events. `POST
/api/admin/content/restore` restores a revision after checking that it belongs
to the requested content, then recreates or updates the row (including its
schedule).

The passage and quiz editors expose "History & audit" with per-version Restore.

## Moderation and administration

### Flags

`moderation_flags` now has an `assigned_to` text field, and
`moderation_flag_events` stores each transition. `PATCH /api/admin/flags`
accepts `{ id, status?, note?, assignedTo? }`:

- statuses: `open`, `reviewed`, `cleared`, `actioned`
- clearing/actioning sets `resolved_at`; reopening clears it
- a note is copied to `notes` and recorded on the event
- the review tab edits status, assignee, and notes and renders the history

### Reader suspension and bans

`PATCH /api/admin/readers` takes `{ readerId, action, reason, days? }`:

- `suspend` — Supabase `ban_duration` of `days * 24h` (1–365, default 7) and an
  expiry timestamp
- `ban` — `ban_duration` of `876000h`
- `reinstate` — `ban_duration: "none"`

Each action writes a `reader_suspensions` row with actor and reason. The reader
directory shows Active / Suspended-until / Banned and offers the matching
actions (reason is prompted).

### Configurable risk thresholds and quiz signals

`admin_settings` stores a `risk_thresholds` JSON value, read through
`lib/server/admin-settings.ts` and editable from the review tab:

| Setting | Default | Range |
| --- | --- | --- |
| `readingWpm` | 280 | 50–1000 |
| `readingScore` | 98 | 50–100 |
| `readingMinSeconds` | 8 | 1–600 |
| `quizRepeatCount` | 3 | 2–20 |
| `quizRepeatMinutes` | 10 | 1–1440 |

`GET /api/admin/settings` returns the merged settings and defaults; `PATCH`
normalizes and upserts them. The overview computes reading signals from these
values and adds a "Repeated quiz attempts in a short window" signal per reader.

### Pagination and search

`GET /api/admin/overview?section=readers|reading|quiz|flags|passages|quizzes&q=&page=&pageSize=`
returns `{ items, total, page, pageSize }`. Page size is clamped to 5–100
(default 10). Search and range happen in the database for attempts, flags,
passages, and quizzes. Readers are filtered and paged in memory because the
admin API can only list auth users 1000 at a time; that is the one scaling
limit to revisit.

## Reliability and quality

### Document parse and bearer sessions

The admin request helper in `components/admin-console.tsx` is a stable
`useAdminRequest` hook that attaches the Supabase bearer token and omits the
JSON content type for `FormData`. Document parsing now works for both cookie
admins and bearer-token admins.

### Tests

`tests/admin-content.test.mjs` loads the real route handlers and runs them
against a fake, chainable Supabase client (`tests/admin-route-harness.mjs`) that
records queries:

- authorization on every admin route
- passage/quiz create, update, archive, and restore
- active-quiz rules
- bulk-import duplicate policies
- pagination clamping, search, and range arguments
- flag transitions, including invalid statuses
- reader suspend/ban/reinstate durations
- risk-setting defaults, clamping, and validation
- schedule window helpers and schedule validation

Total suite: 38 tests.

## Verification

`npm run check` runs ESLint, the full test suite, and a production build. It
passes on this branch.

Known limits:

- The tests use a fake Supabase client; they do not hit a live database.
- The admin UI has not been exercised in a browser.
- Lazy schedule evaluation means a window opens/closes on the next read, not as
  a discrete event.
- Supabase bans prevent new sign-ins, but an already-issued access token remains
  valid until it expires; the attempt routes do not re-check suspensions.
- The history recorder is best-effort: a failed revision/audit insert logs and
  does not roll back the content write.

## Remaining checklist items

- Role-based permissions: content editor, moderator, analyst, super-admin.
- A complete admin activity audit log and managed identity/MFA to replace the
  shared `ADMIN_EMAIL` / `ADMIN_PASSWORD` credentials.
- Explicit passage/quiz fallback behavior when dynamic content is unavailable
  (passages currently fall back to the bundled JSON; the quiz endpoint returns
  `null`).
