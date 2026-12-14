-- 056: 유형별 문제 3단계(한 걸음 · 두 걸음 · 세 걸음) + 연습 처음 답을 성취도에 (2026-12 사용자 계획 1)
-- 연습 문제마다 단계 problems.step (1 · 2 · 3, 비우면 ★로: ★1~2 → 1, ★3 → 2, ★4~5 → 3)
alter table public.problems add column if not exists step smallint;
do $$ begin
  alter table public.problems add constraint problems_step_check check (step is null or step between 1 and 3);
exception when duplicate_object then null; end $$;

create or replace function public.practice_step(p_diff int, p_step int) returns int language sql immutable as $$
  select coalesce(p_step, case when coalesce(p_diff, 2) <= 2 then 1 when p_diff = 3 then 2 else 3 end)
$$;

-- 교사 문제 은행 목록에 step (뷰는 끝에만 열을 더할 수 있음)
create or replace view public.problem_list with (security_invoker = true) as
  select id, category, kind, body, choices, answer, label, difficulty, twin_of, time_factor, practice, subject, created_at,
         image_url is not null as has_img, step
  from public.problems;
revoke all on public.problem_list from public, anon;
grant select on public.problem_list to authenticated;

-- 연습 처음 답 (학생 · 문제마다 처음 한 번, 심화(src_set) 빼고)
create or replace function public.prac_firsts(p_student_no text default null)
returns table (student_no text, problem_id uuid, given text, is_correct boolean, seconds int, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select distinct on (pt.student_no, pt.problem_id) pt.student_no, pt.problem_id, pt.given, pt.is_correct, pt.seconds, pt.created_at
  from practice_tries pt
  join problems p on p.id = pt.problem_id and p.practice
  where pt.src_set is null and (p_student_no is null or pt.student_no = p_student_no)
  order by pt.student_no, pt.problem_id, pt.created_at, pt.id
$$;
revoke all on function public.prac_firsts(text) from public, anon, authenticated;

-- 학생 연습 목록: 끝에 [단계, 처음 답 맞음?, 처음 시간, 시간 배수] 더함
create or replace function public.get_practice_list(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_array(p.id, coalesce(p.subject, '확률과 통계'), p.category, p.difficulty, coalesce(t.n, 0), t.last_ok, coalesce(t.ever_ok, false), t.last_at,
                                       public.practice_step(p.difficulty, p.step), f.is_correct, f.seconds, p.time_factor)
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

-- 학생 내 기록: items에 연습 처음 답(stage 4, set_title '유형별 연습', 틀린 문제 내용은 안 줌)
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
        order by set_id, created_at desc),
      u as (
        select l.created_at, l.set_id, r.problem_id, r.is_correct, r.given, 1 stage, si.position pos, r.id::text rid
        from latest l
        join responses r on r.attempt_id = l.id
        left join set_items si on si.set_id = l.set_id and si.problem_id = r.problem_id
        union all
        select cf.created_at, cf.set_id, cf.problem_id, cf.is_correct, cf.given, cf.stage, null, cf.problem_id::text
        from public.chal_firsts(v_no) cf
        union all   -- 056: 유형별 연습 처음 답 (stage 4, 문제지 없음)
        select pf.created_at, null, pf.problem_id, pf.is_correct, pf.given, 4, null, pf.problem_id::text
        from public.prac_firsts(v_no) pf)
      select jsonb_agg(jsonb_build_object(
               'set_title', case when u.stage = 4 then '유형별 연습' else s.title end, 'created_at', u.created_at, 'stage', u.stage,
               'category', p.category, 'is_correct', u.is_correct, 'kind', p.kind, 'difficulty', p.difficulty,
               'label', p.label, 'pos', u.pos,
               'problem_id', case when u.is_correct or u.stage = 4 then null else p.id end,
               'has_twin',   case when u.is_correct or u.stage = 4 then null else exists (select 1 from problems t where t.twin_of = p.id) end,
               'twin_ok',    case when u.is_correct or u.stage = 4 then null else (select tt.is_correct from twin_tries tt where tt.student_no = v_no and tt.problem_id = p.id) end,
               'body',        case when u.is_correct or u.stage = 4 then null else p.body end,
               'choices',     case when u.is_correct or u.stage = 4 then null else p.choices end,
               'image_url',   case when u.is_correct or u.stage = 4 then null else p.image_url end,
               'given',       case when u.is_correct or u.stage = 4 then null else u.given end,
               'answer',      case when u.is_correct or u.stage = 4 then null else p.answer end,
               'explanation', case when u.is_correct or u.stage = 4 then null else p.explanation end)
             order by u.created_at desc, u.stage, u.pos nulls last, u.rid)
      from u
      join problems p on p.id = u.problem_id
      left join problem_sets s on s.id = u.set_id), '[]'::jsonb),
    -- 054: 낸 문제지의 심화 중 아직 안 푼 문제 (성취도에서 0으로 셈). 문제 내용 · 정답은 안 줌
    'untried', coalesce((
      with latest as (
        select distinct on (set_id) set_id, created_at
        from attempts where student_no = v_no
        order by set_id, created_at desc)
      select jsonb_agg(jsonb_build_object('set_title', s.title, 'created_at', l.created_at, 'stage', c.stage,
                                          'category', p.category, 'difficulty', p.difficulty))
      from latest l
      join set_challenges c on c.set_id = l.set_id
      join problems p on p.id = c.problem_id
      join problem_sets s on s.id = l.set_id
      where not exists (select 1 from practice_tries pt
                        where pt.student_no = v_no and pt.problem_id = c.problem_id and pt.src_set = l.set_id)), '[]'::jsonb));
end $$;
revoke all on function public.get_my_record(text, text, text) from public;
grant execute on function public.get_my_record(text, text, text) to anon, authenticated;

-- 교사 대시보드 요약: rows에 연습 처음 답(stage 4, set_id null) → 유형별 · 학생별 성취도에 들어감
create or replace function public.dash_summary(p_latest boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  with a as (
    select id, set_id, student_no, student_name, created_at,
           row_number() over (partition by set_id, student_no order by created_at desc) as rn
    from attempts
  ), f as (
    select * from a where not p_latest or rn = 1
  ), x as (
    select r.problem_id, r.is_correct, f.set_id, f.student_no, f.student_name, f.created_at, 1 stage,
           case when (r.seconds > public.guess_secs() or (r.is_correct and public.fast_ok(f.id, r.problem_id)))
                     and not public.attempt_is_fast(f.id) then r.seconds end as seconds
    from f join responses r on r.attempt_id = f.id
    where p_latest or not r.carried
    union all
    select cf.problem_id, cf.is_correct, cf.set_id, cf.student_no,
           (select st.student_name from students st where st.student_no = cf.student_no), cf.created_at, cf.stage,
           case when cf.seconds > public.guess_secs() then cf.seconds end
    from public.chal_firsts(null) cf
    union all   -- 056: 유형별 연습 처음 답 (stage 4, set_id 없음)
    select pf.problem_id, pf.is_correct, null::uuid, pf.student_no,
           (select st.student_name from students st where st.student_no = pf.student_no), pf.created_at, 4,
           case when pf.seconds > public.guess_secs() then pf.seconds end
    from public.prac_firsts(null) pf
  ), g as (
    select x.set_id, x.student_no, p.category, p.difficulty, x.stage,
           (array_agg(x.student_name order by x.created_at desc))[1] as nm,
           count(*) filter (where x.is_correct) as ok, count(*) as n,
           coalesce(sum(x.seconds), 0) as sec, count(x.seconds) as secn, max(x.created_at) as last_at
    from x join problems p on p.id = x.problem_id
    group by x.set_id, x.student_no, p.category, p.difficulty, x.stage
  ), it as (
    select problem_id, count(*) filter (where is_correct) as ok, count(*) as n from x group by problem_id
  )
  select jsonb_build_object(
    'rows',  (select coalesce(jsonb_agg(jsonb_build_array(set_id, student_no, nm, category, ok, n, sec, secn, last_at, difficulty, stage)), '[]'::jsonb) from g),
    'items', (select coalesce(jsonb_agg(jsonb_build_array(problem_id, ok, n)), '[]'::jsonb) from it))
    into v;
  return v;
end $$;
revoke all on function public.dash_summary(boolean) from public, anon;
grant execute on function public.dash_summary(boolean) to authenticated;
