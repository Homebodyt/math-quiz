-- 063 (2026-12 사용자: 슬라이드 없이 문제지로 수업할 때 그 차시 유형의 개념 카드를 자동으로)
-- present_deck이 'concepts' = 예제 · 학생 문제(set_items)의 유형마다 개념 카드 [{category, body}]를 처음 나오는 순서(예제 먼저)로 줌
-- 발표 화면은 수업 자료(PDF 장)가 없을 때만 씀: 빈 칠판 → (유형이 처음 나오는 예제 앞에) 개념 카드 → 예제
create or replace function public.present_deck(p_code text, p_deck uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare d decks; s problem_sets; v_email text;
begin
  v_email := public.present_code_owner(p_code);
  if v_email is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null then return jsonb_build_object('error', '수업 자료를 찾을 수 없어요. 목록에서 다시 골라 주세요.'); end if;
  insert into deck_shown (email, deck_id, shown_at) values (v_email, d.id, now())
    on conflict (email, deck_id) do update set shown_at = now();
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('id', d.id, 'title', d.title, 'pages', d.pages, 'ex_marks', d.ex_marks,
    'set', case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title) end,
    'examples', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'label', coalesce(nullif(p.label, ''), '예제 ' || e.position), 'pos', e.position, 'kind', p.kind, 'body', p.body, 'choices', p.choices,
      'image_url', p.image_url, 'answer', p.answer, 'explanation', p.explanation, 'category', p.category) order by e.position)
    from set_examples e join problems p on p.id = e.problem_id where e.set_id = s.id), '[]'::jsonb),
    'concepts', coalesce((select jsonb_agg(jsonb_build_object('category', c.category, 'body', c.body) order by x.o)
      from (select y.category, min(y.o) o from (
              select p.category, e.position o from set_examples e join problems p on p.id = e.problem_id where e.set_id = s.id
              union all
              select p.category, 100000 + i.position from set_items i join problems p on p.id = i.problem_id where i.set_id = s.id) y
            group by y.category) x
      join concepts c on c.category = x.category), '[]'::jsonb));
end $function$;
