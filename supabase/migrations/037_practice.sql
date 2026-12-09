-- 037: 유형별 연습 (여러 번 실행해도 안전, 036 다음)
-- 사용자와 의논(2026-12): 수업 밖에서 풀 문제를 많이 넣고 싶음 → 문제지 대신 문제 은행의 '연습 문제'(problems.practice)를
-- 학생이 유형을 골라 한 문제씩 풂. 횟수 제한 없음, 낼 때마다 정답 · 해설 바로. 결과는 practice_tries에만(정답률 · 대시보드 문제지 계산엔 안 넣음),
-- 걸음(036)과 풀이 시간(처음 푼 기록 → 목표 등급 시간 · 속도 등급)에는 넣음.

alter table public.problems add column if not exists practice boolean not null default false;   -- 연습 문제로 학생에게 보임
alter table public.problems add column if not exists subject text;                               -- 연습 문제의 과목 (문제지에 없으니)

create table if not exists public.practice_tries (
  id          bigint generated always as identity primary key,
  student_no  text not null,
  problem_id  uuid not null references public.problems(id) on delete cascade,
  given       text,
  is_correct  boolean not null,
  seconds     int,
  created_at  timestamptz not null default now()
);
create index if not exists practice_tries_student_idx on public.practice_tries(student_no, problem_id);
create index if not exists practice_tries_problem_idx on public.practice_tries(problem_id);
alter table public.practice_tries enable row level security;
drop policy if exists practice_tries_teacher_read on public.practice_tries;
create policy practice_tries_teacher_read on public.practice_tries for select to authenticated using (public.is_teacher());
drop policy if exists practice_tries_owner_delete on public.practice_tries;
create policy practice_tries_owner_delete on public.practice_tries for delete to authenticated using (public.is_owner());

-- 학생: 연습 문제 목록 (정답 없이) + 내 기록 — [id, 과목, 유형, 난이도, 푼 횟수, 마지막에 맞힘?, 한 번이라도 맞힘?, 마지막 시각]
create or replace function public.get_practice_list(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_array(p.id, coalesce(p.subject, '확률과 통계'), p.category, p.difficulty, coalesce(t.n, 0), t.last_ok, coalesce(t.ever_ok, false), t.last_at)
                     order by p.category, p.difficulty, p.created_at)
    from problems p
    left join lateral (
      select count(*)::int n, bool_or(is_correct) ever_ok, max(created_at) last_at,
             (array_agg(is_correct order by created_at desc, id desc))[1] last_ok
      from practice_tries pt where pt.student_no = v_no and pt.problem_id = p.id) t on true
    where p.practice and p.twin_of is null), '[]'::jsonb);
end $$;
revoke all on function public.get_practice_list(text, text, text) from public;
grant execute on function public.get_practice_list(text, text, text) to anon, authenticated;

-- 학생: 연습 문제 하나 (정답 · 해설 없이)
create or replace function public.get_practice_problem(p_student_no text, p_student_name text, p_pin text, p_problem_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); p problems;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select * into p from problems where id = p_problem_id and practice and twin_of is null;
  if not found then return jsonb_build_object('error', '지금은 풀 수 없는 연습 문제예요.'); end if;
  return jsonb_build_object('id', p.id, 'kind', p.kind, 'body', p.body, 'choices', p.choices, 'image_url', p.image_url,
                            'label', p.label, 'category', p.category, 'difficulty', p.difficulty, 'subject', coalesce(p.subject, '확률과 통계'));
end $$;
revoke all on function public.get_practice_problem(text, text, text, uuid) from public;
grant execute on function public.get_practice_problem(text, text, text, uuid) to anon, authenticated;

-- 학생: 연습 문제 내기 (횟수 제한 없음) → 채점 + 정답 · 해설
create or replace function public.submit_practice(p_student_no text, p_student_name text, p_pin text, p_problem_id uuid, p_given text, p_seconds int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); p problems; v_ok boolean;
  v_given text := left(coalesce(p_given, ''), 100);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select * into p from problems where id = p_problem_id and practice and twin_of is null;
  if not found then return jsonb_build_object('error', '지금은 풀 수 없는 연습 문제예요.'); end if;
  if trim(v_given) = '' then return jsonb_build_object('error', '답을 입력해 주세요.'); end if;
  v_ok := public.answers_match(v_given, p.answer);
  insert into practice_tries (student_no, problem_id, given, is_correct, seconds)
  values (v_no, p.id, v_given, v_ok, greatest(0, least(coalesce(p_seconds, 0), 3600)));
  return jsonb_build_object('is_correct', v_ok, 'given', v_given, 'answer', p.answer, 'explanation', p.explanation);
end $$;
revoke all on function public.submit_practice(text, text, text, uuid, text, int) from public;
grant execute on function public.submit_practice(text, text, text, uuid, text, int) to anon, authenticated;

-- 처음 푼 기록에 연습도 넣음 (연습은 attempt_id · set_id 없음)
create or replace function public.first_pool(p_problems uuid[] default null)
returns table (problem_id uuid, student_no text, seconds int, is_correct boolean, attempt_id uuid, set_id uuid)
language sql stable security definer set search_path = public as $$
  with u as (
    select a.student_no, r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id, a.created_at
    from responses r join attempts a on a.id = r.attempt_id
    where not coalesce(r.carried, false) and (p_problems is null or r.problem_id = any(p_problems))
    union all
    select pt.student_no, pt.problem_id, pt.seconds, pt.is_correct, null::uuid, null::uuid, pt.created_at
    from practice_tries pt where p_problems is null or pt.problem_id = any(p_problems)
  ), firsts as (
    select distinct on (student_no, problem_id) * from u order by student_no, problem_id, created_at
  )
  select f.problem_id, f.student_no, f.seconds, f.is_correct, f.attempt_id, f.set_id from firsts f
  where f.seconds is not null
    and not (f.is_correct and f.seconds <= public.guess_secs() and not public.fast_ok(f.attempt_id, f.problem_id))
    and not coalesce(public.attempt_is_fast(f.attempt_id), false)
$$;
revoke all on function public.first_pool(uuid[]) from public, anon, authenticated;

-- 학생 풀이 시간: 연습으로 처음 푼 문제도 (src 'practice', set_id 없음 — 내 기록 문제지 비교에선 학생 화면이 뺌)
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
  select array_agg(distinct x) into v_pids from (
    select r.problem_id x from responses r join attempts a on a.id = r.attempt_id where a.student_no = v_no and r.seconds is not null
    union select problem_id from practice_tries where student_no = v_no and seconds is not null) q;
  if v_pids is null then return '[]'::jsonb; end if;
  return coalesce((
    with u as (
      select r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id, a.created_at
      from responses r join attempts a on a.id = r.attempt_id
      where a.student_no = v_no and not coalesce(r.carried, false)
      union all
      select problem_id, seconds, is_correct, null, null, created_at from practice_tries where student_no = v_no
    ),
    mine as (select distinct on (problem_id) * from u order by problem_id, created_at),
    pool as (select * from public.first_pool(v_pids)),
    st as (
      select p.problem_id, count(*)::int n_all,
             count(*) filter (where p.is_correct)::int n,
             round(avg(p.seconds) filter (where p.is_correct))::int avg_sec,
             public.grade_targets(array_agg(p.seconds order by p.seconds) filter (where p.is_correct), count(*)::int) targets
      from pool p group by p.problem_id
    )
    select jsonb_agg(jsonb_build_object(
      'problem_id', m.problem_id, 'set_id', m.set_id, 'set_title', coalesce(s.title, '연습'), 'label', p.label, 'category', p.category,
      'difficulty', p.difficulty, 'at', m.created_at, 'position', i.position, 'src', case when m.attempt_id is null then 'practice' end,
      'my_sec', m.seconds, 'my_ok', m.is_correct, 'fast', coalesce(public.attempt_is_fast(m.attempt_id), false),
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

-- 걸음(036)에 연습도: 풀기 +1 · 맞히기 +1 (찍은 답 빼고, 제출 보너스 없음)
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
      union all
      select pt.created_at, c::int, (c and pt.is_correct)::int, false
      from practice_tries pt
      cross join lateral (select coalesce(pt.given, '') <> '' and (pt.seconds is null or pt.seconds > public.guess_secs()
                                 or (pt.is_correct and public.fast_ok(null, pt.problem_id))) c) q
      where pt.student_no = v_no
    )
    select jsonb_agg(jsonb_build_array(at, solved, correct, submit) order by at) from ev), '[]'::jsonb);
end $$;
revoke all on function public.get_my_steps(text, text, text) from public;
grant execute on function public.get_my_steps(text, text, text) to anon, authenticated;

-- 교사 속도 지수(035)는 문제지 응시만 (기준 시간 계산에는 연습도 들어감)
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
    where p.is_correct and p.attempt_id is not null   -- 연습(037)은 교사 대시보드 문제지 계산에서 뺌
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
