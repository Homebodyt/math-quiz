-- 045: 단계 힌트 (2026-12 사용자와 의논한 수업 흐름 ③: 막히면 [힌트 1] 쓸 개념 → [힌트 2] 첫 줄. 해설은 답이라 풀기 전엔 안 줌)
-- problems.hints = ["힌트 1", "힌트 2"] (없으면 null), responses.hint_n = 그 문제에서 연 힌트 수(없으면 null). 여러 번 실행해도 안전.
alter table public.problems add column if not exists hints jsonb;
alter table public.responses add column if not exists hint_n smallint;

drop function if exists public.get_set_problems(uuid);
create function public.get_set_problems(p_set_id uuid)
 returns table(id uuid, "position" integer, category text, kind text, body text, choices jsonb, image_url text, label text, hints jsonb)
 language sql stable security definer set search_path to 'public'
as $function$
  select p.id, i.position, p.category, p.kind, p.body, p.choices, p.image_url, p.label, p.hints
  from set_items i
  join problems p on p.id = i.problem_id
  join problem_sets s on s.id = i.set_id
  where i.set_id = p_set_id and s.is_open
  order by i.position;
$function$;
grant execute on function public.get_set_problems(uuid) to anon, authenticated;

drop function if exists public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean);
CREATE OR REPLACE FUNCTION public.submit_attempt(p_set_id uuid, p_student_no text, p_student_name text, p_pin text, p_answers jsonb, p_times jsonb DEFAULT NULL::jsonb, p_only_wrong boolean DEFAULT false, p_hints jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_hint int;
  v_prev uuid;
  v_prev_given text;
  v_last timestamptz;
  v_from date;
  v_class boolean;
  v_live_at timestamptz;
  r record;
begin
  v_check := public.check_student(v_no, v_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select (live_on or live_ended_at > now() - interval '3 hours'), live_at into v_class, v_live_at
    from problem_sets where id = p_set_id and is_open;
  if not found then
    return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.');
  end if;
  v_class := coalesce(v_class, false) and not coalesce(p_only_wrong, false);

  perform pg_advisory_xact_lock(hashtext(v_no || '/' || p_set_id::text));
  if (select count(*) from attempts where set_id = p_set_id and student_no = v_no) >= 3 then
    return jsonb_build_object('error', '이 문제지는 3번까지만 풀 수 있어요. (처음 1번 + 다시 풀기 2번)');
  end if;
  select max(created_at) into v_last from attempts where set_id = p_set_id and student_no = v_no;
  if v_last is not null and not v_class then
    v_from := (v_last at time zone 'Asia/Seoul')::date + public.retry_days();
    if (now() at time zone 'Asia/Seoul')::date < v_from then
      return jsonb_build_object('error', '다시 풀기는 ' || extract(month from v_from)::int || '월 ' || extract(day from v_from)::int
        || '일부터 할 수 있어요. (마지막으로 푼 날부터 ' || public.retry_days() || '일 뒤)');
    end if;
  end if;

  if p_only_wrong then
    select id into v_prev from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
    if v_prev is null then return jsonb_build_object('error', '먼저 문제지를 한 번 풀어야 해요.'); end if;
  end if;

  select student_name into v_name from students where student_no = v_no;

  insert into attempts (set_id, student_no, student_name, only_wrong, in_class)
  values (p_set_id, v_no, v_name, coalesce(p_only_wrong, false), v_class) returning id into v_attempt;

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
    v_hint := null;
    if p_hints is not null and (p_hints ->> r.id::text) ~ '^[0-9]{1,2}$' then
      v_hint := least((p_hints ->> r.id::text)::int, 3);
    end if;
    insert into responses (attempt_id, problem_id, given, is_correct, seconds, hint_n)
    values (v_attempt, r.id, v_given, v_ok, v_sec, nullif(v_hint, 0));
    v_total := v_total + 1;
    if v_ok then v_score := v_score + 1; end if;
    v_results := v_results || jsonb_build_object(
      'problem_id', r.id, 'label', r.label, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok, 'seconds', v_sec, 'hint_n', coalesce(v_hint, 0));
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  update work set attempt_id = v_attempt where student_no = v_no and set_id = p_set_id and attempt_id is null;
  if v_live_at is not null then
    update live_seen set submitted_at = now() where set_id = p_set_id and live_at = v_live_at and student_no = v_no;
  end if;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results, 'only_wrong', coalesce(p_only_wrong, false));
end $function$;
grant execute on function public.submit_attempt(uuid, text, text, text, jsonb, jsonb, boolean, jsonb) to anon, authenticated;

-- 교사 분석용 뷰 끝에 hint_n
create or replace view public.response_view with (security_invoker = true) as
 SELECT r.id, r.attempt_id, a.set_id, a.student_no, a.student_name, a.created_at, r.problem_id, p.category, r.given, r.is_correct, r.seconds, p.difficulty, r.carried,
    r.seconds IS NOT NULL AND (r.seconds > guess_secs() OR r.is_correct AND fast_ok(r.attempt_id, r.problem_id)) AND NOT attempt_is_fast(r.attempt_id) AS time_ok,
    r.hint_n
   FROM responses r
     JOIN attempts a ON a.id = r.attempt_id
     JOIN problems p ON p.id = r.problem_id;
