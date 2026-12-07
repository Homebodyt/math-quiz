-- =====================================================================
-- 수학 문제 풀이 · 유형별 정답률 분석 — Supabase 데이터베이스 설정
-- Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요.
-- 맨 아래의 교사 이메일 등록 부분은 반드시 본인 이메일로 바꾸세요.
-- =====================================================================

-- ---------- 테이블 ----------
create table if not exists public.teachers (
  email text primary key
);

create table if not exists public.problems (
  id          uuid primary key default gen_random_uuid(),
  category    text not null,                                  -- 유형 (예: 이차방정식)
  kind        text not null check (kind in ('choice','short')), -- 객관식 / 단답형
  body        text not null,                                  -- 문제
  choices     jsonb,                                          -- 객관식 보기 ["…","…","…","…","…"]
  answer      text not null,                                  -- 객관식: "1"~"5", 단답형: 답 (여러 개면 | 로 구분)
  explanation text,
  created_at  timestamptz not null default now()
);

create table if not exists public.problem_sets (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  is_open    boolean not null default true,                   -- 학생에게 공개 여부
  created_at timestamptz not null default now()
);

create table if not exists public.set_items (
  set_id     uuid not null references public.problem_sets(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  position   int  not null,
  primary key (set_id, problem_id)
);

create table if not exists public.attempts (
  id           uuid primary key default gen_random_uuid(),
  set_id       uuid not null references public.problem_sets(id) on delete cascade,
  student_no   text not null,
  student_name text not null,
  score        int,
  total        int,
  created_at   timestamptz not null default now()
);

create table if not exists public.responses (
  id         bigint generated always as identity primary key,
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  given      text,
  is_correct boolean not null
);

create index if not exists responses_attempt_idx on public.responses(attempt_id);
create index if not exists attempts_set_idx on public.attempts(set_id);

-- ---------- 교사 판별 ----------
create or replace function public.is_teacher()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teachers t
                 where lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- ---------- 보안 정책 (RLS) ----------
-- 학생(로그인 없음)은 테이블을 직접 읽거나 쓸 수 없고, 아래 함수만 호출할 수 있습니다.
-- 그래서 학생 브라우저에는 정답이 절대 전달되지 않습니다 (제출 후 결과에서만 공개).
alter table public.teachers     enable row level security;
alter table public.problems     enable row level security;
alter table public.problem_sets enable row level security;
alter table public.set_items    enable row level security;
alter table public.attempts     enable row level security;
alter table public.responses    enable row level security;

drop policy if exists teacher_all on public.problems;
drop policy if exists teacher_all on public.problem_sets;
drop policy if exists teacher_all on public.set_items;
drop policy if exists teacher_all on public.attempts;
drop policy if exists teacher_all on public.responses;
create policy teacher_all on public.problems     for all to authenticated using (public.is_teacher()) with check (public.is_teacher());
create policy teacher_all on public.problem_sets for all to authenticated using (public.is_teacher()) with check (public.is_teacher());
create policy teacher_all on public.set_items    for all to authenticated using (public.is_teacher()) with check (public.is_teacher());
create policy teacher_all on public.attempts     for all to authenticated using (public.is_teacher()) with check (public.is_teacher());
create policy teacher_all on public.responses    for all to authenticated using (public.is_teacher()) with check (public.is_teacher());

-- 교사용 분석 뷰 (RLS 적용됨)
create or replace view public.response_view with (security_invoker = true) as
select r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at,
       r.problem_id, p.category, r.given, r.is_correct
from public.responses r
join public.attempts a on a.id = r.attempt_id
join public.problems p on p.id = r.problem_id;

-- ---------- 채점 (js/grade.js 와 같은 규칙) ----------
create or replace function public.answers_match(p_given text, p_correct text)
returns boolean language plpgsql immutable as $$
declare
  g text := lower(regexp_replace(coalesce(p_given, ''), '\s+', '', 'g'));
  c text;
  num constant text := '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)(e[+-]?[0-9]+)?$';
begin
  if g = '' then return false; end if;
  foreach c in array string_to_array(coalesce(p_correct, ''), '|') loop
    c := lower(regexp_replace(c, '\s+', '', 'g'));
    continue when c = '';
    if g = c then return true; end if;
    if g ~ num and c ~ num and g::numeric = c::numeric then return true; end if;
  end loop;
  return false;
end $$;

-- ---------- 학생용 함수 ----------
create or replace function public.get_open_sets()
returns table (id uuid, title text, problem_count int)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id)
  from problem_sets s
  where s.is_open
  order by s.created_at desc;
$$;

create or replace function public.get_set_problems(p_set_id uuid)
returns table (id uuid, "position" int, category text, kind text, body text, choices jsonb)
language sql stable security definer set search_path = public as $$
  select p.id, i.position, p.category, p.kind, p.body, p.choices   -- 정답·해설은 보내지 않음
  from set_items i
  join problems p on p.id = i.problem_id
  join problem_sets s on s.id = i.set_id
  where i.set_id = p_set_id and s.is_open
  order by i.position;
$$;

create or replace function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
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
  if v_no = '' or v_name = '' then
    raise exception '학번과 이름을 입력하세요.';
  end if;
  if not exists (select 1 from problem_sets where id = p_set_id and is_open) then
    raise exception '지금은 풀 수 없는 문제지입니다.';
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
      'choices', r.choices, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results);
end $$;

-- ---------- 교사용 함수: 문제지 저장 ----------
create or replace function public.save_set(
  p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  if v_id is null then
    insert into problem_sets (title, is_open) values (p_title, p_is_open) returning id into v_id;
  else
    update problem_sets set title = p_title, is_open = p_is_open where id = v_id;
  end if;
  delete from set_items where set_id = v_id;
  insert into set_items (set_id, problem_id, position)
  select v_id, pid, ord::int from unnest(p_problem_ids) with ordinality as t(pid, ord);
  return v_id;
end $$;

-- ---------- 권한 ----------
revoke all on function public.submit_attempt(uuid, text, text, jsonb) from public;
revoke all on function public.save_set(uuid, text, boolean, uuid[]) from public;
grant execute on function public.get_open_sets()                              to anon, authenticated;
grant execute on function public.get_set_problems(uuid)                       to anon, authenticated;
grant execute on function public.submit_attempt(uuid, text, text, jsonb)      to anon, authenticated;
grant execute on function public.save_set(uuid, text, boolean, uuid[])        to authenticated;
grant execute on function public.is_teacher()                                 to anon, authenticated;
grant select on public.response_view to authenticated;

-- ---------- 교사 이메일 등록 (본인 이메일로 바꾸세요) ----------
-- insert into public.teachers (email) values ('teacher@school.example') on conflict do nothing;

-- ※ 이 파일 다음에 supabase/migrations/ 의 파일을 번호 순서대로 실행하세요.
--    002_problem_images.sql (문제 그림), 003_student_pin.sql (학생 비밀번호 · 내 기록), 004_pin_rules.sql (쉬운 비밀번호 금지 · 잠금 강화),
--    005_set_modes_and_time.sql (풀이 방식 · 문항별 풀이 시간),
--    006_labels_and_done.sql (학습지 번호 · 완료 표시),
--    007_set_subject.sql (문제지 과목),
--    008_attempt_limit.sql (문제지당 3번까지 제출),
--    009_signup_window.sql (학생 가입 기간 · 학생 목록),
--    010_edit_student.sql (교사가 학생 학번·이름 고치기)
--    011_dash_summary.sql (교사 대시보드: 서버에서 합친 요약만 받기)
--    012_set_kind.sql (문제지 종류: 학습지 · 실전 점검 · 보충 …)
--    013_review.sql (학생: 제출한 문제지의 해설 다시 보기)
--    014_difficulty.sql (문제 난이도 ★ · 대시보드 난이도 거르기)
--    015_record_difficulty.sql (학생 내 기록: 고난도 ★5는 따로)
--    016_retry_wrong.sql (다시 풀 때 틀린 문제만 / 전체)
--    017_retry_wait.sql (다시 풀기는 며칠 뒤부터)
--    018_name_check.sql (학생 로그인: 이름도 맞아야 함)
--    019_feedback_pin.sql (해설 이해 표시 · 학생 비밀번호 바꾸기)
--    020_class_mode.sql (수업 모드: 펜 풀이 work · 참여 live_seen · set_live · live_ping · save_work)
