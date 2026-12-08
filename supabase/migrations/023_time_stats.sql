-- 내 기록 '풀이 시간' 비교 (여러 번 실행해도 안전)
-- 모든 문제지를 한 문제씩 시간 재며 풀게 바뀜(사용자 요청) → 문항마다 내 시간을 다른 학생과 비교.
-- 기준: 학생마다 그 문항을 '처음 푼 기록'(다시 풀기에서 옮겨 온 답 carried 제외).
--   상위 4% = 그 문항을 맞힌 학생들의 시간을 빠른 순으로 세웠을 때 앞에서 4% 되는 시간(percentile 0.04)
--   평균    = 그 문항을 맞힌 학생들의 평균 시간
-- 답만 빨리 입력한 응시(그 응시에서 시간이 잡힌 문항이 모두 10초 이하)는 계산에서 뺌(사용자 요청).
-- 한 문제를 5초 이하로 맞힌 답(찍은 것)도 그 문제 계산에서 뺌(사용자 요청).

create index if not exists responses_problem_idx on public.responses(problem_id);

create or replace function public.fast_attempt_secs() returns int language sql immutable as $$ select 10 $$;
-- 한 문제를 이 초 이하로 맞힌 답도 찍은 것으로 보고 그 문제 계산에서 뺌(사용자 요청)
create or replace function public.guess_secs() returns int language sql immutable as $$ select 5 $$;

create or replace function public.get_time_stats(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    with mine as (   -- 내가 처음 푼 문항 (시간이 있는 것만)
      select distinct on (r.problem_id) r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id, a.created_at
      from responses r join attempts a on a.id = r.attempt_id
      where a.student_no = v_no and not coalesce(r.carried, false)
      order by r.problem_id, a.created_at
    ),
    firsts as (      -- 모든 학생의 처음 푼 기록 (내 문항만)
      select distinct on (a.student_no, r.problem_id) a.student_no, r.problem_id, r.seconds, r.is_correct, a.id attempt_id
      from responses r join attempts a on a.id = r.attempt_id
      where r.problem_id in (select problem_id from mine) and not coalesce(r.carried, false)
      order by a.student_no, r.problem_id, a.created_at
    ),
    fast as (        -- 답만 빨리 입력한 응시
      select r.attempt_id from responses r
      where r.attempt_id in (select attempt_id from firsts union select attempt_id from mine) and not coalesce(r.carried, false)
      group by r.attempt_id
      having count(r.seconds) > 0 and bool_and(r.seconds is null or r.seconds <= public.fast_attempt_secs())   -- 연 문제가 모두 10초 이하
    ),
    stats as (
      select f.problem_id, count(*) n,
             round(avg(f.seconds))::int avg_sec,
             round(percentile_cont(0.04) within group (order by f.seconds))::int top_sec
      from firsts f
      where f.is_correct and f.seconds > public.guess_secs() and f.attempt_id not in (select attempt_id from fast)
      group by f.problem_id
    )
    select jsonb_agg(jsonb_build_object(
      'problem_id', m.problem_id, 'set_id', m.set_id, 'set_title', s.title, 'label', p.label, 'category', p.category,
      'difficulty', p.difficulty, 'at', m.created_at, 'position', i.position,
      'my_sec', m.seconds, 'my_ok', m.is_correct, 'fast', m.attempt_id in (select attempt_id from fast),
      'guess', m.is_correct and m.seconds <= public.guess_secs(),
      'n', coalesce(st.n, 0), 'avg_sec', st.avg_sec, 'top_sec', st.top_sec)
      order by m.created_at desc, i.position)
    from mine m
    join problems p on p.id = m.problem_id
    left join problem_sets s on s.id = m.set_id
    left join set_items i on i.set_id = m.set_id and i.problem_id = m.problem_id
    left join stats st on st.problem_id = m.problem_id
    where m.seconds is not null), '[]'::jsonb);
end $$;
revoke all on function public.get_time_stats(text, text, text) from public;
grant execute on function public.get_time_stats(text, text, text) to anon, authenticated;
