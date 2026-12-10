-- 044: 발표 화면 '많이 틀린 문제' (2026-12 사용자와 의논: 예제는 슬라이드, 학생은 문제를 더 많이 풀고 많이 틀린 문제만 큰 화면으로)
-- present_result가 문항마다 문제 본문 · 그림 · (제출한 답이 있으면) 정답 · 해설도 줌. 여러 번 실행해도 안전.
-- 마지막 수업의 문항별 정답률 + 많이 쓴 오답 (이름 없이) + 문제(본문 · 그림), 제출이 있는 문항은 정답 · 해설
create or replace function public.present_result(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('title', s.title,
    'students', (select count(*) from attempts a where a.set_id = s.id and a.in_class and a.created_at >= s.live_at),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'label', coalesce(p.label, si.position::text), 'kind', p.kind, 'choices', p.choices,
        'n', st.n, 'ok', st.ok, 'wrong', st.wrong, 'body', p.body, 'image_url', p.image_url,
        -- 정답 · 해설은 이 수업에서 제출한 답이 있을 때만 (발표 화면 [정답·해설 보기]로만 보임)
        'answer', case when st.n > 0 then p.answer end, 'explanation', case when st.n > 0 then p.explanation end) order by si.position)
      from set_items si join problems p on p.id = si.problem_id
      cross join lateral (
        select count(*) n, count(*) filter (where r.is_correct) ok,
          (select coalesce(jsonb_agg(jsonb_build_object('given', w.given, 'n', w.c) order by w.c desc), '[]'::jsonb) from (
             select r2.given, count(*) c from responses r2 join attempts a2 on a2.id = r2.attempt_id
             where r2.problem_id = p.id and a2.set_id = s.id and a2.in_class and a2.created_at >= s.live_at
               and not r2.is_correct and coalesce(r2.carried, false) = false and coalesce(trim(r2.given), '') <> ''
             group by r2.given order by count(*) desc limit 3) w) wrong
        from responses r join attempts a on a.id = r.attempt_id
        where r.problem_id = p.id and a.set_id = s.id and a.in_class and a.created_at >= s.live_at and coalesce(r.carried, false) = false
      ) st
      where si.set_id = s.id), '[]'::jsonb));
end $$;

grant execute on function public.present_result(text, uuid) to anon, authenticated;
