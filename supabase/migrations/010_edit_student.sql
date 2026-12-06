-- 교사가 학생 학번·이름 고치기 (여러 번 실행해도 안전)
-- 학번을 고치면 그 학생의 풀이 기록(attempts)도 함께 새 학번·이름으로 옮김
-- 로그인·제출 때는 등록된 이름을 그대로 씀 (교사가 고친 이름이 학생 입력으로 덮이지 않게)

create or replace function public.update_student(p_old_no text, p_new_no text, p_new_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_no   text := left(trim(coalesce(p_new_no, '')), 20);
  v_name text := left(trim(coalesce(p_new_name, '')), 30);
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  if v_no = '' or v_name = '' then raise exception '학번과 이름을 입력하세요.'; end if;
  if not exists (select 1 from students where student_no = p_old_no) then raise exception '학생을 찾을 수 없습니다.'; end if;
  if v_no <> p_old_no and exists (select 1 from students where student_no = v_no) then
    raise exception '%', '학번 ' || v_no || '은(는) 이미 가입한 학생이 있어요.';
  end if;
  update students set student_no = v_no, student_name = v_name where student_no = p_old_no;
  update attempts set student_no = v_no, student_name = v_name where student_no = p_old_no;
end $$;
revoke all on function public.update_student(text, text, text) from public, anon;
grant execute on function public.update_student(text, text, text) to authenticated;

-- 제출 (008과 같음, 기록에는 등록된 이름을 씀)
create or replace function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_pin text, p_answers jsonb, p_times jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_attempt uuid;
  v_no   text := left(trim(coalesce(p_student_no, '')), 20);
  v_name text := left(trim(coalesce(p_student_name, '')), 30);
  v_score int := 0;
  v_total int := 0;
  v_results jsonb := '[]'::jsonb;
  v_given text;
  v_ok boolean;
  v_sec int;
  r record;
begin
  v_check := public.check_student(v_no, v_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from problem_sets where id = p_set_id and is_open) then
    return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.');
  end if;

  -- 같은 학생이 동시에 두 번 내도 3번을 넘지 않게
  perform pg_advisory_xact_lock(hashtext(v_no || '/' || p_set_id::text));
  if (select count(*) from attempts where set_id = p_set_id and student_no = v_no) >= 3 then
    return jsonb_build_object('error', '이 문제지는 3번까지만 풀 수 있어요. (처음 1번 + 다시 풀기 2번)');
  end if;

  select student_name into v_name from students where student_no = v_no;  -- 등록된 이름으로 기록

  insert into attempts (set_id, student_no, student_name)
  values (p_set_id, v_no, v_name) returning id into v_attempt;

  for r in
    select p.* from set_items i join problems p on p.id = i.problem_id
    where i.set_id = p_set_id order by i.position
  loop
    v_given := left(coalesce(p_answers ->> r.id::text, ''), 100);
    v_ok := public.answers_match(v_given, r.answer);
    v_sec := null;
    if p_times is not null and (p_times ->> r.id::text) ~ '^[0-9]{1,6}$' then
      v_sec := least((p_times ->> r.id::text)::int, 3600);
    end if;
    insert into responses (attempt_id, problem_id, given, is_correct, seconds)
    values (v_attempt, r.id, v_given, v_ok, v_sec);
    v_total := v_total + 1;
    if v_ok then v_score := v_score + 1; end if;
    v_results := v_results || jsonb_build_object(
      'problem_id', r.id, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok, 'seconds', v_sec);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results);
end $$;
revoke all on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb) from public;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb) to anon, authenticated;

-- 본인 확인 (009와 같음, 로그인할 때 이름을 덮어쓰지 않음)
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
