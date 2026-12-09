-- 032: 수업 자료 '최근에 띄운 자료' (2026-12 사용자 요청: 교실 컴퓨터 고르기 화면 맨 위에
-- 마지막으로 띄운 자료 ±2차시, 5개). 어느 교실 컴퓨터에서 띄웠든 같게 보이도록 서버에 기록.
-- 여러 번 실행해도 안전.
alter table public.decks add column if not exists last_shown_at timestamptz;

-- 목록에 last_shown_at 추가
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
        'thumb', d.pages->>0, 'subject', s.subject, 'set_title', s.title, 'last_shown_at', d.last_shown_at) order by d.created_at desc)
      from decks d left join problem_sets s on s.id = d.set_id), '[]'::jsonb));
end $$;

-- 자료를 열 때 띄운 시각 기록 (stable → volatile)
drop function if exists public.present_deck(text, uuid);
create function public.present_deck(p_code text, p_deck uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null then return jsonb_build_object('error', '수업 자료를 찾을 수 없어요. 목록에서 다시 골라 주세요.'); end if;
  update decks set last_shown_at = now() where id = d.id;
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('id', d.id, 'title', d.title, 'pages', d.pages,
    'set', case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title) end);
end $$;
grant execute on function public.present_deck(text, uuid) to anon, authenticated;
