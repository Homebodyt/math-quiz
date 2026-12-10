-- 048: 설명 시간 (2026-12 사용자와 의논: 발표 화면에서 [풀이 끝 · 설명 시작] → 아직 푸는 학생은 자동 제출(시간이 오래 걸렸다는 기록),
-- 심화는 멈추고 학생 화면에 선생님이 띄운 문제만(필기만 됨, 다른 문제 못 풂). 해설도 선생님이 열 때 같이. 필기는 오답노트에 남김)
-- 설명 중 = live_on 이고 explain_at > live_at (새 수업을 시작하면 저절로 풀림). 여러 번 실행해도 안전.
alter table public.problem_sets add column if not exists explain_at timestamptz;
alter table public.problem_sets add column if not exists focus_pid uuid;
alter table public.problem_sets add column if not exists focus_reveal boolean not null default false;

-- 교실 컴퓨터: 설명 시작/끝
create or replace function public.present_explain(p_code text, p_deck uuid, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks; s problem_sets;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  select * into s from problem_sets where id = d.set_id;
  if p_on and not coalesce(s.live_on, false) then return jsonb_build_object('error', '수업 중일 때만 설명을 시작할 수 있어요.'); end if;
  update problem_sets set explain_at = case when p_on then now() else null end, focus_pid = null, focus_reveal = false where id = d.set_id;
  return jsonb_build_object('explain', p_on);
end $$;

-- 교실 컴퓨터: 학생 화면에 띄울 문제 (null = 문제 없이 '설명 중') + 해설 열기
create or replace function public.present_focus(p_code text, p_deck uuid, p_pid uuid, p_reveal boolean default false)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d decks;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('error', '이 자료에 연결된 문제지가 없어요.'); end if;
  if p_pid is not null and not exists (select 1 from set_items where set_id = d.set_id and problem_id = p_pid) then return jsonb_build_object('focus', null); end if;
  update problem_sets set focus_pid = p_pid, focus_reveal = coalesce(p_reveal, false)
   where id = d.set_id and live_on and explain_at > live_at;
  return jsonb_build_object('focus', p_pid);
end $$;

-- 학생: 설명 중인지 (3초마다, 비밀번호 확인 없이 — 비밀 정보 없음. 문제 · 정답 · 해설은 학생이 제출 결과로 이미 가짐)
create or replace function public.get_live_focus(p_set_id uuid)
 returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((select jsonb_build_object('live_on', s.live_on, 'live_at', s.live_at,
      'explain', coalesce(s.live_on and s.explain_at > s.live_at, false),
      'focus', case when s.live_on and s.explain_at > s.live_at then s.focus_pid end,
      'reveal', coalesce(s.live_on and s.explain_at > s.live_at and s.focus_reveal, false))
    from problem_sets s where s.id = p_set_id and s.is_open), jsonb_build_object('live_on', false, 'explain', false));
$$;

-- 발표 화면 상태에 설명 중 여부
create or replace function public.present_status(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets; v_total int; v_in int; v_done int; v_sub int; v_res int;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('set', null); end if;
  select * into s from problem_sets where id = d.set_id;
  select count(*) into v_total from set_items where set_id = d.set_id;
  select count(*), count(*) filter (where ls.submitted_at is not null or ls.answered >= v_total), count(*) filter (where ls.submitted_at is not null)
    into v_in, v_done, v_sub
    from live_seen ls where ls.set_id = d.set_id and ls.live_at = s.live_at;
  select count(*) into v_res from attempts a where a.set_id = d.set_id and a.in_class and s.live_at is not null and a.created_at >= s.live_at;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'live_on', s.live_on, 'live_at', s.live_at,
    'total', v_total, 'joined', v_in, 'done', v_done, 'submitted', v_sub, 'results', v_res,
    'explain', coalesce(s.live_on and s.explain_at > s.live_at, false));
end $$;

-- 설명 들으며 쓴 필기 (학생 · 문제마다 하나, 오답노트에서 다시 봄)
create table if not exists public.focus_notes (
  student_no text not null,
  set_id     uuid not null references public.problem_sets(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  data       text not null,
  updated_at timestamptz not null default now(),
  primary key (student_no, set_id, problem_id)
);
alter table public.focus_notes enable row level security;
drop policy if exists focus_notes_teacher_read on public.focus_notes;
create policy focus_notes_teacher_read on public.focus_notes for select to authenticated using (public.is_teacher());
drop policy if exists focus_notes_owner_delete on public.focus_notes;
create policy focus_notes_owner_delete on public.focus_notes for delete to authenticated using (public.is_owner());

create or replace function public.save_focus_note(p_set_id uuid, p_problem_id uuid, p_student_no text, p_student_name text, p_pin text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from set_items where set_id = p_set_id and problem_id = p_problem_id) then return jsonb_build_object('error', '문제를 찾을 수 없어요.'); end if;
  if length(coalesce(p_data, '')) > 200000 then return jsonb_build_object('error', '필기가 너무 길어요.'); end if;
  if coalesce(p_data, '') = '' then
    delete from focus_notes where student_no = v_no and set_id = p_set_id and problem_id = p_problem_id;
  else
    insert into focus_notes (student_no, set_id, problem_id, data) values (v_no, p_set_id, p_problem_id, p_data)
    on conflict (student_no, set_id, problem_id) do update set data = excluded.data, updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 내 필기 모두 (오답노트 · 설명 화면 다시 열 때): [[set_id, problem_id, data], …]
create or replace function public.get_my_focus_notes(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return jsonb_build_object('rows', coalesce((select jsonb_agg(jsonb_build_array(set_id, problem_id, data) order by updated_at desc)
    from (select * from focus_notes where student_no = v_no order by updated_at desc limit 300) t), '[]'::jsonb));
end $$;

grant execute on function public.present_explain(text, uuid, boolean) to anon, authenticated;
grant execute on function public.present_focus(text, uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.get_live_focus(uuid) to anon, authenticated;
grant execute on function public.present_status(text, uuid) to anon, authenticated;
revoke all on function public.save_focus_note(uuid, uuid, text, text, text, text) from public;
grant execute on function public.save_focus_note(uuid, uuid, text, text, text, text) to anon, authenticated;
revoke all on function public.get_my_focus_notes(text, text, text) from public;
grant execute on function public.get_my_focus_notes(text, text, text) to anon, authenticated;
