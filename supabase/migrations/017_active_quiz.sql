-- Admins explicitly choose which published quiz the reader app serves.
-- Previously the reader endpoint used the most recently updated published quiz.
alter table public.admin_quizzes add column if not exists is_active boolean not null default false;

-- Preserve the previous behaviour for existing data: the most recently updated
-- published quiz becomes the active one.
update public.admin_quizzes
set is_active = true
where id = (
  select id from public.admin_quizzes
  where status = 'published'
  order by updated_at desc
  limit 1
)
and not exists (select 1 from public.admin_quizzes where is_active);

-- At most one quiz may be active at a time.
create unique index if not exists admin_quizzes_single_active_idx
  on public.admin_quizzes (is_active)
  where is_active;
