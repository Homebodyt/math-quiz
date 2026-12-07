-- 수업 모드 (여러 번 실행해도 안전)
-- 교사가 문제지에서 [수업 시작]을 누르면 학생 태블릿에서 한 문제씩 + 아래 펜 풀이 칸으로 풂.
-- 풀이(펜 획)는 work 표에 저장 → 교사가 수업 중 실시간으로, 수업 뒤 대시보드에서 봄.
-- [수업 끝]을 누르면 학생 기기가 쓴 데까지 자동 제출 (풀이 횟수 3번에 들어감).

-- ① 문제지: 수업 중 여부와 수업 시작/끝 시각
alter table public.problem_sets add column if not exists live_on boolean not null default false;
alter table public.problem_sets add column if not exists live_at timestamptz;        -- 가장 최근 수업 시작 시각 (끝나도 남김)
alter table public.problem_sets add column if not exists live_ended_at timestamptz;
alter table public.attempts add column if not exists in_class boolean not null default false;  -- 수업 모드로 낸 응시

-- ② 펜 풀이: 제출 전에는 attempt_id 없음(학생·문항마다 한 줄), 제출하면 그 응시에 붙음
create table if not exists public.work (
  id         bigserial primary key,
  student_no text not null references public.students(student_no) on update cascade on delete cascade,
  set_id     uuid not null references public.problem_sets(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  attempt_id uuid references public.attempts(id) on delete cascade,
  data       text not null,
  updated_at timestamptz not null default now()
);
create unique index if not exists work_open_idx on public.work(student_no, set_id, problem_id) where attempt_id is null;
create index if not exists work_set_idx on public.work(set_id, updated_at);
create index if not exists work_attempt_idx on public.work(attempt_id);
alter table public.work enable row level security;
drop policy if exists work_teacher_read on public.work;
create policy work_teacher_read on public.work for select to authenticated using (public.is_teacher());
drop policy if exists work_teacher_delete on public.work;
create policy work_teacher_delete on public.work for delete to authenticated using (public.is_teacher());

-- ③ 수업 참여 기록: 누가 들어왔는지, 마지막으로 보인 때, 마지막으로 뭔가 한 때, 답한 수 · 풀이 쓴 문항 수
create table if not exists public.live_seen (
  set_id       uuid not null references public.problem_sets(id) on delete cascade,
  live_at      timestamptz not null,
  student_no   text not null references public.students(student_no) on update cascade on delete cascade,
  student_name text,
  first_at     timestamptz not null default now(),
  seen_at      timestamptz not null default now(),
  active_at    timestamptz,
  answered     int not null default 0,
  wrote        int not null default 0,
  cur          int,
  submitted_at timestamptz,
  primary key (set_id, live_at, student_no)
);
alter table public.live_seen enable row level security;
drop policy if exists live_seen_teacher_read on public.live_seen;
create policy live_seen_teacher_read on public.live_seen for select to authenticated using (public.is_teacher());

-- ④ 교사: 수업 시작/끝 (시작하면 공개도 켬)
create or replace function public.set_live(p_set_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_at timestamptz;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  if p_on then
    update problem_sets set live_on = true, live_at = now(), live_ended_at = null, is_open = true where id = p_set_id returning live_at into v_at;
  else
    update problem_sets set live_on = false, live_ended_at = now() where id = p_set_id and live_on returning live_at into v_at;
  end if;
  return jsonb_build_object('live_on', p_on, 'live_at', v_at);
end $$;
revoke all on function public.set_live(uuid, boolean) from public;
grant execute on function public.set_live(uuid, boolean) to authenticated;

-- ⑤ 학생: 공개 문제지 목록에 수업 중 여부
drop function if exists public.get_open_sets();
create function public.get_open_sets()
returns table (id uuid, title text, problem_count int, mode text, subject text, kind text, live_on boolean, live_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id), s.mode, s.subject, s.kind, s.live_on, s.live_at
  from problem_sets s
  where s.is_open
  order by s.live_on desc, s.created_at desc;
$$;
grant execute on function public.get_open_sets() to anon, authenticated;

-- ⑥ 학생: 수업 중 신호 (15초마다). 수업이 끝났는지 알려 줌 → 기기가 자동 제출
create or replace function public.live_ping(p_set_id uuid, p_student_no text, p_student_name text, p_pin text,
  p_answered int, p_wrote int, p_cur int, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  s record;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select live_on, live_at into s from problem_sets where id = p_set_id;
  if not found then return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.'); end if;
  if s.live_on then
    insert into live_seen (set_id, live_at, student_no, student_name, active_at, answered, wrote, cur)
    values (p_set_id, s.live_at, v_no, (select student_name from students where student_no = v_no),
            case when p_active then now() end, greatest(0, least(coalesce(p_answered, 0), 999)), greatest(0, least(coalesce(p_wrote, 0), 999)), p_cur)
    on conflict (set_id, live_at, student_no) do update set seen_at = now(),
      active_at = case when p_active then now() else live_seen.active_at end,
      answered = excluded.answered, wrote = excluded.wrote, cur = excluded.cur;
  end if;
  return jsonb_build_object('live_on', s.live_on, 'live_at', s.live_at);
end $$;
revoke all on function public.live_ping(uuid, text, text, text, int, int, int, boolean) from public;
grant execute on function public.live_ping(uuid, text, text, text, int, int, int, boolean) to anon, authenticated;

-- ⑦ 학생: 펜 풀이 저장 (제출 전 것만 고침, 30만 글자까지)
create or replace function public.save_work(p_set_id uuid, p_problem_id uuid, p_student_no text, p_student_name text, p_pin text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from problem_sets s join set_items i on i.set_id = s.id
                 where s.id = p_set_id and s.is_open and i.problem_id = p_problem_id) then
    return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.');
  end if;
  if char_length(coalesce(p_data, '')) > 300000 then return jsonb_build_object('error', '풀이가 너무 길어요. 일부를 지우고 다시 써 주세요.'); end if;
  if coalesce(p_data, '') = '' then
    delete from work where student_no = v_no and set_id = p_set_id and problem_id = p_problem_id and attempt_id is null;
  else
    insert into work (student_no, set_id, problem_id, data) values (v_no, p_set_id, p_problem_id, p_data)
    on conflict (student_no, set_id, problem_id) where attempt_id is null
    do update set data = excluded.data, updated_at = now();
  end if;
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function public.save_work(uuid, uuid, text, text, text, text) from public;
grant execute on function public.save_work(uuid, uuid, text, text, text, text) to anon, authenticated;

-- ⑧ 제출: 017과 같고 ▸ 수업 중(또는 끝난 지 3시간 안)이면 '3일 기다림' 없이 ▸ 펜 풀이를 이 응시에 붙임 ▸ 참여 기록에 제출 표시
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
  v_last timestamptz;
  v_from date;
  v_class boolean;
  v_live_at timestamptz;
  r record;
begin
  v_check := public.check_student(v_no, v_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select (live_on or live_ended_at > now() - interval '3 hours'), live_at into v_class, v_live_at
    from problem_sets where id = p_set_id and is_open;
  if not found then
    return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.');
  end if;
  v_class := coalesce(v_class, false) and not coalesce(p_only_wrong, false);

  perform pg_advisory_xact_lock(hashtext(v_no || '/' || p_set_id::text));
  if (select count(*) from attempts where set_id = p_set_id and student_no = v_no) >= 3 then
    return jsonb_build_object('error', '이 문제지는 3번까지만 풀 수 있어요. (처음 1번 + 다시 풀기 2번)');
  end if;
  select max(created_at) into v_last from attempts where set_id = p_set_id and student_no = v_no;
  if v_last is not null and not v_class then
    v_from := (v_last at time zone 'Asia/Seoul')::date + public.retry_days();
    if (now() at time zone 'Asia/Seoul')::date < v_from then
      return jsonb_build_object('error', '다시 풀기는 ' || extract(month from v_from)::int || '월 ' || extract(day from v_from)::int
        || '일부터 할 수 있어요. (마지막으로 푼 날부터 ' || public.retry_days() || '일 뒤)');
    end if;
  end if;

  if p_only_wrong then
    select id into v_prev from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
    if v_prev is null then return jsonb_build_object('error', '먼저 문제지를 한 번 풀어야 해요.'); end if;
  end if;

  select student_name into v_name from students where student_no = v_no;

  insert into attempts (set_id, student_no, student_name, only_wrong, in_class)
  values (p_set_id, v_no, v_name, coalesce(p_only_wrong, false), v_class) returning id into v_attempt;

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
  update work set attempt_id = v_attempt where student_no = v_no and set_id = p_set_id and attempt_id is null;
  if v_live_at is not null then
    update live_seen set submitted_at = now() where set_id = p_set_id and live_at = v_live_at and student_no = v_no;
  end if;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results, 'only_wrong', coalesce(p_only_wrong, false));
end $$;
revoke all on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean) from public;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean) to anon, authenticated;

-- ⑨ 해설 다시 보기에 내 펜 풀이도
create or replace function public.get_review(p_set_id uuid, p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  a record;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;

  select * into a from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
  if not found then return jsonb_build_object('error', '먼저 문제를 풀고 제출해야 해설을 볼 수 있어요.'); end if;

  return jsonb_build_object('score', a.score, 'total', a.total, 'created_at', a.created_at,
    'tries', (select count(*) from attempts where set_id = p_set_id and student_no = v_no),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
               'problem_id', p.id, 'label', p.label, 'category', p.category, 'kind', p.kind, 'body', p.body,
               'choices', p.choices, 'image_url', p.image_url, 'given', r.given, 'answer', p.answer,
               'explanation', p.explanation, 'is_correct', r.is_correct, 'seconds', r.seconds, 'understood', f.understood,
               'work', w.data)
             order by coalesce(i.position, 9999), r.id)
      from responses r join problems p on p.id = r.problem_id
      left join set_items i on i.set_id = p_set_id and i.problem_id = r.problem_id
      left join feedback f on f.student_no = v_no and f.problem_id = r.problem_id
      left join work w on w.attempt_id = a.id and w.problem_id = r.problem_id
      where r.attempt_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.get_review(uuid, text, text, text) from public;
grant execute on function public.get_review(uuid, text, text, text) to anon, authenticated;
