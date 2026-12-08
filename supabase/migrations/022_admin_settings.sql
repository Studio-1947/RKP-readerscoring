-- Configurable admin settings. The risk thresholds are stored as one JSON value
-- so new signals can be added without a migration.
create table if not exists public.admin_settings (
  key text primary key,
  value jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.admin_settings enable row level security;
comment on table public.admin_settings is
  'Service-role only. RLS enabled with no policies by design — read/written exclusively via /api/admin/settings using requireAdmin(), never directly from the browser client.';
