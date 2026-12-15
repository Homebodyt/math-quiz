-- 059: 개념 카드 (2026-12 사용자 요청: 단원 문제집 STEP 1은 처음 공부하는 단계 → 유형이 바뀌는 첫 문제 앞에 그 유형 개념을 간단히)
-- 유형(category)마다 한 장. 문제 유형 이름과 철자까지 같게. 정답과 상관없는 일반 개념이라 학생에게 미리 보여도 됨. 여러 번 실행해도 안전.
create table if not exists public.concepts (
  category text primary key check (length(category) between 1 and 60),
  body text not null check (length(body) between 1 and 2000),
  updated_at timestamptz not null default now()
);
alter table public.concepts enable row level security;
drop policy if exists concepts_teacher_read on public.concepts;
create policy concepts_teacher_read on public.concepts for select to authenticated using (public.is_teacher());
drop policy if exists concepts_owner_all on public.concepts;
create policy concepts_owner_all on public.concepts for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- 학생: 유형 이름 목록을 주면 그 유형들의 개념 (최대 50개)
create or replace function public.get_concepts(p_categories text[])
 returns table(category text, body text)
 language sql stable security definer set search_path to 'public'
as $function$
  select c.category, c.body from concepts c
  where c.category = any ((coalesce(p_categories, '{}'::text[]))[1:50]);
$function$;
grant execute on function public.get_concepts(text[]) to anon, authenticated;
