# Architecture and module map

## Application layers

| Area | Primary locations | Responsibility |
| --- | --- | --- |
| UI | `app/`, `components/` | Reader practice, authentication, profile, quiz, and admin screens. |
| Public API | `app/api/content`, `app/api/openapi.json` | Published passages and quiz questions without quiz answer keys. |
| Reader API | `app/api/attempts`, `app/api/profile`, `app/api/reader` | Authenticated profile and scoring persistence. |
| Admin API | `app/api/admin` | Content administration, moderation, and overview. |
| Security | `lib/server/security.ts`, `lib/server/admin.ts`, `proxy.ts` | CORS, request limits, proof signing, and admin authorization. |
| Data | `lib/server/supabase.ts`, `supabase/migrations/` | Service-role access and database schema/RLS. |
| Integrations | `app/api/transcribe`, `app/api/auth`, `lib/server/auth-bridge.ts` | Speechmatics transcription and Rajkamal authentication bridge. |

## Feature flows

1. Reading: browser records audio -> `/api/transcribe` -> signed transcription proof -> `/api/attempts/reading` -> server score -> Supabase.
2. Quiz: browser fetches question text/options -> reader submits eight answers -> `/api/attempts/quiz` scores server-side -> Supabase.
3. Profile: Supabase session bearer token -> `/api/profile` -> `reader_profiles`.
4. Admin: admin cookie or authorized Supabase user -> `/api/admin/*` -> service-role database operations.

## Rules for contributors and agents

- Never expose service-role secrets, answer keys, or real `.env` values.
- Put new database changes in the next numbered migration; retain RLS intent in the migration.
- Add API and security tests whenever a route changes.
- Keep OpenAPI documentation in `lib/swagger-spec.ts` synchronized with route contracts.
- Treat `lib/server/auth-bridge.ts` and `lib/server/security.ts` as security-sensitive code requiring review.

## Known architecture follow-ups

- Replace password replication in the Rajkamal-to-Supabase bridge with a signed identity exchange.
- Store one-time transcription-proof nonces durably and bind them to the reader and passage.
- Move application rate limiting to a shared Redis/KV/CDN control.
