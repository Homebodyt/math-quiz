-- 049: 예제 (2026-12 사용자: 예제는 교사가 칠판에서 무조건 풀어 줌 → 예제 슬라이드를 따로 만들지 않고
-- 학습지 문제 중 '예제'로 표시한 것을 발표 화면이 크게 띄움, 전자칠판 필기). 학생 풀기 · 점수 · 정답률에는 안 섞임(set_items와 따로).
-- 여러 번 실행해도 안전.
create table if not exists public.set_examples (
  set_id     uuid not null references public.problem_sets(id) on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  position   int not null default 1,
  primary key (set_id, problem_id)
);
alter table public.set_examples enable row level security;
drop policy if exists set_examples_teacher_read on public.set_examples;
create policy set_examples_teacher_read on public.set_examples for select to authenticated using (public.is_teacher());
drop policy if exists set_examples_owner_all on public.set_examples;
create policy set_examples_owner_all on public.set_examples for all to authenticated using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.set_examples to authenticated;

-- 문제지 저장: 예제 목록(p_example_ids)도. null이면 그대로 둠
drop function if exists public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[]);
create or replace function public.save_set(p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text default 'all', p_subject text default '확률과 통계', p_kind text default '실전 점검', p_challenge_ids uuid[] default null, p_example_ids uuid[] default null)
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
  if p_example_ids is not null then
    delete from set_examples where set_id = v_id;
    insert into set_examples (set_id, problem_id, position)
    select v_id, pid, min(ord)::int from unnest(p_example_ids) with ordinality as t(pid, ord)
    where not (pid = any(p_problem_ids)) and not (pid = any(coalesce(p_challenge_ids, '{}'))) group by pid;
  end if;
  return v_id;
end $$;
revoke all on function public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[], uuid[]) from public, anon;
grant execute on function public.save_set(uuid, text, boolean, uuid[], text, text, text, uuid[], uuid[]) to authenticated;

-- 교실 컴퓨터: 연결 문제지의 예제 (교사 코드가 열쇠 → 정답 · 해설 포함, 화면에서 눌러야 보임)
create or replace function public.present_examples(p_code text, p_deck uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d decks;
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null or d.set_id is null then return jsonb_build_object('items', '[]'::jsonb); end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'label', coalesce(nullif(p.label, ''), '예제 ' || e.position), 'kind', p.kind, 'body', p.body, 'choices', p.choices,
      'image_url', p.image_url, 'answer', p.answer, 'explanation', p.explanation) order by e.position)
    from set_examples e join problems p on p.id = e.problem_id where e.set_id = d.set_id), '[]'::jsonb));
end $$;
grant execute on function public.present_examples(text, uuid) to anon, authenticated;
