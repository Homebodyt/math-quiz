-- 문제지 풀이 방식(전체 보기 / 시간 재며 한 문제씩 / 답만 입력) + 문항별 풀이 시간 (여러 번 실행해도 안전)
alter table public.problem_sets add column if not exists mode text not null default 'all';
alter table public.problem_sets drop constraint if exists problem_sets_mode_check;
alter table public.problem_sets add constraint problem_sets_mode_check check (mode in ('all', 'timed', 'sheet'));

alter table public.responses add column if not exists seconds int;   -- 시간 재며 풀기에서 그 문항에 걸린 시간(초)

-- 교사 분석 뷰에 풀이 시간 추가 (열은 맨 뒤에만 붙일 수 있음)
create or replace view public.response_view with (security_invoker = true) as
select r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at,
       r.problem_id, p.category, r.given, r.is_correct, r.seconds
from public.responses r
join public.attempts a on a.id = r.attempt_id
join public.problems p on p.id = r.problem_id;
grant select on public.response_view to authenticated;

-- 학생: 공개 문제지 목록에 풀이 방식 포함
drop function if exists public.get_open_sets();
create function public.get_open_sets()
returns table (id uuid, title text, problem_count int, mode text)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id), s.mode
  from problem_sets s
  where s.is_open
  order by s.created_at desc;
$$;
grant execute on function public.get_open_sets() to anon, authenticated;

-- 제출: 문항별 시간(p_times, 선택)도 저장
drop function if exists public.submit_attempt(uuid, text, text, text, jsonb);
drop function if exists public.submit_attempt(uuid, text, text, text, jsonb, jsonb);
create function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_pin text, p_answers jsonb, p_times jsonb default null)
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
  r record;
begin
  v_check := public.check_student(v_no, v_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from problem_sets where id = p_set_id and is_open) then
    return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.');
  end if;

  insert into attempts (set_id, student_no, student_name)
  values (p_set_id, v_no, v_name) returning id into v_attempt;

  for r in
    select p.* from set_items i join problems p on p.id = i.problem_id
    where i.set_id = p_set_id order by i.position
  loop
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
      'problem_id', r.id, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok, 'seconds', v_sec);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results);
end $$;
revoke all on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb) from public;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb) to anon, authenticated;

-- 교사: 문제지 저장에 풀이 방식 추가
drop function if exists public.save_set(uuid, text, boolean, uuid[]);
drop function if exists public.save_set(uuid, text, boolean, uuid[], text);
create function public.save_set(
  p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text default 'all')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  if coalesce(p_mode, 'all') not in ('all', 'timed', 'sheet') then raise exception '풀이 방식이 올바르지 않습니다.'; end if;
  if v_id is null then
    insert into problem_sets (title, is_open, mode) values (p_title, p_is_open, coalesce(p_mode, 'all')) returning id into v_id;
  else
    update problem_sets set title = p_title, is_open = p_is_open, mode = coalesce(p_mode, 'all') where id = v_id;
  end if;
  delete from set_items where set_id = v_id;
  insert into set_items (set_id, problem_id, position)
  select v_id, pid, ord::int from unnest(p_problem_ids) with ordinality as t(pid, ord);
  return v_id;
end $$;
revoke all on function public.save_set(uuid, text, boolean, uuid[], text) from public;
grant execute on function public.save_set(uuid, text, boolean, uuid[], text) to authenticated;
