-- 065: 폰 리모컨 (2026-12 사용자와 고른 A안)
-- 교실 컴퓨터(칠판)가 지금 보이는 장을 올리고(present_sync), 선생님 폰(remote.html)이 같은 발표 코드로 1초마다 받아 봄(present_remote_get).
-- 폰에서 ◀ ▶를 누르면 명령 번호가 올라가고(present_remote_cmd), 칠판이 그걸 보고 장을 넘김(present_board_poll).
-- 판서 메모 · 예제 정답은 폰에만 보임(칠판 화면에는 안 그림). 코드가 열쇠(다른 present_* 함수와 같음), 교사마다 한 줄.

create table if not exists public.present_remote (
  email text primary key,
  deck_id uuid,
  pos jsonb,
  pos_at timestamptz,
  cmd text,
  cmd_n int not null default 0,
  remote_at timestamptz
);
alter table public.present_remote enable row level security;
revoke all on public.present_remote from anon, authenticated;

-- 칠판: 지금 장 올리기
create or replace function public.present_sync(p_code text, p_deck uuid, p_pos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text := public.present_code_owner(p_code);
begin
  if v_email is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  if octet_length(coalesce(p_pos, '{}'::jsonb)::text) > 30000 then return jsonb_build_object('error', '너무 커요.'); end if;
  insert into present_remote (email, deck_id, pos, pos_at) values (v_email, p_deck, p_pos, now())
  on conflict (email) do update set deck_id = excluded.deck_id, pos = excluded.pos, pos_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 칠판: 폰 명령 받기 (읽기만) → { n, cmd, remote: 최근 1분 안에 폰이 봤는지 }
create or replace function public.present_board_poll(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_email text := public.present_code_owner(p_code); r present_remote;
begin
  if v_email is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  select * into r from present_remote where email = v_email;
  return jsonb_build_object('n', coalesce(r.cmd_n, 0), 'cmd', r.cmd, 'remote', coalesce(r.remote_at > now() - interval '1 minute', false));
end $$;

-- 폰: 칠판이 보여 주는 장 받기 (받을 때마다 '폰 연결됨' 시각 기록)
create or replace function public.present_remote_get(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text; r present_remote;
begin
  if (select count(*) from present_tries where at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', '코드를 여러 번 잘못 넣어서 잠시 막혔어요. 몇 분 뒤에 다시 해 주세요.');
  end if;
  v_email := public.present_code_owner(p_code);
  if v_email is null then
    insert into present_tries default values;
    return jsonb_build_object('error', '코드가 맞지 않거나 시간이 지났어요. 선생님 화면의 코드를 확인해 주세요.');
  end if;
  insert into present_remote (email, remote_at) values (v_email, now())
  on conflict (email) do update set remote_at = now()
  returning * into r;
  return jsonb_build_object('deck_id', r.deck_id, 'pos', r.pos, 'age', extract(epoch from now() - r.pos_at)::int, 'n', r.cmd_n);
end $$;

-- 폰: ◀ ▶
create or replace function public.present_remote_cmd(p_code text, p_cmd text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text := public.present_code_owner(p_code); v_n int;
begin
  if v_email is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  if p_cmd not in ('next', 'prev') then return jsonb_build_object('error', '알 수 없는 명령'); end if;
  insert into present_remote (email, cmd, cmd_n, remote_at) values (v_email, p_cmd, 1, now())
  on conflict (email) do update set cmd = p_cmd, cmd_n = present_remote.cmd_n + 1, remote_at = now()
  returning cmd_n into v_n;
  return jsonb_build_object('n', v_n);
end $$;

grant execute on function public.present_sync(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.present_board_poll(text) to anon, authenticated;
grant execute on function public.present_remote_get(text) to anon, authenticated;
grant execute on function public.present_remote_cmd(text, text) to anon, authenticated;
