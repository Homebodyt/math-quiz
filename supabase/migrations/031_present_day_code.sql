-- 031: 발표 화면을 '오늘 코드' 하나로 (2026-12 사용자 요청: 자료마다 코드를 받지 말고,
-- 코드 하나로 들어가서 교실 컴퓨터에서 수업 자료를 골라 띄우기 · 과목 탭으로 나눔)
-- 코드는 하루 하나(그날 밤 12시(한국)까지), 이미 켜져 있으면 같은 코드(동료 교사도 같은 코드).
-- 코드로 할 수 있는 것: 수업 자료 목록 · 고른 자료 보기 · 그 자료에 연결된 문제지 수업 시작/끝 · 이름 없는 상태/결과.
-- 030의 자료마다 코드(deck_code, decks.code)는 더 쓰지 않음(열은 남김). 여러 번 실행해도 안전.

alter table public.app_settings add column if not exists present_code text;
alter table public.app_settings add column if not exists present_until timestamptz;

-- 오늘 코드 보기(p_on null) · 받기(true: 이미 있으면 그대로) · 끄기(false)
create or replace function public.present_day_code(p_on boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_code text; v_until timestamptz;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  select present_code, present_until into v_code, v_until from app_settings where id = 1;
  if v_until is null or v_until <= now() then v_code := null; v_until := null; end if;
  if p_on is false then
    update app_settings set present_code = null, present_until = null where id = 1;
    return jsonb_build_object('code', null, 'code_until', null);
  end if;
  if p_on and v_code is null then
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    v_until := ((date_trunc('day', now() at time zone 'Asia/Seoul') + interval '1 day') at time zone 'Asia/Seoul');
    update app_settings set present_code = v_code, present_until = v_until where id = 1;
  end if;
  return jsonb_build_object('code', v_code, 'code_until', v_until);
end $$;

-- 코드가 맞는지 (내부용)
create or replace function public.present_code_ok(p_code text)
 returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from app_settings where id = 1 and present_code is not null
    and present_code = trim(coalesce(p_code, '')) and present_until > now());
$$;
revoke all on function public.present_code_ok(text) from public, anon, authenticated;

-- 예전(030) 자료마다 코드 함수는 없앰
drop function if exists public.present_open(text);
drop function if exists public.present_live(text, boolean);
drop function if exists public.present_status(text);
drop function if exists public.present_result(text);

-- 발표 화면 열기: 수업 자료 목록 (과목은 연결 문제지의 과목, 없으면 null → 화면에서 '기타')
create or replace function public.present_open(p_code text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if (select count(*) from present_tries where at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', '코드를 여러 번 잘못 넣어서 잠시 막혔어요. 몇 분 뒤에 다시 해 주세요.');
  end if;
  if not public.present_code_ok(p_code) then
    insert into present_tries default values;
    delete from present_tries where at < now() - interval '1 day';
    return jsonb_build_object('error', '코드가 맞지 않거나 시간이 지났어요. 선생님 화면의 코드를 확인해 주세요.');
  end if;
  return jsonb_build_object('code_until', (select present_until from app_settings where id = 1),
    'decks', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'n', jsonb_array_length(d.pages),
        'thumb', d.pages->>0, 'subject', s.subject, 'set_title', s.title) order by d.created_at desc)
      from decks d left join problem_sets s on s.id = d.set_id), '[]'::jsonb));
end $$;

-- 고른 자료 (내부용: 코드 확인 + 자료)
create or replace function public.present_pick(p_code text, p_deck uuid)
 returns public.decks language sql stable security definer set search_path to 'public' as $$
  select d.* from decks d where d.id = p_deck and public.present_code_ok(p_code);
$$;
revoke all on function public.present_pick(text, uuid) from public, anon, authenticated;

create or replace function public.present_deck(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null then return jsonb_build_object('error', '수업 자료를 찾을 수 없어요. 목록에서 다시 골라 주세요.'); end if;
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('id', d.id, 'title', d.title, 'pages', d.pages,
    'set', case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title) end);
end $$;

-- 연결된 문제지 수업 시작/끝
create or replace function public.present_live(p_code text, p_deck uuid, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; v_at timestamptz;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  if p_on then
    update problem_sets set live_on = true, live_at = now(), live_ended_at = null, is_open = true where id = d.set_id returning live_at into v_at;
  else
    update problem_sets set live_on = false, live_ended_at = now() where id = d.set_id and live_on returning live_at into v_at;
  end if;
  return jsonb_build_object('live_on', p_on, 'live_at', v_at);
end $$;

-- 수업 상태 (이름 없이 숫자만)
create or replace function public.present_status(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets; v_total int; v_in int; v_done int; v_sub int; v_res int;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('set', null); end if;
  select * into s from problem_sets where id = d.set_id;
  select count(*) into v_total from set_items where set_id = d.set_id;
  select count(*), count(*) filter (where ls.submitted_at is not null or ls.answered >= v_total), count(*) filter (where ls.submitted_at is not null)
    into v_in, v_done, v_sub
    from live_seen ls where ls.set_id = d.set_id and ls.live_at = s.live_at;
  select count(*) into v_res from attempts a where a.set_id = d.set_id and a.in_class and s.live_at is not null and a.created_at >= s.live_at;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'live_on', s.live_on, 'live_at', s.live_at,
    'total', v_total, 'joined', v_in, 'done', v_done, 'submitted', v_sub, 'results', v_res);
end $$;

-- 마지막 수업의 문항별 정답률 + 많이 쓴 오답 (이름 없이)
create or replace function public.present_result(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('title', s.title,
    'students', (select count(*) from attempts a where a.set_id = s.id and a.in_class and a.created_at >= s.live_at),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('label', coalesce(p.label, si.position::text), 'kind', p.kind, 'choices', p.choices,
        'n', st.n, 'ok', st.ok, 'wrong', st.wrong) order by si.position)
      from set_items si join problems p on p.id = si.problem_id
      cross join lateral (
        select count(*) n, count(*) filter (where r.is_correct) ok,
          (select coalesce(jsonb_agg(jsonb_build_object('given', w.given, 'n', w.c) order by w.c desc), '[]'::jsonb) from (
             select r2.given, count(*) c from responses r2 join attempts a2 on a2.id = r2.attempt_id
             where r2.problem_id = p.id and a2.set_id = s.id and a2.in_class and a2.created_at >= s.live_at
               and not r2.is_correct and coalesce(r2.carried, false) = false and coalesce(trim(r2.given), '') <> ''
             group by r2.given order by count(*) desc limit 3) w) wrong
        from responses r join attempts a on a.id = r.attempt_id
        where r.problem_id = p.id and a.set_id = s.id and a.in_class and a.created_at >= s.live_at and coalesce(r.carried, false) = false
      ) st
      where si.set_id = s.id), '[]'::jsonb));
end $$;

grant execute on function public.present_day_code(boolean) to authenticated;
grant execute on function public.present_open(text) to anon, authenticated;
grant execute on function public.present_deck(text, uuid) to anon, authenticated;
grant execute on function public.present_live(text, uuid, boolean) to anon, authenticated;
grant execute on function public.present_status(text, uuid) to anon, authenticated;
grant execute on function public.present_result(text, uuid) to anon, authenticated;
