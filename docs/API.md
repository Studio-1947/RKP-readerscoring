# API contract and security boundaries

## Authentication

Reader write routes require `Authorization: Bearer <Supabase access token>`. Admin routes require an admin session or an authorized Supabase user. Do not add unauthenticated write routes without an explicit security review.

## Quiz contract

- `GET /api/content/quiz` returns only quiz ID, text, options, and ordering. It must not return `correct_index`.
- `POST /api/attempts/quiz` requires exactly eight unique valid answers for a published dynamic quiz.
- The server calculates and stores the score. The client must not contain the question bank’s answer keys.
- The server enforces the daily three-attempt limit for dynamic quizzes using Asia/Kolkata calendar days.

## Reading contract

- `/api/transcribe` accepts approved audio types up to 5 MB and returns a signed proof.
- `/api/attempts/reading` accepts only a valid signed proof and calculates scores on the server.
- Proofs currently expire after ten minutes. Future work must make them single-use and bind them to the reader and passage.

## Operational controls

- `proxy.ts` validates API origins; public OpenAPI routes are the exception.
- `next.config.mjs` defines CSP and transport/security headers.
- In-memory limits are only a backstop. Production must use CDN/WAF and shared rate limits.
- See `DEPLOYMENT.md` for required environment variables and migration prerequisites.
