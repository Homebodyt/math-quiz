-- 문제 난이도(별 개수, 1~5) + 교사 대시보드에서 '★ N개까지'만으로 정답률 계산 (여러 번 실행해도 안전)
-- 처음 넣을 때만 기존 문제를 배점으로 채움: 2점 → ★1, 3점 → ★2, 4점 → ★3, 배점 없는 학습지 문제는 ★1('생각 …'은 ★2)
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'problems' and column_name = 'difficulty') then
    alter table public.problems add column difficulty smallint not null default 2 check (difficulty between 1 and 5);
    update public.problems set difficulty = case
      when body ~ '2점\]\s*$' then 1
      when body ~ '3점\]\s*$' then 2
      when body ~ '4점\]\s*$' then 3
      when label like '생각%' then 2
      else 1 end;
  end if;
end $$;

-- 교사 분석용 뷰: 맨 끝에 difficulty 추가 (기존 열 순서 유지)
create or replace view public.response_view with (security_invoker = true) as
select r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at,
       r.problem_id, p.category, r.given, r.is_correct, r.seconds, p.difficulty
from public.responses r
join public.attempts a on a.id = r.attempt_id
join public.problems p on p.id = r.problem_id;
grant select on public.response_view to authenticated;

-- 요약: (학습지 · 학생 · 유형 · 난이도)마다 한 줄, rows 맨 끝(10번째)에 난이도
create or replace function public.dash_summary(p_latest boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  with a as (
    select id, set_id, student_no, student_name, created_at,
           row_number() over (partition by set_id, student_no order by created_at desc) as rn
    from attempts
  ), f as (
    select * from a where not p_latest or rn = 1
  ), x as (
    select r.problem_id, r.is_correct, r.seconds, f.set_id, f.student_no, f.student_name, f.created_at
    from f join responses r on r.attempt_id = f.id
  ), g as (
    select x.set_id, x.student_no, p.category, p.difficulty,
           (array_agg(x.student_name order by x.created_at desc))[1] as nm,
           count(*) filter (where x.is_correct) as ok, count(*) as n,
           coalesce(sum(x.seconds), 0) as sec, count(x.seconds) as secn, max(x.created_at) as last_at
    from x join problems p on p.id = x.problem_id
    group by x.set_id, x.student_no, p.category, p.difficulty
  ), it as (
    select problem_id, count(*) filter (where is_correct) as ok, count(*) as n from x group by problem_id
  )
  select jsonb_build_object(
    'rows',  (select coalesce(jsonb_agg(jsonb_build_array(set_id, student_no, nm, category, ok, n, sec, secn, last_at, difficulty)), '[]'::jsonb) from g),
    'items', (select coalesce(jsonb_agg(jsonb_build_array(problem_id, ok, n)), '[]'::jsonb) from it))
    into v;
  return v;
end $$;
revoke all on function public.dash_summary(boolean) from public, anon;
grant execute on function public.dash_summary(boolean) to authenticated;
