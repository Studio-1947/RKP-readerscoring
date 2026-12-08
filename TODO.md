# Admin Console Completion Checklist

This file is the implementation tracker for the admin-console audit. Check an item only after its code and verification are complete.

## Content operations

- [x] Add server-side passage update, archive, and delete operations. Verified with lint and TypeScript typecheck.
- [x] Add passage list, preview, edit, archive, and delete controls in the admin UI. Verified with `npm run check`.
- [ ] Add quiz list, preview, edit, archive, and delete controls.
- [ ] Let admins select the active published quiz rather than relying on most-recent update time.
- [ ] Add content version history, rollback, author attribution, and publish audit events.
- [ ] Add bulk-import preview, per-row validation results, duplicate resolution, and an error export.
- [ ] Add scheduled publishing/unpublishing.

## Moderation and administration

- [ ] Add flag status transitions, notes, assignee, and resolution history.
- [ ] Add reader suspension/ban actions and audit events.
- [ ] Make suspicious-activity thresholds configurable and add quiz anomaly signals.
- [ ] Add paginated/searchable reader, attempt, flag, passage, and quiz views.
- [ ] Add role-based permissions: content editor, moderator, analyst, super-admin.
- [ ] Add a complete admin activity audit log and replace static shared-admin credentials with managed identity/MFA.

## Reliability and quality

- [ ] Define explicit passage/quiz fallback behavior when dynamic content is unavailable.
- [ ] Make the document-parse upload path work for bearer-token admins as well as cookie-session admins.
- [ ] Add integration tests for content CRUD, moderation transitions, authorization, and pagination.
