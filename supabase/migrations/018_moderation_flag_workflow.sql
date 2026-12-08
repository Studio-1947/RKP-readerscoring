-- Moderation workflow: assignee, notes and a status transition history.
alter table public.moderation_flags add column if not exists assigned_to text;

create table if not exists public.moderation_flag_events (
  id uuid primary key default gen_random_uuid(),
  flag_id uuid not null references public.moderation_flags(id) on delete cascade,
  actor text,
  from_status text check (from_status is null or from_status in ('open', 'reviewed', 'cleared', 'actioned')),
  to_status text check (to_status is null or to_status in ('open', 'reviewed', 'cleared', 'actioned')),
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now()
);

create index if not exists moderation_flag_events_flag_idx
  on public.moderation_flag_events(flag_id, created_at desc);

alter table public.moderation_flag_events enable row level security;
comment on table public.moderation_flag_events is
  'Service-role only. RLS enabled with no policies by design — read/written exclusively via /api/admin/* routes using requireAdmin(), never directly from the browser client.';
