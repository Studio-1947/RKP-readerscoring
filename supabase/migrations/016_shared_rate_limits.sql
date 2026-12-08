create table if not exists public.rate_limit_events (
  scope text not null,
  subject text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limit_events_lookup_idx on public.rate_limit_events(scope, subject, created_at desc);
alter table public.rate_limit_events enable row level security;

create or replace function public.consume_rate_limit(p_scope text, p_subject text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare event_count integer;
begin
  delete from public.rate_limit_events where created_at < now() - interval '2 days';
  perform pg_advisory_xact_lock(hashtext(p_scope || ':' || p_subject));
  select count(*) into event_count from public.rate_limit_events
    where scope = p_scope and subject = p_subject and created_at > now() - make_interval(secs => p_window_seconds);
  if event_count >= p_limit then return false; end if;
  insert into public.rate_limit_events(scope, subject) values (p_scope, p_subject);
  return true;
end;
$$;
revoke all on table public.rate_limit_events from public;
revoke all on function public.consume_rate_limit(text, text, integer, integer) from public;
