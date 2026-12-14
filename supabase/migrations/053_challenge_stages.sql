-- 053: 심화 단계 (2026-12 사용자: 수업 시간에 한 걸음(학습지) → 두 걸음 → 세 걸음 3단계, 다음 단계는 앞 단계를 다 풀면 열림)
-- + 심화의 '처음 낸 답'을 정답률 · 풀이 시간 · 오답노트에 누적 (차시 점수 · 미도달 · 발표 '많이 틀린 문제'는 학습지(한 걸음)만).
-- 여러 번 실행해도 안전.

-- 단계: 2 = 두 걸음, 3 = 세 걸음. 처음엔 ★4 이상이면 세 걸음
alter table public.set_challenges add column if not exists stage int;
update public.set_challenges c set stage = case when p.difficulty >= 4 then 3 else 2 end
  from public.problems p where p.id = c.problem_id and c.stage is null;
alter table public.set_challenges alter column stage set default 2;
update public.set_challenges set stage = 2 where stage is null;
alter table public.set_challenges alter column stage set not null;
alter table public.set_challenges drop constraint if exists set_challenges_stage_chk;
alter table public.set_challenges add constraint set_challenges_stage_chk check (stage in (2, 3));

-- 문제지 저장: p_challenge_stages(p_challenge_ids와 같은 순서, 2 또는 3). null이면 원래 단계(새로 붙은 문제는 ★로 정함)
drop function if exists public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[], uuid[]);
create or replace function public.save_set(p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text default 'all', p_subject text default '확률과 통계', p_kind text default '실전 점검', p_challenge_ids uuid[] default null, p_example_ids uuid[] default null, p_challenge_stages int[] default null)
 returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_id uuid := p_id;
  v_subject text := coalesce(nullif(trim(p_subject), ''), '확률과 통계');
  v_kind text := left(coalesce(nullif(trim(p_kind), ''), '실전 점검'), 20);
  v_old jsonb;
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  if coalesce(p_mode, 'all') not in ('all', 'timed', 'sheet') then raise exception '풀이 방식이 올바르지 않습니다.'; end if;
  if v_id is null then
    insert into problem_sets (title, is_open, mode, subject, kind) values (p_title, p_is_open, coalesce(p_mode, 'all'), v_subject, v_kind) returning id into v_id;
  else
    update problem_sets set title = p_title, is_open = p_is_open, mode = coalesce(p_mode, 'all'), subject = v_subject, kind = v_kind where id = v_id;
  end if;
  delete from set_items where set_id = v_id;
  insert into set_items (set_id, problem_id, position)
  select v_id, pid, ord::int from unnest(p_problem_ids) with ordinality as t(pid, ord);
  if p_challenge_ids is not null then
    select coalesce(jsonb_object_agg(problem_id::text, stage), '{}'::jsonb) into v_old from set_challenges where set_id = v_id;
    delete from set_challenges where set_id = v_id;
    insert into set_challenges (set_id, problem_id, position, stage)
    select v_id, t.pid, min(t.ord)::int,
           min(coalesce(case when p_challenge_stages[t.ord] in (2, 3) then p_challenge_stages[t.ord] end,
                        (v_old ->> t.pid::text)::int,
                        case when p.difficulty >= 4 then 3 else 2 end))
    from unnest(p_challenge_ids) with ordinality as t(pid, ord) join problems p on p.id = t.pid
    where not (t.pid = any(p_problem_ids)) group by t.pid;
  end if;
  if p_example_ids is not null then
    delete from set_examples where set_id = v_id;
    insert into set_examples (set_id, problem_id, position)
    select v_id, pid, min(ord)::int from unnest(p_example_ids) with ordinality as t(pid, ord)
    where not (pid = any(p_problem_ids)) and not (pid = any(coalesce(p_challenge_ids, '{}'))) group by pid;
  end if;
  return v_id;
end $$;
revoke all on function public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[], uuid[], int[]) from public, anon;
grant execute on function public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[], uuid[], int[]) to authenticated;

-- 심화 문제 목록: 단계 · 처음 낸 답이 맞았는지(first_ok) 추가
create or replace function public.get_challenges(p_set_id uuid, p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from problem_sets where id = p_set_id and is_open) then return jsonb_build_object('error', '지금은 풀 수 없는 문제지입니다.'); end if;
  if not exists (select 1 from attempts where set_id = p_set_id and student_no = v_no) then
    return jsonb_build_object('error', '문제지를 먼저 풀어서 내면 심화 문제에 도전할 수 있어요.');
  end if;
  return jsonb_build_object('problems', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'category', p.category, 'kind', p.kind, 'body', p.body, 'choices', p.choices, 'image_url', p.image_url,
      'difficulty', p.difficulty, 'hints', p.hints, 'stage', c.stage, 'n', coalesce(t.n, 0), 'last_ok', t.last_ok,
      'ever_ok', coalesce(t.ever_ok, false), 'first_ok', t.first_ok) order by c.stage, c.position)
    from set_challenges c join problems p on p.id = c.problem_id
    left join lateral (select count(*)::int n, bool_or(pt.is_correct) ever_ok,
        (array_agg(pt.is_correct order by pt.created_at desc, pt.id desc))[1] last_ok,
        (array_agg(pt.is_correct order by pt.created_at, pt.id))[1] first_ok
      from practice_tries pt where pt.student_no = v_no and pt.problem_id = p.id and pt.src_set = p_set_id) t on true
    where c.set_id = p_set_id), '[]'::jsonb));
end $$;
revoke all on function public.get_challenges(uuid, text, text, text) from public;
grant execute on function public.get_challenges(uuid, text, text, text) to anon, authenticated;

-- 심화의 처음 낸 답 (학생 · 문제 · 문제지마다 하나). 정답률 · 오답노트 · 대시보드가 같이 씀
create or replace function public.chal_firsts(p_student_no text default null)
returns table (student_no text, problem_id uuid, set_id uuid, stage int, given text, is_correct boolean, seconds int, created_at timestamptz, ever_ok boolean, n_wrong int)
language sql stable security definer set search_path = public as $$
  select distinct on (pt.student_no, pt.problem_id, pt.src_set)
         pt.student_no, pt.problem_id, pt.src_set, c.stage, pt.given, pt.is_correct, pt.seconds, pt.created_at,
         bool_or(pt.is_correct) over w, (count(*) filter (where not pt.is_correct) over w)::int
  from practice_tries pt
  join set_challenges c on c.set_id = pt.src_set and c.problem_id = pt.problem_id
  where pt.src_set is not null and (p_student_no is null or pt.student_no = p_student_no)
  window w as (partition by pt.student_no, pt.problem_id, pt.src_set)
  order by pt.student_no, pt.problem_id, pt.src_set, pt.created_at, pt.id
$$;
revoke all on function public.chal_firsts(text) from public, anon, authenticated;

-- 학생 내 기록: items에 심화 처음 답도 (stage 2 · 3, 학습지 문제는 stage 1)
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
        from public.chal_firsts(v_no) cf)
      select jsonb_agg(jsonb_build_object(
               'set_title', s.title, 'created_at', u.created_at, 'stage', u.stage,
               'category', p.category, 'is_correct', u.is_correct, 'kind', p.kind, 'difficulty', p.difficulty,
               'label', p.label, 'pos', u.pos,
               'problem_id', case when u.is_correct then null else p.id end,
               'has_twin',   case when u.is_correct then null else exists (select 1 from problems t where t.twin_of = p.id) end,
               'twin_ok',    case when u.is_correct then null else (select tt.is_correct from twin_tries tt where tt.student_no = v_no and tt.problem_id = p.id) end,
               'body',        case when u.is_correct then null else p.body end,
               'choices',     case when u.is_correct then null else p.choices end,
               'image_url',   case when u.is_correct then null else p.image_url end,
               'given',       case when u.is_correct then null else u.given end,
               'answer',      case when u.is_correct then null else p.answer end,
               'explanation', case when u.is_correct then null else p.explanation end)
             order by u.created_at desc, u.stage, u.pos nulls last, u.rid)
      from u
      join problems p on p.id = u.problem_id
      join problem_sets s on s.id = u.set_id), '[]'::jsonb));
end $$;
revoke all on function public.get_my_record(text, text, text) from public;
grant execute on function public.get_my_record(text, text, text) to anon, authenticated;

-- 오답노트: 심화를 처음에 틀린 문제도 (해결 = 심화에서 나중에 맞힘)
create or replace function public.get_wrong_note(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '아직 등록되지 않은 학생입니다.'); end if;
  return jsonb_build_object('items', coalesce((
    with my as (select id, set_id, created_at from attempts where student_no = v_no),
    cf as (select * from public.chal_firsts(v_no) where not is_correct),
    wr0 as (
      select r.problem_id, a.set_id, a.created_at, r.given, r.id::text rid, null::int stage
      from my a join responses r on r.attempt_id = a.id
      where not r.is_correct
      union all
      select pt.problem_id, pt.src_set, pt.created_at, pt.given, 'c' || pt.id, cf.stage
      from practice_tries pt join cf on cf.problem_id = pt.problem_id and cf.set_id = pt.src_set
      where pt.student_no = v_no and not pt.is_correct),
    wr as (
      select w.*, row_number() over (partition by problem_id order by created_at desc, rid desc) rn,
             count(*) over (partition by problem_id) n_wrong
      from wr0 w),
    latest as (select distinct on (set_id) id, set_id from my order by set_id, created_at desc),
    lr as (select r.problem_id, bool_and(r.is_correct) ok from latest l join responses r on r.attempt_id = l.id group by r.problem_id),
    cfix as (select problem_id, bool_or(ever_ok) ok from cf group by problem_id)
    select jsonb_agg(jsonb_build_object(
      'problem_id', p.id, 'set_title', s.title, 'label', p.label, 'pos', si.position, 'stage', w.stage,
      'category', p.category, 'kind', p.kind, 'difficulty', p.difficulty,
      'body', p.body, 'choices', p.choices, 'image_url', p.image_url,
      'given', w.given, 'answer', p.answer, 'explanation', p.explanation,
      'wrong_at', w.created_at, 'n_wrong', w.n_wrong, 'fixed', coalesce(lr.ok, cfix.ok, false),
      'has_twin', exists (select 1 from problems t where t.twin_of = p.id),
      'twin_ok', tt.is_correct, 'twin_given', tt.given, 'twin_at', tt.created_at,
      'review_ok', tt.review_ok, 'review_given', tt.review_given,
      'review_from', case when tt.is_correct = false then (tt.created_at at time zone 'Asia/Seoul')::date + public.retry_days() end)
      order by w.created_at desc, si.position nulls last)
    from wr w
    join problems p on p.id = w.problem_id
    join problem_sets s on s.id = w.set_id
    left join set_items si on si.set_id = w.set_id and si.problem_id = w.problem_id
    left join lr on lr.problem_id = w.problem_id
    left join cfix on cfix.problem_id = w.problem_id
    left join twin_tries tt on tt.student_no = v_no and tt.problem_id = w.problem_id
    where w.rn = 1), '[]'::jsonb));
end $$;
revoke all on function public.get_wrong_note(text, text, text) from public;
grant execute on function public.get_wrong_note(text, text, text) to anon, authenticated;

-- 교사 대시보드 요약: rows 11번째 값 = 단계(1 학습지 · 2 · 3 심화 처음 답). 차시 점수 · 미도달은 화면이 1단계만 씀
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

-- 처음 푼 기록 모음: 심화로 처음 푼 것은 set_id = 그 문제지 (교사 속도 지수에 들어가게)
create or replace function public.first_pool(p_problems uuid[] default null)
returns table (problem_id uuid, student_no text, seconds int, is_correct boolean, attempt_id uuid, set_id uuid)
language sql stable security definer set search_path = public as $$
  with u as (
    select a.student_no, r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id, a.created_at
    from responses r join attempts a on a.id = r.attempt_id
    where not coalesce(r.carried, false) and (p_problems is null or r.problem_id = any(p_problems))
    union all
    select pt.student_no, pt.problem_id, pt.seconds, pt.is_correct, null::uuid, pt.src_set, pt.created_at
    from practice_tries pt where p_problems is null or pt.problem_id = any(p_problems)
  ), firsts as (
    select distinct on (student_no, problem_id) * from u order by student_no, problem_id, created_at
  )
  select f.problem_id, f.student_no, f.seconds, f.is_correct, f.attempt_id, f.set_id from firsts f
  where f.seconds is not null
    and not (f.is_correct and f.seconds <= public.guess_secs() and not public.fast_ok(f.attempt_id, f.problem_id))
    and not coalesce(public.attempt_is_fast(f.attempt_id), false)
$$;
revoke all on function public.first_pool(uuid[]) from public, anon, authenticated;

-- 교사 속도 지수: 문제지 응시 + 심화(연습은 여전히 뺌)
create or replace function public.dash_time_index()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  with pool as (select * from public.first_pool(null)),
  st0 as (
    select problem_id, count(*)::int n_all,
           public.grade_targets(array_agg(seconds order by seconds) filter (where is_correct), count(*)::int) t
    from pool group by problem_id
  ),
  st as (
    select st0.problem_id, public.blend_targets(public.time_est(pr.difficulty, pr.time_factor), st0.t, st0.n_all) t
    from st0 join problems pr on pr.id = st0.problem_id
  ),
  x as (
    select p.student_no, pr.category, pr.difficulty, coalesce(ps.kind, '') = '학습지' lesson, g,
           case when st.t[g] is null then 1.0 else least(p.seconds::numeric / greatest(st.t[g], 1), 3) end ratio
    from pool p
    join st on st.problem_id = p.problem_id
    join problems pr on pr.id = p.problem_id
    left join problem_sets ps on ps.id = p.set_id
    cross join generate_series(1, 8) g
    where p.is_correct and p.set_id is not null   -- 연습(037)은 빼고, 심화(053)는 넣음
  ),
  agg as (
    select student_no, category, difficulty, lesson, max(c)::int cnt,
           array_agg(s order by g) sums, array_agg(ok order by g) oks
    from (select student_no, category, difficulty, lesson, g, round(sum(ratio), 3) s, count(*) filter (where ratio <= 1) ok, count(*) c
          from x group by student_no, category, difficulty, lesson, g) q
    group by student_no, category, difficulty, lesson
  )
  select coalesce(jsonb_agg(jsonb_build_array(student_no, category, difficulty, lesson, cnt) || to_jsonb(sums) || to_jsonb(oks)), '[]'::jsonb)
  into v from agg;
  return v;
end $$;
revoke all on function public.dash_time_index() from public, anon;
grant execute on function public.dash_time_index() to authenticated;

-- 학생 풀이 시간: 심화로 처음 푼 것은 src 'chal' + 그 문제지 (내 기록 문제지 비교 · 유형별에 들어감)
create or replace function public.get_time_stats(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  v_pids uuid[];
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select array_agg(distinct x) into v_pids from (
    select r.problem_id x from responses r join attempts a on a.id = r.attempt_id where a.student_no = v_no and r.seconds is not null
    union select problem_id from practice_tries where student_no = v_no and seconds is not null) q;
  if v_pids is null then return '[]'::jsonb; end if;
  return coalesce((
    with u as (
      select r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.set_id, a.created_at, null::text src
      from responses r join attempts a on a.id = r.attempt_id
      where a.student_no = v_no and not coalesce(r.carried, false)
      union all
      select problem_id, seconds, is_correct, null, src_set, created_at, case when src_set is null then 'practice' else 'chal' end
      from practice_tries where student_no = v_no
    ),
    mine as (select distinct on (problem_id) * from u order by problem_id, created_at),
    pool as (select * from public.first_pool(v_pids)),
    st as (
      select p.problem_id, count(*)::int n_all,
             count(*) filter (where p.is_correct)::int n,
             round(avg(p.seconds) filter (where p.is_correct))::int avg_sec,
             public.grade_targets(array_agg(p.seconds order by p.seconds) filter (where p.is_correct), count(*)::int) targets
      from pool p group by p.problem_id
    )
    select jsonb_agg(jsonb_build_object(
      'problem_id', m.problem_id, 'set_id', m.set_id, 'set_title', coalesce(s.title, '연습'), 'label', p.label, 'category', p.category,
      'difficulty', p.difficulty, 'at', m.created_at, 'position', coalesce(i.position, 100 + c.position), 'src', m.src, 'stage', c.stage,
      'my_sec', m.seconds, 'my_ok', m.is_correct, 'fast', coalesce(public.attempt_is_fast(m.attempt_id), false),
      'guess', m.is_correct and m.seconds <= public.guess_secs() and not public.fast_ok(m.attempt_id, m.problem_id),
      'n', coalesce(st.n, 0), 'n_all', coalesce(st.n_all, 0), 'avg_sec', st.avg_sec,
      'est', coalesce(st.n_all, 0) < 3 * public.time_est_weight(),
      'top_sec', bt.t[1], 'targets', to_jsonb(bt.t))
      order by m.created_at desc, coalesce(i.position, 100 + c.position))
    from mine m
    join problems p on p.id = m.problem_id
    left join problem_sets s on s.id = m.set_id
    left join set_items i on i.set_id = m.set_id and i.problem_id = m.problem_id
    left join set_challenges c on m.src = 'chal' and c.set_id = m.set_id and c.problem_id = m.problem_id
    left join st on st.problem_id = m.problem_id
    cross join lateral (select public.blend_targets(public.time_est(p.difficulty, p.time_factor), st.targets, coalesce(st.n_all, 0)) t) bt
    where m.seconds is not null), '[]'::jsonb);
end $$;
revoke all on function public.get_time_stats(text, text, text) from public;
grant execute on function public.get_time_stats(text, text, text) to anon, authenticated;

-- 걸음: 심화 단계를 다 풀면(모든 문제에 답) +5 (문제지 제출 보너스와 같음)
create or replace function public.get_my_steps(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    with att as (
      select a.id, a.created_at, public.attempt_is_fast(a.id) fast from attempts a where a.student_no = v_no
    ), r as (
      select t.id, t.created_at, t.fast, rs.is_correct,
             coalesce(rs.given, '') <> '' and not coalesce(rs.carried, false)
             and (rs.seconds is null or rs.seconds > public.guess_secs() or (rs.is_correct and public.fast_ok(t.id, rs.problem_id))) counted
      from att t join responses rs on rs.attempt_id = t.id
    ), cf as (select * from public.chal_firsts(v_no)
    ), ev as (
      select created_at at,
             case when fast then 0 else count(*) filter (where counted) end::int solved,
             case when fast then 0 else count(*) filter (where counted and is_correct) end::int correct,
             not fast submit
      from r group by id, created_at, fast
      union all
      select created_at, (coalesce(given, '') <> '')::int, (coalesce(given, '') <> '' and is_correct)::int, false
      from twin_tries where student_no = v_no
      union all
      select review_at, (coalesce(review_given, '') <> '')::int, (coalesce(review_given, '') <> '' and coalesce(review_ok, false))::int, false
      from twin_tries where student_no = v_no and review_at is not null
      union all
      select pt.created_at, c::int, (c and pt.is_correct)::int, false
      from practice_tries pt
      cross join lateral (select coalesce(pt.given, '') <> '' and (pt.seconds is null or pt.seconds > public.guess_secs()
                                 or (pt.is_correct and public.fast_ok(null, pt.problem_id))) c) q
      where pt.student_no = v_no
      union all
      select max(cf.created_at), 0, 0, true
      from cf group by cf.set_id, cf.stage
      having count(*) = (select count(*) from set_challenges c2 where c2.set_id = cf.set_id and c2.stage = cf.stage)
    )
    select jsonb_agg(jsonb_build_array(at, solved, correct, submit) order by at) from ev), '[]'::jsonb);
end $$;
revoke all on function public.get_my_steps(text, text, text) from public;
grant execute on function public.get_my_steps(text, text, text) to anon, authenticated;

-- 발표 화면 칩: 이번 수업에서 두 걸음 · 세 걸음에 들어간 학생 수(이름 없음)
create or replace function public.present_status(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks; s problem_sets; v_total int; v_in int; v_done int; v_sub int; v_res int; v_ans int; v_s2 int; v_s3 int;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('set', null); end if;
  select * into s from problem_sets where id = d.set_id;
  select count(*) into v_total from set_items where set_id = d.set_id;
  select count(*), count(*) filter (where ls.submitted_at is not null or ls.answered >= v_total), count(*) filter (where ls.submitted_at is not null),
         coalesce(sum(case when ls.submitted_at is not null then v_total else least(ls.answered, v_total) end), 0)
    into v_in, v_done, v_sub, v_ans
    from live_seen ls where ls.set_id = d.set_id and ls.live_at = s.live_at;
  select count(*) into v_res from attempts a where a.set_id = d.set_id and a.in_class and s.live_at is not null and a.created_at >= s.live_at;
  select count(distinct pt.student_no) filter (where c.stage = 2), count(distinct pt.student_no) filter (where c.stage = 3)
    into v_s2, v_s3
    from practice_tries pt join set_challenges c on c.set_id = pt.src_set and c.problem_id = pt.problem_id
   where pt.src_set = d.set_id and s.live_at is not null and pt.created_at >= s.live_at;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'live_on', s.live_on, 'live_at', s.live_at,
    'total', v_total, 'joined', v_in, 'done', v_done, 'submitted', v_sub, 'results', v_res, 'answered', v_ans,
    'stage2', coalesce(v_s2, 0), 'stage3', coalesce(v_s3, 0),
    'phase', public.solve_phase(s), 'end_in', public.solve_end_in(s),
    'explain', coalesce(s.live_on and s.explain_at > s.live_at, false));
end $$;
