-- 학생 4자리 비밀번호 + '내 기록' (여러 번 실행해도 안전)
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.students (
  student_no    text primary key,
  student_name  text not null,
  pin_hash      text not null,            -- 4자리 비밀번호의 암호화 값 (원래 숫자는 저장하지 않음)
  failed_count  int not null default 0,
  locked_until  timestamptz,
  created_at    timestamptz not null default now()
);
alter table public.students enable row level security;
drop policy if exists teacher_all on public.students;
create policy teacher_all on public.students for all to authenticated using (public.is_teacher()) with check (public.is_teacher());

-- 본인 확인: 결과를 jsonb 로 돌려준다 (실패 횟수를 저장해야 해서 오류를 일으키지 않음)
--   {"status":"ok"} | {"status":"new"} | {"error":"..."}
create or replace function public.check_student(p_no text, p_name text, p_pin text, p_create boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_no   text := left(trim(coalesce(p_no, '')), 20);
  v_name text := left(trim(coalesce(p_name, '')), 30);
  s public.students%rowtype;
begin
  if v_no = '' or v_name = '' then return jsonb_build_object('error', '학번과 이름을 입력하세요.'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', '비밀번호는 숫자 4자리입니다.'); end if;

  select * into s from public.students where student_no = v_no for update;
  if not found then
    if not p_create then return jsonb_build_object('status', 'new'); end if;
    insert into public.students (student_no, student_name, pin_hash)
    values (v_no, v_name, crypt(p_pin, gen_salt('bf', 8)));
    return jsonb_build_object('status', 'ok');
  end if;

  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('error', '비밀번호를 여러 번 틀려서 잠겼습니다. '
      || ceil(extract(epoch from s.locked_until - now()) / 60)::int || '분 뒤에 다시 시도하거나 선생님께 말씀하세요.');
  end if;

  if s.pin_hash = crypt(p_pin, s.pin_hash) then
    update public.students set failed_count = 0, locked_until = null, student_name = v_name where student_no = v_no;
    return jsonb_build_object('status', 'ok');
  end if;

  update public.students
     set failed_count = s.failed_count + 1,
         locked_until = case when s.failed_count + 1 >= 5 then now() + interval '10 minutes' else null end
   where student_no = v_no;
  if s.failed_count + 1 >= 5 then
    update public.students set failed_count = 0 where student_no = v_no;
    return jsonb_build_object('error', '비밀번호를 5번 틀려서 10분 동안 잠겼습니다. 잊어버렸다면 선생님께 초기화를 부탁하세요.');
  end if;
  return jsonb_build_object('error', '비밀번호가 맞지 않습니다. (' || (s.failed_count + 1) || '/5)');
end $$;

-- 제출: 비밀번호 확인 후 채점 (비밀번호가 틀리면 {"error":...})
drop function if exists public.submit_attempt(uuid, text, text, jsonb);
create or replace function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_pin text, p_answers jsonb)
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
    insert into responses (attempt_id, problem_id, given, is_correct)
    values (v_attempt, r.id, v_given, v_ok);
    v_total := v_total + 1;
    if v_ok then v_score := v_score + 1; end if;
    v_results := v_results || jsonb_build_object(
      'problem_id', r.id, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results);
end $$;

-- 내 기록: 비밀번호 확인 후, 응시 목록 + 문제지별 '최근 응시'의 문항 결과
create or replace function public.get_my_record(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;

  return jsonb_build_object(
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object('set_title', s.title, 'created_at', a.created_at, 'score', a.score, 'total', a.total)
                       order by a.created_at desc)
      from attempts a join problem_sets s on s.id = a.set_id
      where a.student_no = v_no), '[]'::jsonb),
    'items', coalesce((
      with latest as (
        select distinct on (set_id) id, set_id, created_at
        from attempts where student_no = v_no
        order by set_id, created_at desc)
      select jsonb_agg(jsonb_build_object(
               'set_title', s.title, 'created_at', l.created_at,
               'category', p.category, 'is_correct', r.is_correct, 'kind', p.kind,
               'body',        case when r.is_correct then null else p.body end,
               'choices',     case when r.is_correct then null else p.choices end,
               'image_url',   case when r.is_correct then null else p.image_url end,
               'given',       case when r.is_correct then null else r.given end,
               'answer',      case when r.is_correct then null else p.answer end,
               'explanation', case when r.is_correct then null else p.explanation end)
             order by l.created_at desc, r.id)
      from latest l
      join responses r on r.attempt_id = l.id
      join problems p on p.id = r.problem_id
      join problem_sets s on s.id = l.set_id), '[]'::jsonb));
end $$;

revoke all on function public.check_student(text, text, text, boolean) from public;
revoke all on function public.submit_attempt(uuid, text, text, text, jsonb) from public;
revoke all on function public.get_my_record(text, text, text) from public;
grant execute on function public.check_student(text, text, text, boolean)            to anon, authenticated;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb)       to anon, authenticated;
grant execute on function public.get_my_record(text, text, text)                     to anon, authenticated;
