-- 교사 대시보드: 모든 풀이 기록 대신 서버에서 미리 합친 결과만 내려줌 (여러 번 실행해도 안전)
-- rows: (학습지 · 학생 · 유형)마다 맞은 수 · 푼 수 · 풀이 시간 합계, items: 문항마다 맞은 수 · 푼 수 (문제지 만들 때 '기존 정답률')
-- → 기록이 쌓여도 대시보드가 빨리 열림
-- 한 학습지 · 한 학생의 자세한 기록은 필요할 때 response_view 에서 그것만 받아 옴
create index if not exists attempts_student_idx on public.attempts(student_no);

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
    select x.set_id, x.student_no, p.category,
           (array_agg(x.student_name order by x.created_at desc))[1] as nm,
           count(*) filter (where x.is_correct) as ok, count(*) as n,
           coalesce(sum(x.seconds), 0) as sec, count(x.seconds) as secn, max(x.created_at) as last_at
    from x join problems p on p.id = x.problem_id
    group by x.set_id, x.student_no, p.category
  ), it as (
    select problem_id, count(*) filter (where is_correct) as ok, count(*) as n from x group by problem_id
  )
  select jsonb_build_object(
    'rows',  (select coalesce(jsonb_agg(jsonb_build_array(set_id, student_no, nm, category, ok, n, sec, secn, last_at)), '[]'::jsonb) from g),
    'items', (select coalesce(jsonb_agg(jsonb_build_array(problem_id, ok, n)), '[]'::jsonb) from it))
    into v;
  return v;
end $$;
revoke all on function public.dash_summary(boolean) from public, anon;
grant execute on function public.dash_summary(boolean) to authenticated;
