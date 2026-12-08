-- 학생 '내 기록': 틀린 문제 목록을 한 줄씩('문제지 · 3번') 보여 주려고 문항 번호(label)와 문제지 안 순서(pos)도 내려 줌 (여러 번 실행해도 안전)
-- 015와 같고 'label' · 'pos'만 더함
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
        order by set_id, created_at desc)
      select jsonb_agg(jsonb_build_object(
               'set_title', s.title, 'created_at', l.created_at,
               'category', p.category, 'is_correct', r.is_correct, 'kind', p.kind, 'difficulty', p.difficulty,
               'label', p.label, 'pos', si.position,
               'body',        case when r.is_correct then null else p.body end,
               'choices',     case when r.is_correct then null else p.choices end,
               'image_url',   case when r.is_correct then null else p.image_url end,
               'given',       case when r.is_correct then null else r.given end,
               'answer',      case when r.is_correct then null else p.answer end,
               'explanation', case when r.is_correct then null else p.explanation end)
             order by l.created_at desc, si.position nulls last, r.id)
      from latest l
      join responses r on r.attempt_id = l.id
      join problems p on p.id = r.problem_id
      join problem_sets s on s.id = l.set_id
      left join set_items si on si.set_id = l.set_id and si.problem_id = r.problem_id), '[]'::jsonb));
end $$;
revoke all on function public.get_my_record(text, text, text) from public;
grant execute on function public.get_my_record(text, text, text) to anon, authenticated;
