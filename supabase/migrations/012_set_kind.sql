-- 문제지 종류(학습지 · 실전 점검 · 보충 …): 학생 화면 '종류' 상자와 대시보드 '학습지 제외'에 씀 (여러 번 실행해도 안전)
-- 종류는 교사가 문제지를 만들 때 고르거나 새로 적는다 (나중에 종류가 늘어나도 됨)
alter table public.problem_sets add column if not exists kind text;
update public.problem_sets set kind = case when title like '%차시%' then '학습지' when title like '%보충%' then '보충' else '실전 점검' end
 where kind is null;
alter table public.problem_sets alter column kind set default '실전 점검';
alter table public.problem_sets alter column kind set not null;
alter table public.problem_sets drop constraint if exists problem_sets_kind_len;
alter table public.problem_sets add constraint problem_sets_kind_len check (char_length(kind) between 1 and 20);

-- 학생: 공개 문제지 목록에 종류 포함
drop function if exists public.get_open_sets();
create function public.get_open_sets()
returns table (id uuid, title text, problem_count int, mode text, subject text, kind text)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id), s.mode, s.subject, s.kind
  from problem_sets s
  where s.is_open
  order by s.created_at desc;
$$;
grant execute on function public.get_open_sets() to anon, authenticated;

-- 교사: 문제지 저장에 종류 추가
drop function if exists public.save_set(uuid, text, boolean, uuid[], text, text);
drop function if exists public.save_set(uuid, text, boolean, uuid[], text, text, text);
create function public.save_set(
  p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text default 'all',
  p_subject text default '확률과 통계', p_kind text default '실전 점검')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_subject text := coalesce(nullif(trim(p_subject), ''), '확률과 통계');
  v_kind text := left(coalesce(nullif(trim(p_kind), ''), '실전 점검'), 20);
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  if coalesce(p_mode, 'all') not in ('all', 'timed', 'sheet') then raise exception '풀이 방식이 올바르지 않습니다.'; end if;
  if v_id is null then
    insert into problem_sets (title, is_open, mode, subject, kind) values (p_title, p_is_open, coalesce(p_mode, 'all'), v_subject, v_kind) returning id into v_id;
  else
    update problem_sets set title = p_title, is_open = p_is_open, mode = coalesce(p_mode, 'all'), subject = v_subject, kind = v_kind where id = v_id;
  end if;
  delete from set_items where set_id = v_id;
  insert into set_items (set_id, problem_id, position)
  select v_id, pid, ord::int from unnest(p_problem_ids) with ordinality as t(pid, ord);
  return v_id;
end $$;
revoke all on function public.save_set(uuid, text, boolean, uuid[], text, text, text) from public;
grant execute on function public.save_set(uuid, text, boolean, uuid[], text, text, text) to authenticated;
