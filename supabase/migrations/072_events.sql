-- 072: 시험 · 수행평가 일정 (여러 번 실행해도 안전, 071 다음)
-- 2026-12 사용자: 교사가 시험 · 수행평가 일정을 넣으면 학생 처음 화면에 '다가오는 일정'(D-day)으로.
-- targets: 비면 모든 학생, 'y:3'(학년) · 'c:302'(학번 반) · 'g:수업반id' 중 하나라도 맞으면 보임
-- 시험 범위: units(단원 이름, config UNIT_TYPES) · set_ids(차시 문제지) → 학생 화면이 범위 유형을 골라 약한 유형 연습으로 이어 줌

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'exam' check (kind in ('exam', 'task', 'etc')),
  title text not null check (char_length(title) between 1 and 40),
  subject text not null default '' check (char_length(subject) <= 20),
  day date not null,
  period smallint check (period between 1 and 7),
  note text not null default '' check (char_length(note) <= 60),
  targets text[] not null default '{}',
  units text[] not null default '{}',
  set_ids uuid[] not null default '{}',
  created_by text not null default coalesce(auth.jwt() ->> 'email', ''),
  created_at timestamptz not null default now()
);
create index if not exists events_day on public.events (day);
alter table public.events enable row level security;
drop policy if exists teacher_read on public.events;
drop policy if exists owner_all on public.events;
create policy teacher_read on public.events for select to authenticated using (public.is_teacher());
create policy owner_all on public.events for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- 학생: 오늘(한국)부터 30일 안의 내 일정 + 앞으로 열릴 수행평가 제출 예약
create or replace function public.get_my_events(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_keys text[];
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  v_keys := array['y:' || left(v_no, 1), 'c:' || left(v_no, 3)]
         || coalesce((select array_agg('g:' || m.group_id::text) from class_members m where m.student_no = v_no), '{}');
  return jsonb_build_object(
    'today', v_today,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'title', e.title, 'subject', e.subject, 'day', e.day, 'period', e.period, 'note', e.note,
        'units', e.units,
        'types', coalesce((select jsonb_agg(distinct p.category) from set_items si join problems p on p.id = si.problem_id
                           where si.set_id = any(e.set_ids)), '[]'::jsonb))
        order by e.day, e.period nulls first)
      from events e
      where e.day between v_today and v_today + 30
        and (cardinality(e.targets) = 0 or e.targets && v_keys)), '[]'::jsonb),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'subject', x.subject, 's', x.s, 'e', x.e) order by x.s)
      from (select t.id, t.title, t.subject, w.s, w.e
            from tasks t, lateral (select (j ->> 's')::timestamptz s, (j ->> 'e')::timestamptz e
                                   from jsonb_array_elements(coalesce(t.windows, '[]'::jsonb)) j
                                   where (j ->> 's')::timestamptz > now()
                                     and (j ->> 's')::timestamptz < now() + interval '31 days'
                                   order by 1 limit 1) w
            where not public.task_is_open(t)) x), '[]'::jsonb));
end $$;
revoke all on function public.get_my_events(text, text, text) from public;
grant execute on function public.get_my_events(text, text, text) to anon, authenticated;
