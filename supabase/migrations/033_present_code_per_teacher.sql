-- 033: 오늘 발표 코드를 교사마다 따로 (2026-12 사용자 요청)
-- 하나의 코드를 모두 쓰면 한 교사가 [끄기]를 누를 때 다른 교실 화면도 닫히고, '최근에 띄운 자료'가 섞임.
-- → 교사(로그인 이메일)마다 그날 코드 하나, 끄기는 내 코드만, 최근에 띄운 자료도 교사마다.
-- 수업 자료 목록은 모두 같이 봄. 031의 app_settings.present_code · 032의 decks.last_shown_at은 더 안 씀(열은 남김).
-- 여러 번 실행해도 안전.

create table if not exists public.present_codes (
  email text primary key,              -- 교사 로그인 이메일(소문자)
  code text not null,
  until timestamptz not null
);
create unique index if not exists present_codes_code_key on public.present_codes (code);
alter table public.present_codes enable row level security;   -- 직접 접근 없음(함수로만)

create table if not exists public.deck_shown (
  email text not null,
  deck_id uuid not null references public.decks(id) on delete cascade,
  shown_at timestamptz not null default now(),
  primary key (email, deck_id)
);
alter table public.deck_shown enable row level security;

-- 오늘 코드 보기(null) · 받기(true: 이미 있으면 그대로) · 끄기(false) — 내 코드만
create or replace function public.present_day_code(p_on boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_email text := lower(coalesce(auth.jwt() ->> 'email', '')); v_code text; v_until timestamptz; n int := 0;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  delete from present_codes where until <= now();
  if p_on is false then
    delete from present_codes where email = v_email;
    return jsonb_build_object('code', null, 'code_until', null);
  end if;
  select code, until into v_code, v_until from present_codes where email = v_email;
  if p_on and v_code is null then
    v_until := ((date_trunc('day', now() at time zone 'Asia/Seoul') + interval '1 day') at time zone 'Asia/Seoul');
    loop
      v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
      exit when not exists (select 1 from present_codes where code = v_code);
      n := n + 1; if n > 50 then raise exception '코드를 만들지 못했어요. 다시 눌러 주세요.'; end if;
    end loop;
    insert into present_codes (email, code, until) values (v_email, v_code, v_until);
  end if;
  return jsonb_build_object('code', v_code, 'code_until', v_until);
end $$;

-- 코드 → 교사 이메일 (내부용, 없으면 null)
create or replace function public.present_code_owner(p_code text)
 returns text language sql stable security definer set search_path to 'public' as $$
  select email from present_codes where code = trim(coalesce(p_code, '')) and until > now();
$$;
revoke all on function public.present_code_owner(text) from public, anon, authenticated;

-- 031의 코드 확인을 교사별 코드로 (present_pick · live · status · result가 이걸 씀)
create or replace function public.present_code_ok(p_code text)
 returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.present_code_owner(p_code) is not null;
$$;
revoke all on function public.present_code_ok(text) from public, anon, authenticated;

-- 목록: last_shown_at은 이 코드의 교사가 띄운 시각
create or replace function public.present_open(p_code text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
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
    'decks', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'n', jsonb_array_length(d.pages),
        'thumb', d.pages->>0, 'subject', s.subject, 'set_title', s.title, 'last_shown_at', ds.shown_at) order by d.created_at desc)
      from decks d left join problem_sets s on s.id = d.set_id
      left join deck_shown ds on ds.deck_id = d.id and ds.email = v_email), '[]'::jsonb));
end $$;

-- 자료 열기: 이 교사가 띄운 시각 기록
create or replace function public.present_deck(p_code text, p_deck uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; s problem_sets; v_email text;
begin
  v_email := public.present_code_owner(p_code);
  if v_email is null then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null then return jsonb_build_object('error', '수업 자료를 찾을 수 없어요. 목록에서 다시 골라 주세요.'); end if;
  insert into deck_shown (email, deck_id, shown_at) values (v_email, d.id, now())
    on conflict (email, deck_id) do update set shown_at = now();
  select * into s from problem_sets where id = d.set_id;
  return jsonb_build_object('id', d.id, 'title', d.title, 'pages', d.pages,
    'set', case when s.id is null then null else jsonb_build_object('id', s.id, 'title', s.title) end);
end $$;

grant execute on function public.present_day_code(boolean) to authenticated;
grant execute on function public.present_open(text) to anon, authenticated;
grant execute on function public.present_deck(text, uuid) to anon, authenticated;
