-- 047: 발표 화면 '지난 수업 복습' (2026-12 사용자와 의논한 수업 흐름 ①: 수업 시작 5분, 지난 수업에서 많이 틀린 문제 2개)
-- 반 버튼을 누르면 그 반이 같은 과목에서 가장 최근에 수업 모드로 푼 문제지(오늘 자료의 문제지는 빼고)에서
-- 아직 해결 못 한 학생이 많은 문제 2개. 해결 = 가장 최근 응시에서 맞힘 또는 오답노트(비슷한 문제 · 복습)에서 맞힘. 이름 없이 숫자만. 여러 번 실행해도 안전.
create or replace function public.present_review(p_code text, p_deck uuid, p_class text default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; v_subj text; v_set uuid; s problem_sets; v_cls text := left(trim(coalesce(p_class, '')), 3);
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null then return jsonb_build_object('error', '수업 자료를 찾을 수 없어요.'); end if;
  select subject into v_subj from problem_sets where id = d.set_id;
  -- 반 목록: 최근 120일 같은 과목 수업 모드 응시가 있는 반
  if v_cls = '' then
    return jsonb_build_object('classes', coalesce((select jsonb_agg(c order by c) from (
      select distinct left(a.student_no, 3) c from attempts a join problem_sets ps on ps.id = a.set_id
       where a.in_class and a.created_at > now() - interval '120 days' and length(a.student_no) = 5
         and (v_subj is null or ps.subject = v_subj) and (d.set_id is null or a.set_id <> d.set_id)) t), '[]'::jsonb));
  end if;
  select a.set_id into v_set from attempts a join problem_sets ps on ps.id = a.set_id
   where a.in_class and a.student_no like v_cls || '%' and length(a.student_no) = 5
     and (v_subj is null or ps.subject = v_subj) and (d.set_id is null or a.set_id <> d.set_id)
   order by a.created_at desc limit 1;
  if v_set is null then return jsonb_build_object('set', null, 'items', '[]'::jsonb); end if;
  select * into s from problem_sets where id = v_set;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'items', coalesce((
    with stu as (   -- 그 문제지를 수업 모드로 푼 이 반 학생
      select distinct a.student_no from attempts a where a.set_id = v_set and a.in_class and a.student_no like v_cls || '%' and length(a.student_no) = 5
    ), last as (    -- 학생마다 가장 최근 응시
      select distinct on (a.student_no) a.student_no, a.id from attempts a join stu on stu.student_no = a.student_no
       where a.set_id = v_set order by a.student_no, a.created_at desc
    ), st as (
      select r.problem_id, count(*) n, count(*) filter (where r.is_correct) ok,
             count(*) filter (where not r.is_correct and not exists (
               select 1 from twin_tries tt where tt.student_no = l.student_no and tt.problem_id = r.problem_id and (tt.is_correct or tt.review_ok))) left_n
        from last l join responses r on r.attempt_id = l.id group by r.problem_id
    ), w as (
      select r.problem_id, r.given, count(*) c from last l join responses r on r.attempt_id = l.id
       where not r.is_correct and coalesce(trim(r.given), '') <> '' group by r.problem_id, r.given
    ), pick as (
      select st.*, si.position from st join set_items si on si.set_id = v_set and si.problem_id = st.problem_id
       where st.left_n > 0 order by st.left_n desc, st.ok::float / st.n, si.position limit 2
    )
    select jsonb_agg(jsonb_build_object('id', p.id, 'label', coalesce(p.label, pick.position::text), 'kind', p.kind, 'choices', p.choices,
        'body', p.body, 'image_url', p.image_url, 'answer', p.answer, 'explanation', p.explanation,
        'n', pick.n, 'ok', pick.ok, 'left', pick.left_n,
        'wrong', coalesce((select jsonb_agg(jsonb_build_object('given', w.given, 'n', w.c) order by w.c desc) from (select * from w where w.problem_id = p.id order by c desc limit 3) w), '[]'::jsonb))
      order by pick.left_n desc, pick.ok::float / pick.n)
    from pick join problems p on p.id = pick.problem_id), '[]'::jsonb));
end $$;
grant execute on function public.present_review(text, uuid, text) to anon, authenticated;
