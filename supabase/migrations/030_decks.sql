-- 030: 수업 자료(발표 화면) (2026-12 사용자 요청: ppt를 따로 들고 다니기 불편 → 교실 컴퓨터에서 코드로 띄우기)
-- 교사가 PDF를 올리면 교사 기기에서 장마다 그림(webp)으로 바꿔 Storage 'deck-pages'에 올림.
-- 교실 컴퓨터(present.html)는 로그인 없이 6자리 코드로만 엶. 코드는 그날 밤 12시(한국)까지.
-- 코드로 할 수 있는 것: 그 자료 보기 · 연결된 문제지 수업 시작/끝(사용자 선택) · 이름 없는 상태/결과 보기.
-- 여러 번 실행해도 안전.

create table if not exists public.decks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  pages jsonb not null default '[]'::jsonb,          -- 장마다 그림 주소 ["https://…/p01.webp", …]
  set_id uuid references public.problem_sets(id) on delete set null,
  code text,
  code_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists decks_code_key on public.decks (code) where code is not null;
alter table public.decks enable row level security;
drop policy if exists teacher_read on public.decks;
drop policy if exists owner_all on public.decks;
create policy teacher_read on public.decks for select to authenticated using (public.is_teacher());
create policy owner_all on public.decks for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- 코드 잘못 넣은 기록 (맞히기 막기: 10분에 30번 넘게 틀리면 잠시 막음)
create table if not exists public.present_tries (at timestamptz not null default now());
alter table public.present_tries enable row level security;

-- 그림 저장소 (공개 읽기: 주소를 알아야 볼 수 있음, 주소에 무작위 글자. 목록 보기는 막힘)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('deck-pages', 'deck-pages', true, 3145728, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = true, file_size_limit = 3145728, allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];
drop policy if exists "deck pages: owner insert" on storage.objects;
drop policy if exists "deck pages: owner delete" on storage.objects;
create policy "deck pages: owner insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'deck-pages' and public.is_owner());
create policy "deck pages: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'deck-pages' and public.is_owner());

-- 발표 코드 켜기/끄기 (동료 교사도 가능: 수업 진행)
create or replace function public.deck_code(p_deck uuid, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_code text; v_until timestamptz; n int := 0;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  if not p_on then
    update decks set code = null, code_until = null where id = p_deck;
    return jsonb_build_object('code', null, 'code_until', null);
  end if;
  -- 지난 코드 정리
  update decks set code = null, code_until = null where code is not null and code_until <= now();
  v_until := ((date_trunc('day', now() at time zone 'Asia/Seoul') + interval '1 day') at time zone 'Asia/Seoul');
  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from decks where code = v_code);
    n := n + 1; if n > 50 then raise exception '코드를 만들지 못했어요. 다시 눌러 주세요.'; end if;
  end loop;
  update decks set code = v_code, code_until = v_until where id = p_deck;
  if not found then raise exception '수업 자료를 찾을 수 없어요.'; end if;
  return jsonb_build_object('code', v_code, 'code_until', v_until);
end $$;

-- 코드 → 자료 (내부용)
create or replace function public.deck_by_code(p_code text)
 returns public.decks language sql stable security definer set search_path to 'public' as $$
  select d.* from decks d where d.code = trim(coalesce(p_code, '')) and d.code_until > now() limit 1;
$$;
revoke all on function public.deck_by_code(text) from public, anon, authenticated;

-- 발표 화면 열기
create or replace function public.present_open(p_code text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if (select count(*) from present_tries where at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', '코드를 여러 번 잘못 넣어서 잠시 막혔어요. 몇 분 뒤에 다시 해 주세요.');
  end if;
  d := public.deck_by_code(p_code);
  if d.id is null then
    insert into present_tries default values;
    delete from present_tries where at < now() - interval '1 day';
    return jsonb_build_object('error', '코드가 맞지 않거나 시간이 지났어요. 선생님 화면의 코드를 확인해 주세요.');
  end if;
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('title', d.title, 'pages', d.pages, 'code_until', d.code_until,
    'set', case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title) end);
end $$;

-- 연결된 문제지 수업 시작/끝 (사용자 선택: 교실 컴퓨터에서도 가능)
create or replace function public.present_live(p_code text, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; v_at timestamptz;
begin
  d := public.deck_by_code(p_code);
  if d.id is null then return jsonb_build_object('error', '코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.'); end if;
  if d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  if p_on then
    update problem_sets set live_on = true, live_at = now(), live_ended_at = null, is_open = true where id = d.set_id returning live_at into v_at;
  else
    update problem_sets set live_on = false, live_ended_at = now() where id = d.set_id and live_on returning live_at into v_at;
  end if;
  return jsonb_build_object('live_on', p_on, 'live_at', v_at);
end $$;

-- 수업 상태 (이름 없이 숫자만)
create or replace function public.present_status(p_code text)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets; v_total int; v_in int; v_done int; v_sub int; v_res int;
begin
  d := public.deck_by_code(p_code);
  if d.id is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  if d.set_id is null then return jsonb_build_object('set', null); end if;
  select * into s from problem_sets where id = d.set_id;
  select count(*) into v_total from set_items where set_id = d.set_id;
  select count(*), count(*) filter (where ls.submitted_at is not null or ls.answered >= v_total), count(*) filter (where ls.submitted_at is not null)
    into v_in, v_done, v_sub
    from live_seen ls where ls.set_id = d.set_id and ls.live_at = s.live_at;
  select count(*) into v_res from attempts a where a.set_id = d.set_id and a.in_class and s.live_at is not null and a.created_at >= s.live_at;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'live_on', s.live_on, 'live_at', s.live_at,
    'total', v_total, 'joined', v_in, 'done', v_done, 'submitted', v_sub, 'results', v_res);
end $$;

-- 마지막 수업의 문항별 정답률 + 많이 쓴 오답 (이름 없이)
create or replace function public.present_result(p_code text)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  d := public.deck_by_code(p_code);
  if d.id is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  if d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('title', s.title,
    'students', (select count(*) from attempts a where a.set_id = s.id and a.in_class and a.created_at >= s.live_at),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('label', coalesce(p.label, si.position::text), 'kind', p.kind, 'choices', p.choices,
        'n', st.n, 'ok', st.ok, 'wrong', st.wrong) order by si.position)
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

grant execute on function public.deck_code(uuid, boolean) to authenticated;
grant execute on function public.present_open(text) to anon, authenticated;
grant execute on function public.present_live(text, boolean) to anon, authenticated;
grant execute on function public.present_status(text) to anon, authenticated;
grant execute on function public.present_result(text) to anon, authenticated;
