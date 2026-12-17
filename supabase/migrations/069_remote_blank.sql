-- 069 (2026-12 사용자: 오른쪽 판서 칸 대신 필요할 때 '빈 화면'): 폰 리모컨에서 칠판 빈 화면 켜기 · 끄기 명령 추가
create or replace function public.present_remote_cmd(p_code text, p_cmd text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me text := lower(coalesce(auth.jwt() ->> 'email', '')); v_email text; v_n int;
begin
  if not public.is_teacher() then return jsonb_build_object('error', '교무실에 로그인한 선생님만 쓸 수 있어요.'); end if;
  v_email := public.present_code_owner(p_code);
  if v_email is null or lower(v_email) <> v_me then return jsonb_build_object('error', '오늘 발표 코드가 꺼져 있거나 시간이 지났어요.'); end if;
  if p_cmd not in ('next', 'prev', 'blank', 'unblank') then return jsonb_build_object('error', '알 수 없는 명령'); end if;
  insert into present_remote (email, cmd, cmd_n, remote_at) values (v_email, p_cmd, 1, now())
  on conflict (email) do update set cmd = p_cmd, cmd_n = present_remote.cmd_n + 1, remote_at = now()
  returning cmd_n into v_n;
  return jsonb_build_object('n', v_n);
end $$;

revoke all on function public.present_remote_cmd(text, text) from public, anon;
grant execute on function public.present_remote_cmd(text, text) to authenticated;
