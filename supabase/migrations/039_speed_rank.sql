-- 039: 이번 주 속도 1·2·3등 (반) + 학년 1위 (여러 번 실행해도 안전, 038 다음)
-- 사용자와 의논(2026-12): 최상위 학생 만족감 → 숨은 표시. 본인에게만(학생 화면에 다른 학생 이름 · 순위표 없음), 교사 대시보드에는 반마다 명단.
-- 순위 = 최근 맞힌 20문제(처음 푼 것 · 찍은 답 · 빨리 넘긴 응시 빼고, 연습 포함)의 '1등급 기준 시간 대비' 평균(작을수록 빠름, 3배에서 자름).
-- 월요일(한국) 0시에 정해 한 주 동안 그대로: 지난주(월~일)에 위 기준으로 맞힌 문제 5개 이상 + 그때까지 맞힌 문제 10개 이상인 학생만.
-- 반 = 학번 앞 3자리(학년 + 반), 학년 = 첫 자리 (5자리 학번만).

create or replace function public.speed_week_start() returns timestamptz language sql stable as $$
  select (date_trunc('week', now() at time zone 'Asia/Seoul')) at time zone 'Asia/Seoul'
$$;

-- p_until 까지의 기록으로 학생마다 [학번, 반, 학년, 빠르기, 지난 7일 맞힌 수, 최근 맞힌 수]
create or replace function public.speed_board_at(p_until timestamptz)
returns table (student_no text, cls text, grade text, idx numeric, n_week int, n_recent int)
language sql stable security definer set search_path = public as $$
  with u as (
    select a.student_no, r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.created_at
    from responses r join attempts a on a.id = r.attempt_id
    where not coalesce(r.carried, false) and a.created_at < p_until
    union all
    select pt.student_no, pt.problem_id, pt.seconds, pt.is_correct, null::uuid, pt.created_at
    from practice_tries pt where pt.created_at < p_until
  ), f as (
    select distinct on (student_no, problem_id) * from u order by student_no, problem_id, created_at
  ), ok as (
    select f.student_no, f.created_at,
           least(f.seconds::numeric / greatest((public.blend_targets(public.time_est(p.difficulty, p.time_factor), null, 0))[1], 1), 3) ratio,
           row_number() over (partition by f.student_no order by f.created_at desc) rn
    from f join problems p on p.id = f.problem_id
    where f.is_correct and f.seconds is not null and f.student_no ~ '^\d{5}$'
      and not (f.seconds <= public.guess_secs() and not public.fast_ok(f.attempt_id, f.problem_id))
      and not coalesce(public.attempt_is_fast(f.attempt_id), false)
  )
  select student_no, left(student_no, 3), left(student_no, 1),
         round(avg(ratio) filter (where rn <= 20), 4),
         count(*) filter (where created_at >= p_until - interval '7 days')::int,
         least(count(*), 20)::int
  from ok group by student_no
$$;
revoke all on function public.speed_board_at(timestamptz) from public, anon, authenticated;

-- 이번 주 순위표 (자격 있는 학생만): 반 등수 · 학년 등수
create or replace function public.speed_ranks()
returns table (student_no text, cls text, grade text, idx numeric, cls_rank int, grade_rank int)
language sql stable security definer set search_path = public as $$
  select b.student_no, b.cls, b.grade, b.idx,
         rank() over (partition by b.cls order by b.idx)::int,
         rank() over (partition by b.grade order by b.idx)::int
  from public.speed_board_at(public.speed_week_start()) b
  where b.n_week >= 5 and b.n_recent >= 10
$$;
revoke all on function public.speed_ranks() from public, anon, authenticated;

-- 학생: 내가 반 3등 안 · 학년 1위인지만 (다른 학생 정보 없음)
create or replace function public.get_speed_rank(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); r record;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select * into r from public.speed_ranks() s where s.student_no = v_no;
  return jsonb_build_object('week', public.speed_week_start(),
    'cls_rank', case when r.cls_rank <= 3 then r.cls_rank end,
    'grade_top', coalesce(r.grade_rank = 1, false));
end $$;
revoke all on function public.get_speed_rank(text, text, text) from public;
grant execute on function public.get_speed_rank(text, text, text) to anon, authenticated;

-- 교사: 반마다 1·2·3등 + 학년 1위 [학번, 이름, 반 등수, 학년 1위?, 빠르기]
create or replace function public.speed_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  return jsonb_build_object('week', public.speed_week_start(), 'rows', coalesce((
    select jsonb_agg(jsonb_build_array(s.student_no, st.student_name, s.cls_rank, s.grade_rank = 1, s.idx) order by s.cls, s.cls_rank)
    from public.speed_ranks() s left join students st on st.student_no = s.student_no
    where s.cls_rank <= 3 or s.grade_rank = 1), '[]'::jsonb));
end $$;
revoke all on function public.speed_board() from public, anon;
grant execute on function public.speed_board() to authenticated;
