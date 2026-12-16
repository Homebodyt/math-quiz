-- 064 (2026-12 사용자: 수업 화면에 수업 방향이 다 담겨 있어야 함 — 개념 카드만 끌어오면 수업을 다시 짜야 함)
-- 차시 수업 흐름(수업 카드 글): 문제지마다 하나, 교사만 읽기 · owner만 고치기(교과서를 바탕으로 쓴 글이라 공개 저장소 대신 DB)
-- 글 형식: '## 제목 [종류]'로 장을 나눔(종류: 시작 · 도입 · 개념 · 확인 · 요약(그 유형 개념 카드를 불러옴) · 풀기 · 마무리), '## 예제 N'은 문제지 예제 자리
--   줄: '? 질문' · '= 공식 :: 덧붙임' · '> 그림 줄' · '! 핵심' · '- 이름: 요점' · '예: 예시' · '| 표 | 칸' · '@ 그림 주소', 앞에 '+'를 붙이면 누를 때 한 줄씩 나타남
create table if not exists public.lessons (
  set_id uuid primary key references public.problem_sets(id) on delete cascade,
  body text not null,
  updated_at timestamptz not null default now()
);
alter table public.lessons enable row level security;
drop policy if exists lessons_teacher_read on public.lessons;
create policy lessons_teacher_read on public.lessons for select to authenticated using (public.is_teacher());
drop policy if exists lessons_owner_all on public.lessons;
create policy lessons_owner_all on public.lessons for all to authenticated using (public.is_owner()) with check (public.is_owner());

create or replace function public.present_open(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  if (select count(*) from present_tries where at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', '코드를 여러 번 잘못 넣어서 잠시 막혔어요. 몇 분 뒤에 다시 해 주세요.');
  end if;
  v_email := public.present_code_owner(p_code);
  if v_email is null then
    insert into present_tries default values;
    delete from present_tries where at < now() - interval '1 day';
    return jsonb_build_object('error', '코드가 맞지 않거나 시간이 지났어요. 선생님 화면의 코드를 확인해 주세요.');
  end if;
  return jsonb_build_object('code_until', (select until from present_codes where email = v_email),
    'decks', coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
      select jsonb_build_object('id', d.id, 'title', d.title, 'n', jsonb_array_length(d.pages),
        'thumb', d.pages->>0, 'subject', s.subject, 'set_title', s.title, 'last_shown_at', ds.shown_at, 'created_at', d.created_at) x
        from decks d left join problem_sets s on s.id = d.set_id
        left join deck_shown ds on ds.deck_id = d.id and ds.email = v_email
      union all
      -- 수업 자료가 없는 문제지: 슬라이드 없이 (예제 · 빈 칠판 · 수업)
      select jsonb_build_object('id', s.id, 'title', s.title, 'n', 0, 'thumb', null, 'subject', s.subject, 'set_title', s.title,
        'last_shown_at', ds.shown_at, 'created_at', s.created_at, 'noslides', true,
        'n_ex', (select count(*) from set_examples e where e.set_id = s.id),
        'lesson', exists (select 1 from lessons l where l.set_id = s.id))
        from problem_sets s
        left join deck_shown ds on ds.deck_id = s.id and ds.email = v_email
       where s.series_step is null and coalesce(s.kind, '') <> '보충'
         and not exists (select 1 from decks d where d.set_id = s.id)
    ) t), '[]'::jsonb));
end $$;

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
    'lesson', (select l.body from lessons l where l.set_id = s.id),
    'concepts', coalesce((select jsonb_agg(jsonb_build_object('category', c.category, 'body', c.body) order by x.o)
      from (select y.category, min(y.o) o from (
              select p.category, e.position o from set_examples e join problems p on p.id = e.problem_id where e.set_id = s.id
              union all
              select p.category, 100000 + i.position from set_items i join problems p on p.id = i.problem_id where i.set_id = s.id) y
            group by y.category) x
      join concepts c on c.category = x.category), '[]'::jsonb));
end $function$;
