-- 034: 수업 모드 딴짓 감지 — 학생이 수업 화면을 떠난(다른 앱 · 홈 · 다른 탭) 기록
alter table public.live_seen add column if not exists away_since timestamptz;
alter table public.live_seen add column if not exists away_n int not null default 0;
alter table public.live_seen add column if not exists away_secs int not null default 0;

drop function if exists public.live_ping(uuid, text, text, text, int, int, int, boolean);
create or replace function public.live_ping(p_set_id uuid, p_student_no text, p_student_name text, p_pin text,
  p_answered int, p_wrote int, p_cur int, p_active boolean,
  p_away boolean default null, p_away_n int default null, p_away_secs int default null)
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
    insert into live_seen (set_id, live_at, student_no, student_name, active_at, answered, wrote, cur, away_since, away_n, away_secs)
    values (p_set_id, s.live_at, v_no, (select student_name from students where student_no = v_no),
            case when p_active then now() end, greatest(0, least(coalesce(p_answered, 0), 999)), greatest(0, least(coalesce(p_wrote, 0), 999)), p_cur,
            case when p_away then now() end, greatest(0, least(coalesce(p_away_n, 0), 9999)), greatest(0, least(coalesce(p_away_secs, 0), 86400)))
    on conflict (set_id, live_at, student_no) do update set seen_at = now(),
      active_at = case when p_active then now() else live_seen.active_at end,
      answered = excluded.answered, wrote = excluded.wrote, cur = excluded.cur,
      away_since = case when p_away then coalesce(live_seen.away_since, now()) when p_away = false then null else live_seen.away_since end,
      away_n = case when p_away_n is null then live_seen.away_n else greatest(live_seen.away_n, excluded.away_n) end,
      away_secs = case when p_away_secs is null then live_seen.away_secs else greatest(live_seen.away_secs, excluded.away_secs) end;
  end if;
  return jsonb_build_object('live_on', s.live_on, 'live_at', s.live_at);
end $$;
revoke all on function public.live_ping(uuid, text, text, text, int, int, int, boolean, boolean, int, int) from public;
grant execute on function public.live_ping(uuid, text, text, text, int, int, int, boolean, boolean, int, int) to anon, authenticated;
