-- 046: 심화 문제 (2026-12 사용자: 다 푼 학생은 심화 문제를 풀게 · 못 푼 학생도 나중에 따로 풀 수 있게)
-- 문제지마다 심화 문제를 따로 둠(set_challenges, set_items와 별개 → 점수 · 정답률 · 대시보드 · 발표 결과에 안 섞임).
-- 문제지를 한 번 낸 학생은 언제든 풀 수 있음(횟수 제한 없음, 낼 때마다 정답 · 해설). 결과는 practice_tries(src_set = 문제지)에만. 여러 번 실행해도 안전.
create table if not exists public.set_challenges (
  set_id     uuid not null references public.problem_sets(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  position   int not null default 1,
  primary key (set_id, problem_id)
);
alter table public.set_challenges enable row level security;
drop policy if exists set_challenges_teacher_read on public.set_challenges;
create policy set_challenges_teacher_read on public.set_challenges for select to authenticated using (public.is_teacher());
drop policy if exists set_challenges_owner_all on public.set_challenges;
create policy set_challenges_owner_all on public.set_challenges for all to authenticated using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.set_challenges to authenticated;

alter table public.practice_tries add column if not exists src_set uuid references public.problem_sets(id) on delete set null;
create index if not exists practice_tries_src_set_idx on public.practice_tries(src_set) where src_set is not null;

-- 문제지 저장: 심화 문제 목록(p_challenge_ids)도. null이면 그대로 둠(예전 화면에서 저장해도 안 지워짐)
drop function if exists public.save_set(uuid, text, boolean, uuid[], text, text, text);
create or replace function public.save_set(p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text default 'all', p_subject text default '확률과 통계', p_kind text default '실전 점검', p_challenge_ids uuid[] default null)
 returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_id uuid := p_id;
  v_subject text := coalesce(nullif(trim(p_subject), ''), '확률과 통계');
  v_kind text := left(coalesce(nullif(trim(p_kind), ''), '실전 점검'), 20);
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
    delete from set_challenges where set_id = v_id;
    insert into set_challenges (set_id, problem_id, position)
    select v_id, pid, min(ord)::int from unnest(p_challenge_ids) with ordinality as t(pid, ord)
    where not (pid = any(p_problem_ids)) group by pid;
  end if;
  return v_id;
end $$;
revoke all on function public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[]) from public, anon;
grant execute on function public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[]) to authenticated;

-- 학생 문제지 목록: 심화 문제 수
drop function if exists public.get_open_sets();
create function public.get_open_sets()
 returns table(id uuid, title text, problem_count integer, mode text, subject text, kind text, live_on boolean, live_at timestamptz, challenge_count integer)
 language sql stable security definer set search_path to 'public' as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id), s.mode, s.subject, s.kind, s.live_on, s.live_at,
         (select count(*)::int from set_challenges c where c.set_id = s.id)
  from problem_sets s
  where s.is_open
  order by s.live_on desc, s.created_at desc;
$$;
grant execute on function public.get_open_sets() to anon, authenticated;

-- 심화 문제 목록 (정답 · 해설 없이) + 내 기록 [푼 횟수, 마지막에 맞힘?, 한 번이라도 맞힘?]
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
      'difficulty', p.difficulty, 'hints', p.hints, 'n', coalesce(t.n, 0), 'last_ok', t.last_ok, 'ever_ok', coalesce(t.ever_ok, false)) order by c.position)
    from set_challenges c join problems p on p.id = c.problem_id
    left join lateral (select count(*)::int n, bool_or(pt.is_correct) ever_ok,
        (array_agg(pt.is_correct order by pt.created_at desc))[1] last_ok
      from practice_tries pt where pt.student_no = v_no and pt.problem_id = p.id and pt.src_set = p_set_id) t on true
    where c.set_id = p_set_id), '[]'::jsonb));
end $$;
revoke all on function public.get_challenges(uuid, text, text, text) from public;
grant execute on function public.get_challenges(uuid, text, text, text) to anon, authenticated;

create or replace function public.submit_challenge(p_set_id uuid, p_problem_id uuid, p_student_no text, p_student_name text, p_pin text, p_given text, p_seconds int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); p problems; v_ok boolean;
  v_given text := left(coalesce(p_given, ''), 100);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select p2.* into p from set_challenges c join problems p2 on p2.id = c.problem_id join problem_sets s on s.id = c.set_id
   where c.set_id = p_set_id and c.problem_id = p_problem_id and s.is_open;
  if not found then return jsonb_build_object('error', '지금은 풀 수 없는 심화 문제예요.'); end if;
  if not exists (select 1 from attempts where set_id = p_set_id and student_no = v_no) then
    return jsonb_build_object('error', '문제지를 먼저 풀어서 내면 심화 문제에 도전할 수 있어요.');
  end if;
  if trim(v_given) = '' then return jsonb_build_object('error', '답을 입력해 주세요.'); end if;
  v_ok := public.answers_match(v_given, p.answer);
  insert into practice_tries (student_no, problem_id, given, is_correct, seconds, src_set)
  values (v_no, p.id, v_given, v_ok, greatest(0, least(coalesce(p_seconds, 0), 3600)), p_set_id);
  return jsonb_build_object('is_correct', v_ok, 'given', v_given, 'answer', p.answer, 'explanation', p.explanation);
end $$;
revoke all on function public.submit_challenge(uuid, uuid, text, text, text, text, int) from public;
grant execute on function public.submit_challenge(uuid, uuid, text, text, text, text, int) to anon, authenticated;
