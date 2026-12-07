-- 학생 로그인: 학번 · 이름 · 비밀번호가 모두 맞아야 함 (예전엔 이름은 확인하지 않았음) (여러 번 실행해도 안전)
-- 이름은 교사가 등록·수정한 이름과 비교(띄어쓰기 무시). 비밀번호를 초기화한 학생이 새 비밀번호를 정할 때도 이름이 맞아야 함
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

  -- 등록된 학생이면 이름도 맞아야 함(띄어쓰기는 무시). 비밀번호를 확인하기 전에 거르고, 틀린 횟수에는 넣지 않음
  if v_exists and regexp_replace(s.student_name, '\s', '', 'g') <> regexp_replace(v_name, '\s', '', 'g') then
    return jsonb_build_object('error', '학번과 이름이 등록된 정보와 맞지 않아요. 학번과 이름을 다시 확인하세요.');
  end if;
  if not v_exists or s.pin_hash is null then
    -- 처음 온 학생은 가입 기간에만, 비밀번호를 초기화한 학생은 언제든 새로 정할 수 있음
    if not v_exists and not public.signup_open() then
      return jsonb_build_object('error', '지금은 새로 가입할 수 없어요. 처음 왔다면 선생님께 말씀하세요. (학번을 잘못 넣지 않았는지도 확인하세요)');
    end if;
    if not p_create then return jsonb_build_object('status', 'new'); end if;
    v_reason := public.easy_pin_reason(p_pin, v_no);
    if v_reason is not null then return jsonb_build_object('error', v_reason); end if;
    if v_exists then
      update public.students set pin_hash = crypt(p_pin, gen_salt('bf', 8)),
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
    update public.students set failed_count = 0, locked_until = null where student_no = v_no;  -- 이름은 등록된 것 유지 (교사가 고친 이름이 덮이지 않게)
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
