-- Reader suspension, ban and reinstatement history. Ban enforcement itself uses
-- Supabase auth ban_duration; this table is the moderation audit trail.
create table if not exists public.reader_suspensions (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('suspend', 'ban', 'reinstate')),
  reason text not null check (char_length(reason) between 1 and 500),
  actor text,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists reader_suspensions_reader_idx
  on public.reader_suspensions(reader_id, created_at desc);

alter table public.reader_suspensions enable row level security;
comment on table public.reader_suspensions is
  'Service-role only. RLS enabled with no policies by design — read/written exclusively via /api/admin/readers using requireAdmin(), never directly from the browser client.';
