-- 학생 가입 기간: 교사가 '가입 받기'를 열면 24시간 뒤 저절로 닫힘 (여러 번 실행해도 안전)
-- 비밀번호 초기화는 학생 행을 지우지 않고 pin_hash 를 비움 → 가입 기간이 아니어도 본인이 새 비밀번호를 정할 수 있음

alter table public.students alter column pin_hash drop not null;

create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  signup_until timestamptz
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
alter table public.app_settings enable row level security;
drop policy if exists teacher_all on public.app_settings;
create policy teacher_all on public.app_settings for all to authenticated using (public.is_teacher()) with check (public.is_teacher());

create or replace function public.signup_open() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select signup_until > now() from app_settings where id = 1), false);
$$;
revoke all on function public.signup_open() from public, anon;

-- 교사: 가입 받기 열기(24시간) / 닫기. 닫히는 시각을 돌려줌 (닫으면 null)
create or replace function public.set_signup(p_open boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  insert into app_settings (id) values (1) on conflict (id) do nothing;
  update app_settings set signup_until = case when p_open then now() + interval '1 day' end where id = 1
  returning signup_until into v;
  return v;
end $$;
revoke all on function public.set_signup(boolean) from public, anon;
grant execute on function public.set_signup(boolean) to authenticated;

-- 교사: 학생 목록 (비밀번호 해시는 내보내지 않음)
create or replace function public.list_students()
returns table (student_no text, student_name text, created_at timestamptz, has_pin boolean, locked boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  return query select s.student_no, s.student_name, s.created_at, s.pin_hash is not null,
                      coalesce(s.locked_until > now(), false)
               from students s order by s.student_no;
end $$;
revoke all on function public.list_students() from public, anon;
grant execute on function public.list_students() to authenticated;

-- 본인 확인: 처음 가입은 가입 기간에만
create or replace function public.check_student(p_no text, p_name text, p_pin text, p_create boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_no   text := left(trim(coalesce(p_no, '')), 20);
  v_name text := left(trim(coalesce(p_name, '')), 30);
  v_reason text;
  v_fail int;
  v_exists boolean;
  s public.students%rowtype;
begin
  if v_no = '' or v_name = '' then return jsonb_build_object('error', '학번과 이름을 입력하세요.'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', '비밀번호는 숫자 4자리입니다.'); end if;

  select * into s from public.students where student_no = v_no for update;
  v_exists := found;
  if not v_exists or s.pin_hash is null then
    -- 처음 온 학생은 가입 기간에만, 비밀번호를 초기화한 학생은 언제든 새로 정할 수 있음
    if not v_exists and not public.signup_open() then
      return jsonb_build_object('error', '지금은 새로 가입할 수 없어요. 처음 왔다면 선생님께 말씀하세요. (학번을 잘못 넣지 않았는지도 확인하세요)');
    end if;
    if not p_create then return jsonb_build_object('status', 'new'); end if;
    v_reason := public.easy_pin_reason(p_pin, v_no);
    if v_reason is not null then return jsonb_build_object('error', v_reason); end if;
    if v_exists then
      update public.students set student_name = v_name, pin_hash = crypt(p_pin, gen_salt('bf', 8)),
             failed_count = 0, locked_until = null where student_no = v_no;
    else
      insert into public.students (student_no, student_name, pin_hash)
      values (v_no, v_name, crypt(p_pin, gen_salt('bf', 8)));
    end if;
    return jsonb_build_object('status', 'ok');
  end if;

  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('error', '비밀번호를 여러 번 틀려서 잠겼습니다. '
      || ceil(extract(epoch from s.locked_until - now()) / 60)::int || '분 뒤에 다시 시도하거나 선생님께 초기화를 부탁하세요.');
  end if;

  if s.pin_hash = crypt(p_pin, s.pin_hash) then
    update public.students set failed_count = 0, locked_until = null, student_name = v_name where student_no = v_no;
    return jsonb_build_object('status', 'ok');
  end if;

  -- 틀린 횟수는 맞힐 때까지 누적: 5번째 10분, 10·15·…번째 1시간 잠금
  v_fail := s.failed_count + 1;
  update public.students
     set failed_count = v_fail,
         locked_until = case when v_fail % 5 = 0
                             then now() + case when v_fail >= 10 then interval '1 hour' else interval '10 minutes' end
                        end
   where student_no = v_no;
  if v_fail % 5 = 0 then
    return jsonb_build_object('error', '비밀번호를 ' || v_fail || '번 틀려서 '
      || case when v_fail >= 10 then '1시간' else '10분' end
      || ' 동안 잠겼습니다. 잊어버렸다면 선생님께 초기화를 부탁하세요.');
  end if;
  return jsonb_build_object('error', '비밀번호가 맞지 않습니다. (' || (5 - v_fail % 5) || '번 더 틀리면 잠깁니다)');
end $$;
revoke all on function public.check_student(text, text, text, boolean) from public;
grant execute on function public.check_student(text, text, text, boolean) to anon, authenticated;
