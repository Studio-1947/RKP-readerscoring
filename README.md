# Rajkamal Reader Scoring

Hindi reading practice and quiz application built with Next.js, Supabase, and Speechmatics.

## Documentation map

- [Architecture and module map](docs/ARCHITECTURE.md)
- [API contract and security boundaries](docs/API.md)
- [Deployment runbook](DEPLOYMENT.md)
- [Agent rules](AGENTS.md)

## Local verification

Run `npm run check` before a pull request. Set the values in `.env.example`; never commit a real environment file.

## Important boundaries

The browser must never receive quiz answer keys. API handlers use the Supabase service role only on the server. Apply every SQL migration in `supabase/migrations` in numeric order.
