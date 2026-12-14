-- 054: 성취도(2026-12 사용자): 낸 문제지의 심화 중 아직 안 푼 문제는 0으로 계산
-- get_my_record에 'untried'(set_title · created_at(그 문제지 가장 최근 응시) · stage · category · difficulty) 추가
create or replace function public.get_my_record(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;

  return jsonb_build_object(
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object('set_id', a.set_id, 'set_title', s.title, 'created_at', a.created_at, 'score', a.score, 'total', a.total)
                       order by a.created_at desc)
      from attempts a join problem_sets s on s.id = a.set_id
      where a.student_no = v_no), '[]'::jsonb),
    'items', coalesce((
      with latest as (
        select distinct on (set_id) id, set_id, created_at
        from attempts where student_no = v_no
        order by set_id, created_at desc),
      u as (
        select l.created_at, l.set_id, r.problem_id, r.is_correct, r.given, 1 stage, si.position pos, r.id::text rid
        from latest l
        join responses r on r.attempt_id = l.id
        left join set_items si on si.set_id = l.set_id and si.problem_id = r.problem_id
        union all
        select cf.created_at, cf.set_id, cf.problem_id, cf.is_correct, cf.given, cf.stage, null, cf.problem_id::text
        from public.chal_firsts(v_no) cf)
      select jsonb_agg(jsonb_build_object(
               'set_title', s.title, 'created_at', u.created_at, 'stage', u.stage,
               'category', p.category, 'is_correct', u.is_correct, 'kind', p.kind, 'difficulty', p.difficulty,
               'label', p.label, 'pos', u.pos,
               'problem_id', case when u.is_correct then null else p.id end,
               'has_twin',   case when u.is_correct then null else exists (select 1 from problems t where t.twin_of = p.id) end,
               'twin_ok',    case when u.is_correct then null else (select tt.is_correct from twin_tries tt where tt.student_no = v_no and tt.problem_id = p.id) end,
               'body',        case when u.is_correct then null else p.body end,
               'choices',     case when u.is_correct then null else p.choices end,
               'image_url',   case when u.is_correct then null else p.image_url end,
               'given',       case when u.is_correct then null else u.given end,
               'answer',      case when u.is_correct then null else p.answer end,
               'explanation', case when u.is_correct then null else p.explanation end)
             order by u.created_at desc, u.stage, u.pos nulls last, u.rid)
      from u
      join problems p on p.id = u.problem_id
      join problem_sets s on s.id = u.set_id), '[]'::jsonb),
    -- 054: 낸 문제지의 심화 중 아직 안 푼 문제 (성취도에서 0으로 셈). 문제 내용 · 정답은 안 줌
    'untried', coalesce((
      with latest as (
        select distinct on (set_id) set_id, created_at
        from attempts where student_no = v_no
        order by set_id, created_at desc)
      select jsonb_agg(jsonb_build_object('set_title', s.title, 'created_at', l.created_at, 'stage', c.stage,
                                          'category', p.category, 'difficulty', p.difficulty))
      from latest l
      join set_challenges c on c.set_id = l.set_id
      join problems p on p.id = c.problem_id
      join problem_sets s on s.id = l.set_id
      where not exists (select 1 from practice_tries pt
                        where pt.student_no = v_no and pt.problem_id = c.problem_id and pt.src_set = l.set_id)), '[]'::jsonb));
end $$;
revoke all on function public.get_my_record(text, text, text) from public;
grant execute on function public.get_my_record(text, text, text) to anon, authenticated;
