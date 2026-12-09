-- 035: 목표 풀이 시간 — 예상 시간 + 빨리 맞힌 답 인정 (여러 번 실행해도 안전, 025 다음)
-- 사용자와 의논(2026-12):
--  ① 예상 시간: 난이도(★)마다 등급별 기본표 × 문항마다 배수(problems.time_factor, Claude가 문제를 읽고 정함, 없으면 1).
--     null = 그 등급은 맞히기만 하면 달성. 기록이 적으면 예상, 쌓이면 실제 기록 쪽으로:
--     푼 학생 N < 10 → 예상만, N ≥ 10 → (예상×10 + 실제×N) ÷ (10+N) (둘 중 하나가 null이면 실제),
--     그다음 높은 등급 기준이 바로 아래 등급보다 길면 아래 등급 값으로
--  ② 5초 이하로 맞힌 답은 '찍은 것'으로 빼던 것을 → 인정하는 경우:
--     단답형이면 인정 / 객관식은 그 문제를 5초 이하로 낸 답이 5개 이상이고 70% 넘게 맞았으면 인정
--     단, 수업 모드에서 그 문항 펜 풀이가 없으면 빼요(베끼기)
--  ③ 모든 문항을 10초 이하로 낸 응시는 점수가 70% 미만일 때만 뺌
-- JS(config.js TIME_EST_BASE · TIME_EST_WEIGHT, api.js 데모)와 같게 유지

alter table public.problems add column if not exists time_factor real;

create or replace function public.time_est_weight() returns int language sql immutable as $$ select 10 $$;
create or replace function public.time_est_base(p_diff int) returns int[] language sql immutable as $$
  select case coalesce(p_diff, 2)
    when 1 then array[10, 15, 25, 40, 60, 80, 100, null]
    when 2 then array[40, 60, 90, 120, 150, null, null, null]
    when 3 then array[90, 135, 180, null, null, null, null, null]
    when 4 then array[180, 270, null, null, null, null, null, null]
    else        array[360, null, null, null, null, null, null, null] end::int[]
$$;
create or replace function public.time_est(p_diff int, p_factor real) returns int[] language sql immutable as $$
  select array_agg(case when t is null then null else round((t * coalesce(p_factor, 1))::numeric)::int end order by g)   -- JS Math.round과 같게(.5 올림)
  from unnest(public.time_est_base(p_diff)) with ordinality u(t, g)
$$;
-- 섞은 뒤 높은 등급 기준이 낮은 등급보다 길지 않게 (뒤에서부터 작은 값으로)
create or replace function public.blend_targets(p_est int[], p_data int[], p_n int) returns int[] language plpgsql immutable as $$
declare t int[]; g int;
begin
  if coalesce(p_n, 0) < public.time_min_takers() then t := p_est;
  else
    t := array_fill(null::int, array[8]);
    for g in 1..8 loop
      t[g] := case when p_est[g] is null or p_data[g] is null then p_data[g]
                   else round((p_est[g] * public.time_est_weight() + p_data[g] * p_n)::numeric / (public.time_est_weight() + p_n))::int end;
    end loop;
  end if;
  for g in reverse 7..1 loop
    if t[g] is not null and t[g + 1] is not null and t[g] > t[g + 1] then t[g] := t[g + 1]; end if;
  end loop;
  return t;
end $$;

-- 객관식에서 5초 이하로 낸 답이 믿을 만한가 (5개 이상, 70% 넘게 맞음)
create or replace function public.fast_trusted(p_problem uuid) returns boolean language sql stable set search_path = public as $$
  select count(*) >= 5 and count(*) filter (where r.is_correct) > 0.7 * count(*)
  from responses r where r.problem_id = p_problem and not coalesce(r.carried, false) and r.seconds <= public.guess_secs()
$$;
-- 5초 이하로 맞힌 답을 시간에 넣어도 되나
create or replace function public.fast_ok(p_attempt uuid, p_problem uuid) returns boolean language sql stable set search_path = public as $$
  select case
    when coalesce((select in_class from attempts where id = p_attempt), false)
         and not exists (select 1 from work w where w.attempt_id = p_attempt and w.problem_id = p_problem) then false
    when (select kind from problems where id = p_problem) = 'short' then true
    else public.fast_trusted(p_problem) end
$$;
-- 답만 빨리 입력한 응시: 모두 10초 이하 + 점수 70% 미만
create or replace function public.attempt_is_fast(p_attempt uuid)
returns boolean language sql stable set search_path = public as $$
  select count(r.seconds) > 0 and bool_and(r.seconds is null or r.seconds <= public.fast_attempt_secs())
         and count(*) filter (where r.is_correct) < 0.7 * count(*)
  from responses r where r.attempt_id = p_attempt and not coalesce(r.carried, false)
$$;

create or replace view public.response_view with (security_invoker = true) as
select r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at,
       r.problem_id, p.category, r.given, r.is_correct, r.seconds, p.difficulty, r.carried,
       (r.seconds is not null and (r.seconds > public.guess_secs() or (r.is_correct and public.fast_ok(r.attempt_id, r.problem_id)))
        and not public.attempt_is_fast(r.attempt_id)) as time_ok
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
  ), x as (
    select r.problem_id, r.is_correct, f.set_id, f.student_no, f.student_name, f.created_at,
           case when (r.seconds > public.guess_secs() or (r.is_correct and public.fast_ok(f.id, r.problem_id)))
                     and not public.attempt_is_fast(f.id) then r.seconds end as seconds
    from f join responses r on r.attempt_id = f.id
    where p_latest or not r.carried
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
    and not (f.is_correct and f.seconds <= public.guess_secs() and not public.fast_ok(f.attempt_id, f.problem_id))
    and not public.attempt_is_fast(f.attempt_id)
$$;
revoke all on function public.first_pool(uuid[]) from public, anon, authenticated;

-- 학생: targets = 예상과 실제를 섞은 등급별 기준(8개), est = 아직 예상 쪽이 큼(푼 학생 30명 미만)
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
      'guess', m.is_correct and m.seconds <= public.guess_secs() and not public.fast_ok(m.attempt_id, m.problem_id),
      'n', coalesce(st.n, 0), 'n_all', coalesce(st.n_all, 0), 'avg_sec', st.avg_sec,
      'est', coalesce(st.n_all, 0) < 3 * public.time_est_weight(),
      'top_sec', bt.t[1], 'targets', to_jsonb(bt.t))
      order by m.created_at desc, i.position)
    from mine m
    join problems p on p.id = m.problem_id
    left join problem_sets s on s.id = m.set_id
    left join set_items i on i.set_id = m.set_id and i.problem_id = m.problem_id
    left join st on st.problem_id = m.problem_id
    cross join lateral (select public.blend_targets(public.time_est(p.difficulty, p.time_factor), st.targets, coalesce(st.n_all, 0)) t) bt
    where m.seconds is not null), '[]'::jsonb);
end $$;
revoke all on function public.get_time_stats(text, text, text) from public;
grant execute on function public.get_time_stats(text, text, text) to anon, authenticated;

-- 교사: 예상 시간이 있으니 응시 수가 적은 문항도 넣음
create or replace function public.dash_time_index()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  with pool as (select * from public.first_pool(null)),
  st0 as (
    select problem_id, count(*)::int n_all,
           public.grade_targets(array_agg(seconds order by seconds) filter (where is_correct), count(*)::int) t
    from pool group by problem_id
  ),
  st as (
    select st0.problem_id, public.blend_targets(public.time_est(pr.difficulty, pr.time_factor), st0.t, st0.n_all) t
    from st0 join problems pr on pr.id = st0.problem_id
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
