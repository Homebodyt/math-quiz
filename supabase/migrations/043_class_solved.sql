-- 043: 수업 참여 점수 '문제 풀기'는 5초 넘게 보고 낸 답만 셈 (2026-12 사용자: 다 찍은 답은 푼 걸로 안 쳐야)
-- live_seen.solved = 그 문제를 5초 넘게 본 뒤 낸 답의 수(학생 기기가 셈). null이면 예전 기록 → answered로 계산. 여러 번 실행해도 안전.
alter table public.live_seen add column if not exists solved int;

drop function if exists public.live_ping(uuid, text, text, text, int, int, int, boolean, boolean, int, int, boolean);
create or replace function public.live_ping(p_set_id uuid, p_student_no text, p_student_name text, p_pin text,
  p_answered int, p_wrote int, p_cur int, p_active boolean,
  p_away boolean default null, p_away_n int default null, p_away_secs int default null, p_pen boolean default null, p_solved int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  s record;
  v_solved int := case when p_solved is null then null else greatest(0, least(p_solved, 999)) end;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select live_on, live_at into s from problem_sets where id = p_set_id;
  if not found then return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.'); end if;
  if s.live_on then
    insert into live_seen (set_id, live_at, student_no, student_name, active_at, answered, wrote, cur, away_since, away_n, away_secs, pen, solved)
    values (p_set_id, s.live_at, v_no, (select student_name from students where student_no = v_no),
            case when p_active then now() end, greatest(0, least(coalesce(p_answered, 0), 999)), greatest(0, least(coalesce(p_wrote, 0), 999)), p_cur,
            case when p_away then now() end, greatest(0, least(coalesce(p_away_n, 0), 9999)), greatest(0, least(coalesce(p_away_secs, 0), 86400)), p_pen,
            v_solved)
    on conflict (set_id, live_at, student_no) do update set seen_at = now(),
      active_at = case when p_active then now() else live_seen.active_at end,
      answered = excluded.answered, wrote = excluded.wrote, cur = excluded.cur,
      away_since = case when p_away then coalesce(live_seen.away_since, now()) when p_away = false then null else live_seen.away_since end,
      away_n = case when p_away_n is null then live_seen.away_n else greatest(live_seen.away_n, excluded.away_n) end,
      away_secs = case when p_away_secs is null then live_seen.away_secs else greatest(live_seen.away_secs, excluded.away_secs) end,
      pen = coalesce(p_pen, live_seen.pen),
      solved = coalesce(v_solved, live_seen.solved);
  end if;
  return jsonb_build_object('live_on', s.live_on, 'live_at', s.live_at);
end $$;
grant execute on function public.live_ping(uuid, text, text, text, int, int, int, boolean, boolean, int, int, boolean, int) to anon, authenticated;

-- ② 학생 본인 수업 참여 기록(최근 120일, 30개): [문제지 제목, 수업 시작, 들어온 때, 답한 수, 풀이 쓴 수, 화면 벗어난 수, 펜 기기?, 문항 수, 5초 넘게 보고 답한 수]
create or replace function public.get_my_class_log(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return jsonb_build_object('rows', coalesce((select jsonb_agg(r order by r ->> 1 desc) from (
    select jsonb_build_array(ps.title, l.live_at, l.first_at, l.answered, l.wrote, l.away_n, l.pen,
             (select count(*) from set_items si where si.set_id = l.set_id), l.solved) r
      from live_seen l join problem_sets ps on ps.id = l.set_id
     where l.student_no = v_no and l.live_at > now() - interval '120 days'
     order by l.live_at desc limit 30) t), '[]'::jsonb));
end $$;
revoke all on function public.get_my_class_log(text, text, text) from public;
grant execute on function public.get_my_class_log(text, text, text) to anon, authenticated;

