-- 070: 동료 교사를 '이름 + 비밀번호'로 (2026-12 사용자: Supabase 대시보드에서 계정을 따로 만드는 게 번거로움)
-- 로그인 이메일은 이름에서 저절로 만듦: 'c' + (띄어쓰기 뺀 소문자 이름의 UTF-8 16진수) + '@t.mathquiz.app'
-- JS js/api.js loginEmail()과 같게. 실제로 메일이 가는 주소가 아님.

create or replace function public.colleague_email(p_name text)
 returns text language sql immutable set search_path to 'public' as $$
  select 'c' || encode(convert_to(lower(regexp_replace(coalesce(p_name, ''), '\s', '', 'g')), 'UTF8'), 'hex') || '@t.mathquiz.app'
$$;

create or replace function public.create_colleague(p_name text, p_pw text)
 returns text language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare
  n text := regexp_replace(coalesce(p_name, ''), '\s', '', 'g');
  e text;
  uid uuid := gen_random_uuid();
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  if char_length(n) < 1 or char_length(n) > 10 then raise exception '이름은 1~10글자로 넣어 주세요.'; end if;
  if n ~ '@' then raise exception '이름에는 @를 넣을 수 없어요.'; end if;
  if char_length(coalesce(p_pw, '')) < 6 then raise exception '비밀번호는 6글자 이상으로 정해 주세요.'; end if;
  e := public.colleague_email(n);
  if exists (select 1 from auth.users u where lower(u.email) = e) or exists (select 1 from public.teachers t where lower(t.email) = e) then
    raise exception '같은 이름의 동료가 이미 있어요. ''%2''처럼 다르게 넣어 주세요.', n;
  end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e, crypt(p_pw, gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('name', n), now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true), 'email', now(), now(), now());
  insert into public.teachers (email, role, name) values (e, 'viewer', n);
  return e;
end $$;

create or replace function public.reset_colleague_pw(p_email text, p_pw text)
 returns void language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  if char_length(coalesce(p_pw, '')) < 6 then raise exception '비밀번호는 6글자 이상으로 정해 주세요.'; end if;
  if not exists (select 1 from public.teachers t where lower(t.email) = e and t.role = 'viewer') then raise exception '동료 교사가 아니에요.'; end if;
  update auth.users set encrypted_password = crypt(p_pw, gen_salt('bf')), updated_at = now() where lower(email) = e;
  if not found then raise exception '아직 계정이 없어요.'; end if;
end $$;

-- 빼기: 이름으로 만든 계정은 로그인 계정까지 지움 (이메일로 만든 예전 계정은 그대로 둠)
create or replace function public.remove_colleague(p_email text)
 returns void language plpgsql security definer set search_path to 'public' as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  delete from public.teachers t where lower(t.email) = e and t.role = 'viewer';
  if found and e like '%@t.mathquiz.app' then delete from auth.users u where lower(u.email) = e; end if;
end $$;

revoke all on function public.create_colleague(text, text) from public, anon;
revoke all on function public.reset_colleague_pw(text, text) from public, anon;
revoke all on function public.remove_colleague(text) from public, anon;
grant execute on function public.create_colleague(text, text) to authenticated;
grant execute on function public.reset_colleague_pw(text, text) to authenticated;
grant execute on function public.remove_colleague(text) to authenticated;
