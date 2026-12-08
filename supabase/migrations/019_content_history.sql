-- Content version history, rollback and publish audit trail.
create table if not exists public.content_revisions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('passage', 'quiz')),
  content_id text not null,
  action text not null check (action in ('create', 'update', 'publish', 'archive', 'delete', 'restore', 'activate', 'deactivate')),
  actor text,
  snapshot jsonb check (snapshot is null or jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists content_revisions_content_idx
  on public.content_revisions(kind, content_id, created_at desc);

create table if not exists public.content_audit_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('passage', 'quiz')),
  content_id text not null,
  action text not null check (action in ('create', 'update', 'publish', 'archive', 'delete', 'restore', 'activate', 'deactivate')),
  actor text,
  details jsonb,
  created_at timestamptz not null default now()
);

create index if not exists content_audit_events_content_idx
  on public.content_audit_events(kind, content_id, created_at desc);

alter table public.content_revisions enable row level security;
alter table public.content_audit_events enable row level security;
comment on table public.content_revisions is
  'Service-role only. RLS enabled with no policies by design — read via /api/admin/content/history and written via /api/admin/content*, never directly from the browser client.';
comment on table public.content_audit_events is
  'Service-role only. RLS enabled with no policies by design — the admin content audit trail for create, publish, archive, delete, restore and active-quiz changes.';
