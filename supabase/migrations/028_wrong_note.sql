-- 오답노트 2 (2026-12 사용자와 의논): 틀린 문제를 누적해서 모아 보기 + 비슷한 문제 풀기 + 3일 뒤 복습 (여러 번 실행해도 안전)
-- · 비슷한 문제는 한 번이라도 틀린 문제면 풀 수 있음 (예전: 문제지마다 가장 최근 응시에서 틀린 것만)
-- · 비슷한 문제를 틀리면 그날(한국 날짜)부터 retry_days()일 뒤 원래 문제를 1번 다시 풀 수 있음(복습) → twin_tries 에 함께 저장
-- · 결과는 정답률 · 풀이 시간에 넣지 않음

alter table public.twin_tries add column if not exists review_given   text;
alter table public.twin_tries add column if not exists review_ok      boolean;
alter table public.twin_tries add column if not exists review_seconds int;
alter table public.twin_tries add column if not exists review_at      timestamptz;

-- 이 학생이 이 문제를 한 번이라도 틀렸는지
create or replace function public.twin_eligible(p_no text, p_problem uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from attempts a join responses r on r.attempt_id = a.id
    where a.student_no = p_no and r.problem_id = p_problem and not r.is_correct)
$$;
revoke all on function public.twin_eligible(text, uuid) from public, anon, authenticated;

-- 오답노트: 한 번이라도 틀린 문제 (문제마다 한 줄, 가장 최근에 틀린 것 기준)
create or replace function public.get_wrong_note(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;
  return jsonb_build_object('items', coalesce((
    with my as (select id, set_id, created_at from attempts where student_no = v_no),
    wr as (
      select r.problem_id, a.set_id, a.created_at, r.given,
             row_number() over (partition by r.problem_id order by a.created_at desc, r.id desc) rn,
             count(*) over (partition by r.problem_id) n_wrong
      from my a join responses r on r.attempt_id = a.id
      where not r.is_correct),
    latest as (select distinct on (set_id) id, set_id from my order by set_id, created_at desc),
    lr as (select r.problem_id, bool_and(r.is_correct) ok from latest l join responses r on r.attempt_id = l.id group by r.problem_id)
    select jsonb_agg(jsonb_build_object(
      'problem_id', p.id, 'set_title', s.title, 'label', p.label, 'pos', si.position,
      'category', p.category, 'kind', p.kind, 'difficulty', p.difficulty,
      'body', p.body, 'choices', p.choices, 'image_url', p.image_url,
      'given', w.given, 'answer', p.answer, 'explanation', p.explanation,
      'wrong_at', w.created_at, 'n_wrong', w.n_wrong, 'fixed', coalesce(lr.ok, false),
      'has_twin', exists (select 1 from problems t where t.twin_of = p.id),
      'twin_ok', tt.is_correct, 'twin_given', tt.given, 'twin_at', tt.created_at,
      'review_ok', tt.review_ok, 'review_given', tt.review_given,
      'review_from', case when tt.is_correct = false then (tt.created_at at time zone 'Asia/Seoul')::date + public.retry_days() end)
      order by w.created_at desc, si.position nulls last)
    from wr w
    join problems p on p.id = w.problem_id
    join problem_sets s on s.id = w.set_id
    left join set_items si on si.set_id = w.set_id and si.problem_id = w.problem_id
    left join lr on lr.problem_id = w.problem_id
    left join twin_tries tt on tt.student_no = v_no and tt.problem_id = w.problem_id
    where w.rn = 1), '[]'::jsonb));
end $$;
revoke all on function public.get_wrong_note(text, text, text) from public;
grant execute on function public.get_wrong_note(text, text, text) to anon, authenticated;

-- 3일 뒤 복습: 비슷한 문제를 틀린 원래 문제를 1번 다시 풀기
create or replace function public.submit_review(p_student_no text, p_student_name text, p_pin text, p_problem_id uuid, p_given text, p_seconds int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); tr twin_tries; p problems; v_ok boolean;
  v_given text := left(coalesce(p_given, ''), 100); v_from date;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;
  select * into tr from twin_tries where student_no = v_no and problem_id = p_problem_id for update;
  if not found or tr.is_correct then return jsonb_build_object('error', '비슷한 문제를 틀린 문제만 복습할 수 있어요.'); end if;
  if tr.review_ok is not null then return jsonb_build_object('error', '복습은 한 번만 할 수 있어요.'); end if;
  v_from := (tr.created_at at time zone 'Asia/Seoul')::date + public.retry_days();
  if (now() at time zone 'Asia/Seoul')::date < v_from then
    return jsonb_build_object('error', '복습은 ' || to_char(v_from, 'FMMM/FMDD') || '부터 할 수 있어요.');
  end if;
  select * into p from problems where id = p_problem_id;
  v_ok := public.answers_match(v_given, p.answer);
  update twin_tries set review_given = v_given, review_ok = v_ok, review_at = now(),
         review_seconds = least(greatest(coalesce(p_seconds, 0), 0), 3600)
   where id = tr.id;
  return jsonb_build_object('is_correct', v_ok, 'given', v_given, 'answer', p.answer, 'explanation', p.explanation);
end $$;
revoke all on function public.submit_review(text, text, text, uuid, text, int) from public;
grant execute on function public.submit_review(text, text, text, uuid, text, int) to anon, authenticated;
