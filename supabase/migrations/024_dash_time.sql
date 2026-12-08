-- 교사 대시보드 평균 풀이 시간에도 '찍은 것' 빼기 (여러 번 실행해도 안전, 023 다음)
-- 023(학생 내 기록)과 같은 기준(사용자 요청):
--   ① 답만 빨리 입력한 응시(그 응시에서 시간이 잡힌 문항이 모두 10초 이하) → 그 응시의 시간은 모두 뺌
--   ② 한 문제를 5초 이하로 낸 답 → 그 문제 시간만 뺌 (대시보드 평균은 틀린 답도 들어가므로 맞고 틀림 상관없이)
-- 정답률 계산은 그대로, 시간 평균에서만 뺌.

create or replace function public.attempt_is_fast(p_attempt uuid)
returns boolean language sql stable set search_path = public as $$
  select count(r.seconds) > 0 and bool_and(r.seconds is null or r.seconds <= public.fast_attempt_secs())
  from responses r where r.attempt_id = p_attempt and not coalesce(r.carried, false)
$$;

-- 맨 끝 열 time_ok: 이 답의 시간을 평균에 넣어도 되나
create or replace view public.response_view with (security_invoker = true) as
select r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at,
       r.problem_id, p.category, r.given, r.is_correct, r.seconds, p.difficulty, r.carried,
       (r.seconds is not null and r.seconds > public.guess_secs() and not public.attempt_is_fast(r.attempt_id)) as time_ok
from public.responses r
join public.attempts a on a.id = r.attempt_id
join public.problems p on p.id = r.problem_id;
grant select on public.response_view to authenticated;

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
  ), fast as (
    select r.attempt_id from responses r
    where not coalesce(r.carried, false)
    group by r.attempt_id
    having count(r.seconds) > 0 and bool_and(r.seconds is null or r.seconds <= public.fast_attempt_secs())
  ), x as (
    select r.problem_id, r.is_correct, f.set_id, f.student_no, f.student_name, f.created_at,
           case when r.seconds > public.guess_secs() and f.id not in (select attempt_id from fast) then r.seconds end as seconds
    from f join responses r on r.attempt_id = f.id
    where p_latest or not r.carried   -- '모든 응시'에서는 옮겨 온 답을 두 번 세지 않음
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
