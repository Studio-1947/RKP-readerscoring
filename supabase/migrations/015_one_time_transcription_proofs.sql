create table if not exists public.transcription_proofs (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references auth.users(id) on delete cascade,
  passage_id text not null, transcript text not null, expires_at timestamptz not null, used_at timestamptz
);
alter table public.transcription_proofs enable row level security;
create or replace function public.consume_transcription_proof(p_id uuid, p_reader_id uuid, p_passage_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  update public.transcription_proofs set used_at = now()
  where id = p_id and reader_id = p_reader_id and passage_id = p_passage_id and used_at is null and expires_at > now()
  returning transcript into result;
  return result;
end;
$$;
revoke all on function public.consume_transcription_proof(uuid, uuid, text) from public;
