-- 다시 풀기는 바로 못 하고, 마지막으로 푼 날(한국 날짜)부터 며칠 뒤부터 (여러 번 실행해도 안전)
-- 며칠인지는 retry_days() 한 곳에서 정함 → js/config.js 의 RETRY_DAYS 와 같게 유지
create or replace function public.retry_days() returns int language sql immutable as 'select 3';

create or replace function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_pin text, p_answers jsonb, p_times jsonb default null, p_only_wrong boolean default false)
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
  v_prev uuid;
  v_prev_given text;
  v_last timestamptz;
  v_from date;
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
  -- 다시 풀기는 마지막으로 푼 날(한국 날짜)부터 retry_days()일 뒤부터
  select max(created_at) into v_last from attempts where set_id = p_set_id and student_no = v_no;
  if v_last is not null then
    v_from := (v_last at time zone 'Asia/Seoul')::date + public.retry_days();
    if (now() at time zone 'Asia/Seoul')::date < v_from then
      return jsonb_build_object('error', '다시 풀기는 ' || extract(month from v_from)::int || '월 ' || extract(day from v_from)::int
        || '일부터 할 수 있어요. (마지막으로 푼 날부터 ' || public.retry_days() || '일 뒤)');
    end if;
  end if;

  -- 틀린 문제만 다시: 가장 최근 응시에서 맞힌 문제는 그 답을 그대로 옮겨 오고(carried), 나머지만 채점
  if p_only_wrong then
    select id into v_prev from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
    if v_prev is null then return jsonb_build_object('error', '먼저 문제지를 한 번 풀어야 해요.'); end if;
  end if;

  select student_name into v_name from students where student_no = v_no;  -- 등록된 이름으로 기록

  insert into attempts (set_id, student_no, student_name, only_wrong)
  values (p_set_id, v_no, v_name, coalesce(p_only_wrong, false)) returning id into v_attempt;

  for r in
    select p.* from set_items i join problems p on p.id = i.problem_id
    where i.set_id = p_set_id order by i.position
  loop
    if v_prev is not null then
      select given into v_prev_given from responses where attempt_id = v_prev and problem_id = r.id and is_correct;
      if found then
        insert into responses (attempt_id, problem_id, given, is_correct, seconds, carried)
        values (v_attempt, r.id, v_prev_given, true, null, true);
        v_total := v_total + 1; v_score := v_score + 1;
        continue;
      end if;
    end if;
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
      'problem_id', r.id, 'label', r.label, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok, 'seconds', v_sec);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results, 'only_wrong', coalesce(p_only_wrong, false));
end $$;
revoke all on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean) from public;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean) to anon, authenticated;
