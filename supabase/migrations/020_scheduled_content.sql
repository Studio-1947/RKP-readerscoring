-- Content is served only while its schedule window is open. Evaluation happens
-- in the read endpoints, so no background job is required to publish.
alter table public.reader_passages add column if not exists publish_at timestamptz;
alter table public.reader_passages add column if not exists unpublish_at timestamptz;
alter table public.admin_quizzes add column if not exists publish_at timestamptz;
alter table public.admin_quizzes add column if not exists unpublish_at timestamptz;

create index if not exists reader_passages_publish_at_idx
  on public.reader_passages(publish_at) where publish_at is not null;
create index if not exists admin_quizzes_publish_at_idx
  on public.admin_quizzes(publish_at) where publish_at is not null;
