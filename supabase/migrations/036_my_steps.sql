-- 036: 처음 화면 '한 걸음 등산로' — 학생 걸음 계산용 기록 (여러 번 실행해도 안전, 035 다음)
-- 사용자와 의논(2026-12): 걸음 = 문제 풀기 +1 · 맞히기 +1 · 문제지 제출 +5 (하루 100까지, 줄지 않음, 계산은 학생 화면에서)
-- 풀기로 안 세는 것: 옮겨 온 답(carried) · 빈 답 · 찍은 답(5초 이하, 035 fast_ok로 인정된 맞힌 답은 셈) · 답만 빨리 입력한 응시(035 attempt_is_fast, 제출 +5도 없음)
-- 오답노트 비슷한 문제 · 복습도 풀기 · 맞히기로 셈(제출 보너스 없음)
-- 돌려주는 것: [[시각, 푼 수, 맞힌 수, 제출 보너스 여부], …]
create or replace function public.get_my_steps(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    with att as (
      select a.id, a.created_at, public.attempt_is_fast(a.id) fast from attempts a where a.student_no = v_no
    ), r as (
      select t.id, t.created_at, t.fast, rs.is_correct,
             coalesce(rs.given, '') <> '' and not coalesce(rs.carried, false)
             and (rs.seconds is null or rs.seconds > public.guess_secs() or (rs.is_correct and public.fast_ok(t.id, rs.problem_id))) counted
      from att t join responses rs on rs.attempt_id = t.id
    ), ev as (
      select created_at at,
             case when fast then 0 else count(*) filter (where counted) end::int solved,
             case when fast then 0 else count(*) filter (where counted and is_correct) end::int correct,
             not fast submit
      from r group by id, created_at, fast
      union all
      select created_at, (coalesce(given, '') <> '')::int, (coalesce(given, '') <> '' and is_correct)::int, false
      from twin_tries where student_no = v_no
      union all
      select review_at, (coalesce(review_given, '') <> '')::int, (coalesce(review_given, '') <> '' and coalesce(review_ok, false))::int, false
      from twin_tries where student_no = v_no and review_at is not null
    )
    select jsonb_agg(jsonb_build_array(at, solved, correct, submit) order by at) from ev), '[]'::jsonb);
end $$;
revoke all on function public.get_my_steps(text, text, text) from public;
grant execute on function public.get_my_steps(text, text, text) to anon, authenticated;
