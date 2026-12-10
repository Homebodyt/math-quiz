-- 050: 학습지(문제지)를 지워도 문제는 남겨 유형별 연습으로 (2026-12 사용자: 문제 수는 많을수록 좋음)
-- delete_set(p_set_id): 문제지만 지움(문제지의 응시 기록 · 수업 기록은 예전처럼 같이 지워짐).
-- 그 문제지의 기본 문제 · 심화 · 예제는 문제 은행에 남고, **다른 문제지에 안 쓰이는 것**만 연습 문제로 켬
-- (다른 문제지에 아직 있는 문제를 연습으로 열면 그 문제지를 풀기 전에 정답 · 해설이 보이므로).
-- 과목은 문제에 없으면 문제지 과목. 쌍둥이(twin_of)는 연습으로 안 켬. 여러 번 실행해도 안전.

create or replace function public.delete_set(p_set_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_subject text; v_ids uuid[]; v_n int := 0;
begin
  if not public.is_owner() then raise exception 'not allowed'; end if;
  select subject into v_subject from problem_sets where id = p_set_id;
  if not found then return jsonb_build_object('practice', 0); end if;
  select coalesce(array_agg(distinct pid), '{}') into v_ids from (
    select problem_id pid from set_items where set_id = p_set_id
    union select problem_id from set_challenges where set_id = p_set_id
    union select problem_id from set_examples where set_id = p_set_id) t;
  delete from problem_sets where id = p_set_id;
  update problems p set practice = true, subject = coalesce(p.subject, v_subject, '확률과 통계')
   where p.id = any(v_ids) and p.twin_of is null and not p.practice
     and not exists (select 1 from set_items i where i.problem_id = p.id)
     and not exists (select 1 from set_challenges c where c.problem_id = p.id)
     and not exists (select 1 from set_examples e where e.problem_id = p.id);
  get diagnostics v_n = row_count;
  return jsonb_build_object('practice', v_n);
end $$;
revoke all on function public.delete_set(uuid) from public;
grant execute on function public.delete_set(uuid) to authenticated;
