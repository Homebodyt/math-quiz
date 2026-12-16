-- 062: 발표 화면에서 PDF 없이 문제지를 바로 고르기 (2026-12 사용자: 교과서로 수업하므로 차시마다 PDF를 올리지 않음)
-- 수업 자료(decks)가 없는 문제지(단원 문제집 · 보충 빼고)도 발표 목록에 나오고, 고르면 '장이 없는 자료'처럼 동작한다.
-- 자료 id 자리에 문제지 id를 그대로 쓰므로 다른 발표 함수(present_live · status · result …)는 바꾸지 않는다.

-- 최근에 띄운 기록에 문제지 id도 넣을 수 있게 (자료가 지워지면 남는 줄은 목록에서 안 쓰임)
alter table public.deck_shown drop constraint if exists deck_shown_deck_id_fkey;

create or replace function public.present_pick(p_code text, p_deck uuid)
returns decks language sql stable security definer set search_path = public as $$
  select x.* from (
    select d.* from decks d where d.id = p_deck
    union all
    select s.id, left(s.title, 80), '[]'::jsonb, s.id, null::text, null::timestamptz, s.created_at, null::timestamptz, '{}'::jsonb
      from problem_sets s
     where s.id = p_deck and s.series_step is null and coalesce(s.kind, '') <> '보충'
       and not exists (select 1 from decks d where d.id = p_deck)
  ) x where public.present_code_ok(p_code) limit 1;
$$;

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
        'n_ex', (select count(*) from set_examples e where e.set_id = s.id))
        from problem_sets s
        left join deck_shown ds on ds.deck_id = s.id and ds.email = v_email
       where s.series_step is null and coalesce(s.kind, '') <> '보충'
         and not exists (select 1 from decks d where d.set_id = s.id)
    ) t), '[]'::jsonb));
end $$;
