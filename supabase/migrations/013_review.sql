-- 학생 '해설' 보기: 이미 제출한 문제지만, 가장 최근 응시의 내 답 · 정답 · 해설을 돌려줌 (여러 번 실행해도 안전)
-- 한 번도 제출하지 않은 문제지는 정답·해설을 주지 않음 (정답이 미리 새지 않게)
create or replace function public.get_review(p_set_id uuid, p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  a record;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;

  select * into a from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
  if not found then return jsonb_build_object('error', '먼저 문제를 풀고 제출해야 해설을 볼 수 있어요.'); end if;

  return jsonb_build_object('score', a.score, 'total', a.total, 'created_at', a.created_at,
    'tries', (select count(*) from attempts where set_id = p_set_id and student_no = v_no),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
               'problem_id', p.id, 'label', p.label, 'category', p.category, 'kind', p.kind, 'body', p.body,
               'choices', p.choices, 'image_url', p.image_url, 'given', r.given, 'answer', p.answer,
               'explanation', p.explanation, 'is_correct', r.is_correct, 'seconds', r.seconds)
             order by coalesce(i.position, 9999), r.id)
      from responses r join problems p on p.id = r.problem_id
      left join set_items i on i.set_id = p_set_id and i.problem_id = r.problem_id
      where r.attempt_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.get_review(uuid, text, text, text) from public;
grant execute on function public.get_review(uuid, text, text, text) to anon, authenticated;
