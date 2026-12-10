-- 040: 이번 주 속도 순위를 '최근 2주' 기록으로 (여러 번 실행해도 안전, 039 다음)
-- 사용자와 의논(2026-12): 발표는 그대로 월요일마다, 계산은 누적 2주치 → 수업이 적은 주에도 끊기지 않고 한 주 운에 덜 흔들림.
-- 순위 = 월요일 0시 전 14일 동안 맞힌 문제(처음 푼 것, 많으면 최근 20개)의 1등급 기준 시간 대비 평균, 그 14일 동안 맞힌 문제 10개 이상만.
drop function if exists public.speed_board_at(timestamptz) cascade;
create function public.speed_board_at(p_until timestamptz)
returns table (student_no text, cls text, grade text, idx numeric, n_win int)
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
    select f.student_no,
           least(f.seconds::numeric / greatest((public.blend_targets(public.time_est(p.difficulty, p.time_factor), null, 0))[1], 1), 3) ratio,
           row_number() over (partition by f.student_no order by f.created_at desc) rn
    from f join problems p on p.id = f.problem_id
    where f.created_at >= p_until - interval '14 days'
      and f.is_correct and f.seconds is not null and f.student_no ~ '^\d{5}$'
      and not (f.seconds <= public.guess_secs() and not public.fast_ok(f.attempt_id, f.problem_id))
      and not coalesce(public.attempt_is_fast(f.attempt_id), false)
  )
  select student_no, left(student_no, 3), left(student_no, 1),
         round(avg(ratio) filter (where rn <= 20), 4), count(*)::int
  from ok group by student_no
$$;
revoke all on function public.speed_board_at(timestamptz) from public, anon, authenticated;

create or replace function public.speed_ranks()
returns table (student_no text, cls text, grade text, idx numeric, cls_rank int, grade_rank int)
language sql stable security definer set search_path = public as $$
  select b.student_no, b.cls, b.grade, b.idx,
         rank() over (partition by b.cls order by b.idx)::int,
         rank() over (partition by b.grade order by b.idx)::int
  from public.speed_board_at(public.speed_week_start()) b
  where b.n_win >= 10
$$;
revoke all on function public.speed_ranks() from public, anon, authenticated;
