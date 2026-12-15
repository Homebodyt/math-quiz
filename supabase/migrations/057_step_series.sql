-- 057: 걸음 시리즈 (2026-12 사용자): 단원마다 고정 문제지를 한 걸음(★1~3) · 두 걸음(★2~4) · 세 걸음(★3~5) 시리즈로, 한 회 안에서 유형을 섞음
-- 056의 '문제마다 걸음'(problems.step)은 사용자: 문제는 ★로만 → 없앰 (연습 처음 답을 성취도에 넣는 건 그대로)
alter table public.problem_sets add column if not exists series_step smallint;
alter table public.problem_sets add column if not exists series_unit text;
alter table public.problem_sets add column if not exists series_no int;
do $$ begin
  alter table public.problem_sets add constraint problem_sets_series_check
    check ((series_step is null or series_step between 1 and 3) and (series_unit is null or char_length(series_unit) <= 40) and (series_no is null or series_no between 1 and 999));
exception when duplicate_object then null; end $$;

-- 학생 문제지 목록에 시리즈 정보 (반환 모양이 바뀌어 다시 만듦)
drop function if exists public.get_open_sets();
create function public.get_open_sets()
 returns table(id uuid, title text, problem_count integer, mode text, subject text, kind text, live_on boolean, live_at timestamptz, challenge_count integer,
               series_step smallint, series_unit text, series_no int)
 language sql stable security definer set search_path to 'public' as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id), s.mode, s.subject, s.kind, s.live_on, s.live_at,
         (select count(*)::int from set_challenges c where c.set_id = s.id), s.series_step, s.series_unit, s.series_no
  from problem_sets s
  where s.is_open
  order by s.live_on desc, s.created_at desc;
$$;
grant execute on function public.get_open_sets() to anon, authenticated;

-- 교사(owner): 문제지를 걸음 시리즈로 정하기 / 빼기 (p_step null이면 뺌). 시리즈면 종류는 '걸음 시리즈'
create or replace function public.set_series(p_set_id uuid, p_step int, p_unit text, p_no int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception '담당 교사만 바꿀 수 있습니다.'; end if;
  if p_step is null then
    update problem_sets set series_step = null, series_unit = null, series_no = null,
           kind = case when kind = '걸음 시리즈' then '실전 점검' else kind end
     where id = p_set_id;
  else
    if p_step not between 1 and 3 then raise exception '걸음은 1 · 2 · 3 중 하나예요.'; end if;
    if coalesce(trim(p_unit), '') = '' then raise exception '단원을 적어 주세요.'; end if;
    update problem_sets set series_step = p_step, series_unit = left(trim(p_unit), 40), series_no = p_no, kind = '걸음 시리즈'
     where id = p_set_id;
  end if;
end $$;
revoke all on function public.set_series(uuid, int, text, int) from public, anon;
grant execute on function public.set_series(uuid, int, text, int) to authenticated;

-- 056 '문제마다 걸음' 걷어내기
create or replace function public.get_practice_list(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_array(p.id, coalesce(p.subject, '확률과 통계'), p.category, p.difficulty, coalesce(t.n, 0), t.last_ok, coalesce(t.ever_ok, false), t.last_at,
                                       null::int, f.is_correct, f.seconds, p.time_factor)
                     order by p.category, p.difficulty, p.created_at)
    from problems p
    left join lateral (
      select count(*)::int n, bool_or(is_correct) ever_ok, max(created_at) last_at,
             (array_agg(is_correct order by created_at desc, id desc))[1] last_ok
      from practice_tries pt where pt.student_no = v_no and pt.problem_id = p.id and pt.src_set is null) t on true
    left join public.prac_firsts(v_no) f on f.problem_id = p.id
    where p.practice and p.twin_of is null), '[]'::jsonb);
end $$;
revoke all on function public.get_practice_list(text, text, text) from public;
grant execute on function public.get_practice_list(text, text, text) to anon, authenticated;
drop view if exists public.problem_list;
create view public.problem_list with (security_invoker = true) as
  select id, category, kind, body, choices, answer, label, difficulty, twin_of, time_factor, practice, subject, created_at,
         image_url is not null as has_img
  from public.problems;
revoke all on public.problem_list from public, anon;
grant select on public.problem_list to authenticated;
drop function if exists public.practice_step(int, int);
alter table public.problems drop column if exists step;
