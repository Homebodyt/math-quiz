-- 051: 풀이 시작 · 풀이 끝 (2026-12 사용자와 의논: 학생이 들어오는 때마다 시작 시각이 제각각 → 교사가 [풀이 시작]을 눌러야 문제가 열림,
-- [풀이 끝]을 누르면 10초 뒤 마감(다시 누르면 바로, [취소]도 됨). 마감 시각은 서버 기준(기기 시계와 상관없음)).
-- 단계: 수업 시작 → wait(대기, 문제 안 보임) → solve(풀이 중) → closing(마감 카운트다운) → closed(마감, 학생 기기가 쓴 데까지 제출)
-- 수업을 새로 시작하면 다시 wait. 여러 번 실행해도 안전.
alter table public.problem_sets add column if not exists solve_at timestamptz;
alter table public.problem_sets add column if not exists solve_end_at timestamptz;

create or replace function public.solve_phase(s public.problem_sets)
 returns text language sql stable set search_path to 'public' as $$
  select case
    when not coalesce(s.live_on, false) then null
    when s.solve_at is null or s.live_at is null or s.solve_at < s.live_at then 'wait'
    when s.solve_end_at is null or s.solve_end_at < s.solve_at then 'solve'
    when s.solve_end_at > now() then 'closing'
    else 'closed' end;
$$;
create or replace function public.solve_end_in(s public.problem_sets)
 returns numeric language sql stable set search_path to 'public' as $$
  select case when public.solve_phase(s) = 'closing' then round(greatest(0, extract(epoch from s.solve_end_at - now()))::numeric, 1) end;
$$;

-- 단계 바꾸기 (교사 화면 · 발표 화면 같이 씀): start · end(10초 뒤, 이미 카운트다운 중이면 바로) · now(바로) · cancel
create or replace function public.solve_act_core(p_set_id uuid, p_act text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare s problem_sets; ph text;
begin
  select * into s from problem_sets where id = p_set_id for update;
  if not found then return jsonb_build_object('error', '문제지를 찾을 수 없어요.'); end if;
  if not coalesce(s.live_on, false) then return jsonb_build_object('error', '수업 중일 때만 할 수 있어요.'); end if;
  ph := public.solve_phase(s);
  if p_act = 'start' then
    update problem_sets set solve_at = greatest(now(), live_at), solve_end_at = null, explain_at = null, focus_pid = null, focus_reveal = false where id = p_set_id;
  elsif p_act = 'end' and ph in ('solve', 'closing') then
    update problem_sets set solve_end_at = case when ph = 'closing' then now() else now() + interval '10 seconds' end where id = p_set_id;
  elsif p_act = 'now' and ph in ('solve', 'closing') then
    update problem_sets set solve_end_at = now() where id = p_set_id;
  elsif p_act = 'cancel' and ph = 'closing' then
    update problem_sets set solve_end_at = null where id = p_set_id;
  end if;
  select * into s from problem_sets where id = p_set_id;
  return jsonb_build_object('phase', public.solve_phase(s), 'end_in', public.solve_end_in(s));
end $$;
revoke all on function public.solve_act_core(uuid, text) from public, anon, authenticated;

create or replace function public.set_solve(p_set_id uuid, p_act text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  return public.solve_act_core(p_set_id, p_act);
end $$;
revoke all on function public.set_solve(uuid, text) from public;
grant execute on function public.set_solve(uuid, text) to authenticated;

create or replace function public.present_solve(p_code text, p_deck uuid, p_act text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  return public.solve_act_core(d.set_id, p_act);
end $$;
grant execute on function public.present_solve(text, uuid, text) to anon, authenticated;

-- 수업 시작하면 대기부터
create or replace function public.set_live(p_set_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_at timestamptz;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  if p_on then
    update problem_sets set live_on = true, live_at = now(), live_ended_at = null, is_open = true, solve_at = null, solve_end_at = null where id = p_set_id returning live_at into v_at;
  else
    update problem_sets set live_on = false, live_ended_at = now() where id = p_set_id and live_on returning live_at into v_at;
  end if;
  return jsonb_build_object('live_on', p_on, 'live_at', v_at);
end $$;

create or replace function public.present_live(p_code text, p_deck uuid, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; v_at timestamptz;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  if p_on then
    update problem_sets set live_on = true, live_at = now(), live_ended_at = null, is_open = true, solve_at = null, solve_end_at = null where id = d.set_id returning live_at into v_at;
  else
    update problem_sets set live_on = false, live_ended_at = now() where id = d.set_id and live_on returning live_at into v_at;
  end if;
  return jsonb_build_object('live_on', p_on, 'live_at', v_at);
end $$;

-- 설명을 시작하면 풀이는 마감
create or replace function public.present_explain(p_code text, p_deck uuid, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  select * into s from problem_sets where id = d.set_id;
  if p_on and not coalesce(s.live_on, false) then return jsonb_build_object('error', '수업 중일 때만 설명을 시작할 수 있어요.'); end if;
  update problem_sets set explain_at = case when p_on then now() else null end, focus_pid = null, focus_reveal = false,
    solve_end_at = case when p_on and public.solve_phase(s) in ('solve', 'closing') then now() else solve_end_at end
   where id = d.set_id;
  return jsonb_build_object('explain', p_on);
end $$;

-- 대기 중에는 문제를 주지 않음 (혼자 풀기로 미리 보는 것도 막음)
create or replace function public.get_set_problems(p_set_id uuid)
 returns table(id uuid, "position" integer, category text, kind text, body text, choices jsonb, image_url text, label text, hints jsonb)
 language sql stable security definer set search_path to 'public'
as $function$
  select p.id, i.position, p.category, p.kind, p.body, p.choices, p.image_url, p.label, p.hints
  from set_items i
  join problems p on p.id = i.problem_id
  join problem_sets s on s.id = i.set_id
  where i.set_id = p_set_id and s.is_open and coalesce(public.solve_phase(s), '') <> 'wait'
  order by i.position;
$function$;

-- 학생: 단계 · 마감까지 남은 초도 같이
create or replace function public.get_live_focus(p_set_id uuid)
 returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((select jsonb_build_object('live_on', s.live_on, 'live_at', s.live_at,
      'phase', public.solve_phase(s), 'end_in', public.solve_end_in(s),
      'explain', coalesce(s.live_on and s.explain_at > s.live_at, false),
      'focus', case when s.live_on and s.explain_at > s.live_at then s.focus_pid end,
      'reveal', coalesce(s.live_on and s.explain_at > s.live_at and s.focus_reveal, false))
    from problem_sets s where s.id = p_set_id and s.is_open), jsonb_build_object('live_on', false, 'explain', false));
$$;

-- 발표 화면: 단계 · 남은 초 · 진행 막대(들어온 학생이 답한 문항 수 합)
create or replace function public.present_status(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets; v_total int; v_in int; v_done int; v_sub int; v_res int; v_ans int;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('set', null); end if;
  select * into s from problem_sets where id = d.set_id;
  select count(*) into v_total from set_items where set_id = d.set_id;
  select count(*), count(*) filter (where ls.submitted_at is not null or ls.answered >= v_total), count(*) filter (where ls.submitted_at is not null),
         coalesce(sum(case when ls.submitted_at is not null then v_total else least(ls.answered, v_total) end), 0)
    into v_in, v_done, v_sub, v_ans
    from live_seen ls where ls.set_id = d.set_id and ls.live_at = s.live_at;
  select count(*) into v_res from attempts a where a.set_id = d.set_id and a.in_class and s.live_at is not null and a.created_at >= s.live_at;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'live_on', s.live_on, 'live_at', s.live_at,
    'total', v_total, 'joined', v_in, 'done', v_done, 'submitted', v_sub, 'results', v_res, 'answered', v_ans,
    'phase', public.solve_phase(s), 'end_in', public.solve_end_in(s),
    'explain', coalesce(s.live_on and s.explain_at > s.live_at, false));
end $$;

-- 학생 신호에도 단계를 돌려줌 (15초마다 · 무언가 하면 5초 안에)
create or replace function public.live_ping(p_set_id uuid, p_student_no text, p_student_name text, p_pin text,
  p_answered int, p_wrote int, p_cur int, p_active boolean,
  p_away boolean default null, p_away_n int default null, p_away_secs int default null, p_pen boolean default null, p_solved int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  s problem_sets;
  v_solved int := case when p_solved is null then null else greatest(0, least(p_solved, 999)) end;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select * into s from problem_sets where id = p_set_id;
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
  return jsonb_build_object('live_on', s.live_on, 'live_at', s.live_at, 'phase', public.solve_phase(s), 'end_in', public.solve_end_in(s));
end $$;
grant execute on function public.live_ping(uuid, text, text, text, int, int, int, boolean, boolean, int, int, boolean, int) to anon, authenticated;
