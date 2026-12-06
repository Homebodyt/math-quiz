-- 쉬운 비밀번호 막기 + 잠금 시간 점점 늘리기 (여러 번 실행해도 안전)
-- 규칙은 js/student.js 의 easyPinReason() 과 같게 유지할 것

create or replace function public.easy_pin_reason(p_pin text, p_no text)
returns text language plpgsql immutable as $$
declare
  d int[];
  i int;
  asc_ok boolean := true;
  desc_ok boolean := true;
begin
  if p_pin ~ '^(\d)\1{3}$' then return '같은 숫자만 반복한 비밀번호는 쓸 수 없습니다.'; end if;
  d := array[substr(p_pin,1,1)::int, substr(p_pin,2,1)::int, substr(p_pin,3,1)::int, substr(p_pin,4,1)::int];
  for i in 1..3 loop
    if d[i+1] <> d[i] + 1 then asc_ok := false; end if;
    if d[i+1] <> d[i] - 1 then desc_ok := false; end if;
  end loop;
  if asc_ok or desc_ok then return '1234처럼 연속된 숫자는 쓸 수 없습니다.'; end if;
  if p_pin ~ '^(\d\d)\1$' or p_pin ~ '^(\d)\1(\d)\2$' then return '1212, 1122처럼 반복되는 숫자는 쓸 수 없습니다.'; end if;
  if coalesce(p_no, '') <> '' and position(p_pin in p_no) > 0 then return '학번에 들어 있는 숫자는 쓸 수 없습니다.'; end if;
  if p_pin = any (array['1004','2580','0852','1379','1590','7410','0147','1471','2468','8642','1357','9753']) then
    return '너무 흔한 비밀번호입니다. 다른 숫자를 쓰세요.';
  end if;
  return null;
end $$;

create or replace function public.check_student(p_no text, p_name text, p_pin text, p_create boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_no   text := left(trim(coalesce(p_no, '')), 20);
  v_name text := left(trim(coalesce(p_name, '')), 30);
  v_reason text;
  v_fail int;
  s public.students%rowtype;
begin
  if v_no = '' or v_name = '' then return jsonb_build_object('error', '학번과 이름을 입력하세요.'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', '비밀번호는 숫자 4자리입니다.'); end if;

  select * into s from public.students where student_no = v_no for update;
  if not found then
    if not p_create then return jsonb_build_object('status', 'new'); end if;
    v_reason := public.easy_pin_reason(p_pin, v_no);
    if v_reason is not null then return jsonb_build_object('error', v_reason); end if;
    insert into public.students (student_no, student_name, pin_hash)
    values (v_no, v_name, crypt(p_pin, gen_salt('bf', 8)));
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
