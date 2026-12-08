-- 목표 등급별 기준 시간 (여러 번 실행해도 안전, 024 다음)
-- 사용자 요청: 평균 대신 '목표 등급'(9등급제) 기준으로 시간 지수(내 시간 ÷ 기준 시간)를 보고 유형별로 모음.
-- 기준 잡기(문항마다): 학생마다 처음 푼 기록 → 응시한 학생 전체 N명을 '맞힌 학생(빠른 순) → 틀린 학생' 순서로 세움
--   → 목표 등급 누적 비율 c(1등급 4%, 2등급 11%, 3등급 23%, 4등급 40%, 5등급 60%, 6등급 77%, 7등급 89%, 8등급 96%)
--   → k = ceil(c × N)번째 학생이 맞힌 학생 안이면 그 학생의 시간이 기준, 아니면 null(맞히기만 하면 목표 달성)
-- 빼는 것: 답만 빨리 입력한 응시(023 fast), 5초 이하로 맞힌 답(찍은 것), 시간이 없는 기록(옛 기록 · 안 연 문제)
-- JS(api.js 데모 · student.js · teacher.js)의 GRADE_CUTS, TIME_MIN_TAKERS 와 같게 유지

create or replace function public.grade_cuts() returns numeric[] language sql immutable as
$$ select array[0.04, 0.11, 0.23, 0.40, 0.60, 0.77, 0.89, 0.96]::numeric[] $$;
create or replace function public.time_min_takers() returns int language sql immutable as $$ select 10 $$;

-- 맞힌 시간(오름차순)과 응시 수 → 등급별 기준 시간 8개
create or replace function public.grade_targets(p_ts int[], p_n int) returns int[] language sql immutable as $$
  select array_agg(case when k <= coalesce(cardinality(p_ts), 0) then p_ts[k] end order by g)
  from (select g, greatest(1, ceil(c * p_n))::int k from unnest(public.grade_cuts()) with ordinality u(c, g)) q
$$;

-- 문항마다 기준이 되는 기록 (모든 학생의 처음 푼 기록, 위 기준으로 거름)
create or replace function public.first_pool(p_problems uuid[] default null)
returns table (problem_id uuid, student_no text, seconds int, is_correct boolean, attempt_id uuid, set_id uuid)
language sql stable security definer set search_path = public as $$
  with firsts as (
    select distinct on (a.student_no, r.problem_id) a.student_no, r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id
    from responses r join attempts a on a.id = r.attempt_id
    where not coalesce(r.carried, false) and (p_problems is null or r.problem_id = any(p_problems))
    order by a.student_no, r.problem_id, a.created_at
  )
  select f.problem_id, f.student_no, f.seconds, f.is_correct, f.attempt_id, f.set_id from firsts f
  where f.seconds is not null
    and not (f.is_correct and f.seconds <= public.guess_secs())
    and not public.attempt_is_fast(f.attempt_id)
$$;
revoke all on function public.first_pool(uuid[]) from public, anon, authenticated;

-- 학생: 023에 n_all(기준에 든 응시 수) · targets(등급별 기준 시간 8개) 추가
create or replace function public.get_time_stats(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  v_pids uuid[];
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select array_agg(distinct r.problem_id) into v_pids
  from responses r join attempts a on a.id = r.attempt_id where a.student_no = v_no and r.seconds is not null;
  if v_pids is null then return '[]'::jsonb; end if;
  return coalesce((
    with mine as (
      select distinct on (r.problem_id) r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id, a.created_at
      from responses r join attempts a on a.id = r.attempt_id
      where a.student_no = v_no and not coalesce(r.carried, false)
      order by r.problem_id, a.created_at
    ),
    pool as (select * from public.first_pool(v_pids)),
    st as (
      select p.problem_id, count(*)::int n_all,
             count(*) filter (where p.is_correct)::int n,
             round(avg(p.seconds) filter (where p.is_correct))::int avg_sec,
             public.grade_targets(array_agg(p.seconds order by p.seconds) filter (where p.is_correct), count(*)::int) targets
      from pool p group by p.problem_id
    )
    select jsonb_agg(jsonb_build_object(
      'problem_id', m.problem_id, 'set_id', m.set_id, 'set_title', s.title, 'label', p.label, 'category', p.category,
      'difficulty', p.difficulty, 'at', m.created_at, 'position', i.position,
      'my_sec', m.seconds, 'my_ok', m.is_correct, 'fast', public.attempt_is_fast(m.attempt_id),
      'guess', m.is_correct and m.seconds <= public.guess_secs(),
      'n', coalesce(st.n, 0), 'n_all', coalesce(st.n_all, 0), 'avg_sec', st.avg_sec,
      'top_sec', st.targets[1], 'targets', to_jsonb(st.targets))
      order by m.created_at desc, i.position)
    from mine m
    join problems p on p.id = m.problem_id
    left join problem_sets s on s.id = m.set_id
    left join set_items i on i.set_id = m.set_id and i.problem_id = m.problem_id
    left join st on st.problem_id = m.problem_id
    where m.seconds is not null), '[]'::jsonb);
end $$;
revoke all on function public.get_time_stats(text, text, text) from public;
grant execute on function public.get_time_stats(text, text, text) to anon, authenticated;

-- 교사: 학생 · 유형 · 난이도 · 학습지 여부마다 시간 지수 합 (등급 8개) — 맞힌 문제만, 지수는 3배에서 자름,
-- 기준이 null(맞히기만 하면 달성)이면 1.0. 응시가 time_min_takers() 명 미만인 문항은 뺌
-- rows: [student_no, category, difficulty, lesson(학습지면 true), 문항 수, 지수 합 1등급 … 8등급, 기준 이하(달성) 수 1 … 8]
create or replace function public.dash_time_index()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  with pool as (select * from public.first_pool(null)),
  st as (
    select problem_id, count(*)::int n_all,
           public.grade_targets(array_agg(seconds order by seconds) filter (where is_correct), count(*)::int) t
    from pool group by problem_id
    having count(*) >= public.time_min_takers()
  ),
  x as (
    select p.student_no, pr.category, pr.difficulty, coalesce(ps.kind, '') = '학습지' lesson, g,
           case when st.t[g] is null then 1.0 else least(p.seconds::numeric / greatest(st.t[g], 1), 3) end ratio
    from pool p
    join st on st.problem_id = p.problem_id
    join problems pr on pr.id = p.problem_id
    left join problem_sets ps on ps.id = p.set_id
    cross join generate_series(1, 8) g
    where p.is_correct
  ),
  agg as (
    select student_no, category, difficulty, lesson, max(c)::int cnt,
           array_agg(s order by g) sums, array_agg(ok order by g) oks
    from (select student_no, category, difficulty, lesson, g, round(sum(ratio), 3) s, count(*) filter (where ratio <= 1) ok, count(*) c
          from x group by student_no, category, difficulty, lesson, g) q
    group by student_no, category, difficulty, lesson
  )
  select coalesce(jsonb_agg(jsonb_build_array(student_no, category, difficulty, lesson, cnt) || to_jsonb(sums) || to_jsonb(oks)), '[]'::jsonb)
  into v from agg;
  return v;
end $$;
revoke all on function public.dash_time_index() from public, anon;
grant execute on function public.dash_time_index() to authenticated;
