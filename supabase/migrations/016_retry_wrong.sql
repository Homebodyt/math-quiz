-- 다시 풀 때 '틀린 문제만' 또는 '전체' 고르기 (여러 번 실행해도 안전)
-- 틀린 문제만: 가장 최근 응시에서 맞힌 문제는 답을 그대로 옮겨 오고(responses.carried = true), 틀린 문제만 새로 채점.
-- 그래서 새 응시도 문제지 전체를 담음 → '최근 응시' 기준 계산(내 기록 · 해설 · 대시보드)은 그대로 맞고,
-- '모든 응시' 계산에서는 옮겨 온 답(carried)을 빼서 두 번 세지 않음. 풀이 시간은 옮기지 않음(null).
alter table public.attempts  add column if not exists only_wrong boolean not null default false;
alter table public.responses add column if not exists carried    boolean not null default false;

-- 교사 분석용 뷰: 맨 끝에 carried 추가
create or replace view public.response_view with (security_invoker = true) as
select r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at,
       r.problem_id, p.category, r.given, r.is_correct, r.seconds, p.difficulty, r.carried
from public.responses r
join public.attempts a on a.id = r.attempt_id
join public.problems p on p.id = r.problem_id;
grant select on public.response_view to authenticated;

-- 제출: 인자 하나(p_only_wrong) 추가 → 예전 6개짜리는 지움(이름이 같아 헷갈리지 않게)
drop function if exists public.submit_attempt(uuid, text, text, text, jsonb, jsonb);
create or replace function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_pin text, p_answers jsonb, p_times jsonb default null, p_only_wrong boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_attempt uuid;
  v_no   text := left(trim(coalesce(p_student_no, '')), 20);
  v_name text := left(trim(coalesce(p_student_name, '')), 30);
  v_score int := 0;
  v_total int := 0;
  v_results jsonb := '[]'::jsonb;
  v_given text;
  v_ok boolean;
  v_sec int;
  v_prev uuid;
  v_prev_given text;
  r record;
begin
  v_check := public.check_student(v_no, v_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from problem_sets where id = p_set_id and is_open) then
    return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.');
  end if;

  -- 같은 학생이 동시에 두 번 내도 3번을 넘지 않게
  perform pg_advisory_xact_lock(hashtext(v_no || '/' || p_set_id::text));
  if (select count(*) from attempts where set_id = p_set_id and student_no = v_no) >= 3 then
    return jsonb_build_object('error', '이 문제지는 3번까지만 풀 수 있어요. (처음 1번 + 다시 풀기 2번)');
  end if;

  -- 틀린 문제만 다시: 가장 최근 응시에서 맞힌 문제는 그 답을 그대로 옮겨 오고(carried), 나머지만 채점
  if p_only_wrong then
    select id into v_prev from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
    if v_prev is null then return jsonb_build_object('error', '먼저 문제지를 한 번 풀어야 해요.'); end if;
  end if;

  select student_name into v_name from students where student_no = v_no;  -- 등록된 이름으로 기록

  insert into attempts (set_id, student_no, student_name, only_wrong)
  values (p_set_id, v_no, v_name, coalesce(p_only_wrong, false)) returning id into v_attempt;

  for r in
    select p.* from set_items i join problems p on p.id = i.problem_id
    where i.set_id = p_set_id order by i.position
  loop
    if v_prev is not null then
      select given into v_prev_given from responses where attempt_id = v_prev and problem_id = r.id and is_correct;
      if found then
        insert into responses (attempt_id, problem_id, given, is_correct, seconds, carried)
        values (v_attempt, r.id, v_prev_given, true, null, true);
        v_total := v_total + 1; v_score := v_score + 1;
        continue;
      end if;
    end if;
    v_given := left(coalesce(p_answers ->> r.id::text, ''), 100);
    v_ok := public.answers_match(v_given, r.answer);
    v_sec := null;
    if p_times is not null and (p_times ->> r.id::text) ~ '^[0-9]{1,6}$' then
      v_sec := least((p_times ->> r.id::text)::int, 3600);
    end if;
    insert into responses (attempt_id, problem_id, given, is_correct, seconds)
    values (v_attempt, r.id, v_given, v_ok, v_sec);
    v_total := v_total + 1;
    if v_ok then v_score := v_score + 1; end if;
    v_results := v_results || jsonb_build_object(
      'problem_id', r.id, 'label', r.label, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok, 'seconds', v_sec);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results, 'only_wrong', coalesce(p_only_wrong, false));
end $$;
revoke all on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean) from public;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean) to anon, authenticated;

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
