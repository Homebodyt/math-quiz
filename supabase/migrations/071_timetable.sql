-- 071: 내 시간표 (여러 번 실행해도 안전, 070 다음)
-- 2026-12 사용자: 교무실 처음 화면에 오늘 수업 시간표 + 지금 · 다음 수업 안내.
-- 교사마다 따로(로그인 이메일), 월~금 × 1~7교시. 반 = 수업반('g:id') 또는 학번 반(앞 3자리 '203') 또는 직접 쓴 글('').
-- 교실(room)은 반 이름과 다를 때만(예: A반인데 3-5 교실). 표는 직접 접근 없음 → 함수로만.

create table if not exists public.timetable (
  email text not null,
  dow smallint not null check (dow between 1 and 5),
  period smallint not null check (period between 1 and 7),
  subject text not null check (char_length(subject) between 1 and 20),
  cls_key text not null default '' check (char_length(cls_key) <= 40),
  cls text not null check (char_length(cls) between 1 and 20),
  room text not null default '' check (char_length(room) <= 20),
  primary key (email, dow, period)
);
alter table public.timetable enable row level security;

-- 그 반이 그 과목에서 마지막으로 수업 모드로 푼 문제지 (제목 · 시각)
create or replace function public.tt_last_lesson(p_key text, p_subject text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('title', ps.title, 'at', max(a.created_at))
  from attempts a join problem_sets ps on ps.id = a.set_id
  where a.in_class and coalesce(ps.subject, '확률과 통계') = p_subject
    and case when p_key like 'g:%' then a.student_no in (select m.student_no from class_members m where m.group_id::text = substr(p_key, 3))
             when p_key ~ '^\d{3}$' then left(a.student_no, 3) = p_key
             else false end
  group by ps.id, ps.title order by max(a.created_at) desc limit 1
$$;
revoke all on function public.tt_last_lesson(text, text) from public, anon, authenticated;

-- 내 시간표 + 칸마다 그 반의 지난 수업
create or replace function public.get_timetable()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('dow', t.dow, 'period', t.period, 'subject', t.subject, 'cls_key', t.cls_key,
      'cls', t.cls, 'room', t.room, 'last', public.tt_last_lesson(t.cls_key, t.subject)) order by t.dow, t.period)
    from timetable t where t.email = v_email), '[]'::jsonb);
end $$;
revoke all on function public.get_timetable() from public, anon;
grant execute on function public.get_timetable() to authenticated;

-- 한 칸 넣기 · 바꾸기 (p_subject가 비면 비우기)
create or replace function public.save_timetable(p_dow int, p_period int, p_subject text, p_key text, p_cls text, p_room text)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_subj text := left(trim(coalesce(p_subject, '')), 20); v_cls text := left(trim(coalesce(p_cls, '')), 20);
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  if p_dow not between 1 and 5 or p_period not between 1 and 7 then raise exception '요일 · 교시가 맞지 않아요.'; end if;
  if v_subj = '' then delete from timetable where email = v_email and dow = p_dow and period = p_period; return; end if;
  if v_cls = '' then raise exception '반을 골라 주세요.'; end if;
  insert into timetable (email, dow, period, subject, cls_key, cls, room)
  values (v_email, p_dow, p_period, v_subj, left(coalesce(p_key, ''), 40), v_cls, left(trim(coalesce(p_room, '')), 20))
  on conflict (email, dow, period) do update set subject = excluded.subject, cls_key = excluded.cls_key, cls = excluded.cls, room = excluded.room;
end $$;
revoke all on function public.save_timetable(int, int, text, text, text, text) from public, anon;
grant execute on function public.save_timetable(int, int, text, text, text, text) to authenticated;
