-- 문제지 과목(대수 · 미적분Ⅰ · 확률과 통계 · 미적분Ⅱ …) — 학생 화면 과목 필터용 (여러 번 실행해도 안전)
alter table public.problem_sets add column if not exists subject text;
update public.problem_sets set subject = '확률과 통계' where subject is null;   -- 지금까지 만든 문제지는 모두 확률과 통계
alter table public.problem_sets alter column subject set default '확률과 통계';
alter table public.problem_sets alter column subject set not null;
alter table public.problem_sets drop constraint if exists problem_sets_subject_len;
alter table public.problem_sets add constraint problem_sets_subject_len check (char_length(subject) between 1 and 20);

-- 학생: 공개 문제지 목록에 과목 포함
drop function if exists public.get_open_sets();
create function public.get_open_sets()
returns table (id uuid, title text, problem_count int, mode text, subject text)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, (select count(*)::int from set_items i where i.set_id = s.id), s.mode, s.subject
  from problem_sets s
  where s.is_open
  order by s.created_at desc;
$$;
grant execute on function public.get_open_sets() to anon, authenticated;

-- 교사: 문제지 저장에 과목 추가
drop function if exists public.save_set(uuid, text, boolean, uuid[], text);
drop function if exists public.save_set(uuid, text, boolean, uuid[], text, text);
create function public.save_set(
  p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text default 'all', p_subject text default '확률과 통계')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_subject text := coalesce(nullif(trim(p_subject), ''), '확률과 통계');
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  if coalesce(p_mode, 'all') not in ('all', 'timed', 'sheet') then raise exception '풀이 방식이 올바르지 않습니다.'; end if;
  if v_id is null then
    insert into problem_sets (title, is_open, mode, subject) values (p_title, p_is_open, coalesce(p_mode, 'all'), v_subject) returning id into v_id;
  else
    update problem_sets set title = p_title, is_open = p_is_open, mode = coalesce(p_mode, 'all'), subject = v_subject where id = v_id;
  end if;
  delete from set_items where set_id = v_id;
  insert into set_items (set_id, problem_id, position)
  select v_id, pid, ord::int from unnest(p_problem_ids) with ordinality as t(pid, ord);
  return v_id;
end $$;
revoke all on function public.save_set(uuid, text, boolean, uuid[], text, text) from public;
grant execute on function public.save_set(uuid, text, boolean, uuid[], text, text) to authenticated;
