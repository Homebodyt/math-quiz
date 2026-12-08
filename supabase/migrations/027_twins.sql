-- 오답노트 + 쌍둥이 문제 (2026-12 사용자 요청): 틀린 문제마다 비슷한 문제(쌍둥이)를 1번 풀 기회 (여러 번 실행해도 안전)
-- 쌍둥이 = problems 행 중 twin_of 가 원래 문제를 가리키는 것 (원래 문제 하나에 하나). 문제지에는 넣지 않음
-- 결과는 정답률 · 풀이 시간에 넣지 않음(해설을 본 직후라 실력 측정과 다름) → twin_tries 따로

alter table public.problems add column if not exists twin_of uuid references public.problems(id) on delete cascade;
create unique index if not exists problems_twin_of_key on public.problems(twin_of) where twin_of is not null;

create table if not exists public.twin_tries (
  id          bigint generated always as identity primary key,
  student_no  text not null,
  problem_id  uuid not null references public.problems(id) on delete cascade,   -- 원래(틀린) 문제
  twin_id     uuid not null references public.problems(id) on delete cascade,
  given       text,
  is_correct  boolean not null,
  seconds     int,
  created_at  timestamptz not null default now(),
  unique (student_no, problem_id)                                              -- 1번만
);
alter table public.twin_tries enable row level security;
drop policy if exists twin_tries_teacher_read on public.twin_tries;
create policy twin_tries_teacher_read on public.twin_tries for select to authenticated using (public.is_teacher());
drop policy if exists twin_tries_teacher_delete on public.twin_tries;
create policy twin_tries_teacher_delete on public.twin_tries for delete to authenticated using (public.is_teacher());

-- 그 학생이 이 문제를 (문제지마다 가장 최근 응시에서) 틀렸는지
create or replace function public.twin_eligible(p_no text, p_problem uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from (
      select distinct on (set_id) id from attempts where student_no = p_no order by set_id, created_at desc) l
    join responses r on r.attempt_id = l.id
    where r.problem_id = p_problem and not r.is_correct)
$$;
revoke all on function public.twin_eligible(text, uuid) from public, anon, authenticated;

-- 쌍둥이 문제 받기: 아직 안 풀었으면 문제만(정답 · 해설 없이), 이미 풀었으면 내 답 · 정답 · 해설까지
create or replace function public.get_twin(p_student_no text, p_student_name text, p_pin text, p_problem_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); t problems; tr twin_tries;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;
  select * into t from problems where twin_of = p_problem_id;
  if not found then return jsonb_build_object('error', '이 문제는 아직 비슷한 문제가 없어요.'); end if;
  select * into tr from twin_tries where student_no = v_no and problem_id = p_problem_id;
  if found then
    return jsonb_build_object('status', 'done', 'given', tr.given, 'is_correct', tr.is_correct,
      'twin', jsonb_build_object('id', t.id, 'kind', t.kind, 'body', t.body, 'choices', t.choices, 'image_url', t.image_url,
                                 'label', t.label, 'answer', t.answer, 'explanation', t.explanation));
  end if;
  if not public.twin_eligible(v_no, p_problem_id) then return jsonb_build_object('error', '틀린 문제만 비슷한 문제를 풀 수 있어요.'); end if;
  return jsonb_build_object('status', 'new',
    'twin', jsonb_build_object('id', t.id, 'kind', t.kind, 'body', t.body, 'choices', t.choices, 'image_url', t.image_url, 'label', t.label));
end $$;
revoke all on function public.get_twin(text, text, text, uuid) from public;
grant execute on function public.get_twin(text, text, text, uuid) to anon, authenticated;

-- 쌍둥이 문제 내기 (1번만). 채점 결과와 정답 · 해설을 돌려줌
create or replace function public.submit_twin(p_student_no text, p_student_name text, p_pin text, p_problem_id uuid, p_given text, p_seconds int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); t problems; v_ok boolean;
  v_given text := left(coalesce(p_given, ''), 100);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;
  select * into t from problems where twin_of = p_problem_id;
  if not found then return jsonb_build_object('error', '이 문제는 아직 비슷한 문제가 없어요.'); end if;
  if exists (select 1 from twin_tries where student_no = v_no and problem_id = p_problem_id) then
    return jsonb_build_object('error', '비슷한 문제는 한 번만 풀 수 있어요.');
  end if;
  if not public.twin_eligible(v_no, p_problem_id) then return jsonb_build_object('error', '틀린 문제만 비슷한 문제를 풀 수 있어요.'); end if;
  v_ok := public.answers_match(v_given, t.answer);
  insert into twin_tries(student_no, problem_id, twin_id, given, is_correct, seconds)
    values (v_no, p_problem_id, t.id, v_given, v_ok, least(greatest(coalesce(p_seconds, 0), 0), 3600))
    on conflict (student_no, problem_id) do nothing;
  return jsonb_build_object('is_correct', v_ok, 'given', v_given, 'answer', t.answer, 'explanation', t.explanation);
end $$;
revoke all on function public.submit_twin(text, text, text, uuid, text, int) from public;
grant execute on function public.submit_twin(text, text, text, uuid, text, int) to anon, authenticated;

-- 내 기록: 틀린 문항에 problem_id · has_twin(쌍둥이 있음) · twin_ok(푼 결과, 안 풀었으면 null)도 내려 줌 (026에 더함)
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
      select jsonb_agg(jsonb_build_object('set_id', a.set_id, 'set_title', s.title, 'created_at', a.created_at, 'score', a.score, 'total', a.total)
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
               'category', p.category, 'is_correct', r.is_correct, 'kind', p.kind, 'difficulty', p.difficulty,
               'label', p.label, 'pos', si.position,
               'problem_id', case when r.is_correct then null else p.id end,
               'has_twin',   case when r.is_correct then null else exists (select 1 from problems t where t.twin_of = p.id) end,
               'twin_ok',    case when r.is_correct then null else (select tt.is_correct from twin_tries tt where tt.student_no = v_no and tt.problem_id = p.id) end,
               'body',        case when r.is_correct then null else p.body end,
               'choices',     case when r.is_correct then null else p.choices end,
               'image_url',   case when r.is_correct then null else p.image_url end,
               'given',       case when r.is_correct then null else r.given end,
               'answer',      case when r.is_correct then null else p.answer end,
               'explanation', case when r.is_correct then null else p.explanation end)
             order by l.created_at desc, si.position nulls last, r.id)
      from latest l
      join responses r on r.attempt_id = l.id
      join problems p on p.id = r.problem_id
      join problem_sets s on s.id = l.set_id
      left join set_items si on si.set_id = l.set_id and si.problem_id = r.problem_id), '[]'::jsonb));
end $$;
revoke all on function public.get_my_record(text, text, text) from public;
grant execute on function public.get_my_record(text, text, text) to anon, authenticated;
