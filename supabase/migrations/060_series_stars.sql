-- 060: 단원 문제집 문제에 난이도 ★ 표시 (2026-12 사용자와 의논: 공부하는 문제집이라 유형서처럼 ★, 수업 학습지 · 실전 점검은 시험처럼 표시 없이)
-- get_set_problems 끝에 difficulty 열: 단원 문제집(series_step 있음)일 때만, 아니면 null. 여러 번 실행해도 안전.
drop function if exists public.get_set_problems(uuid);
create function public.get_set_problems(p_set_id uuid)
 returns table(id uuid, "position" integer, category text, kind text, body text, choices jsonb, image_url text, label text, hints jsonb, difficulty smallint)
 language sql stable security definer set search_path to 'public'
as $function$
  select p.id, i.position, p.category, p.kind, p.body, p.choices, p.image_url, p.label, p.hints,
    case when s.series_step is not null then coalesce(p.difficulty, 2)::smallint end
  from set_items i
  join problems p on p.id = i.problem_id
  join problem_sets s on s.id = i.set_id
  where i.set_id = p_set_id and s.is_open and coalesce(public.solve_phase(s), '') <> 'wait'
  order by i.position;
$function$;
grant execute on function public.get_set_problems(uuid) to anon, authenticated;
