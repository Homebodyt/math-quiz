-- 058: '걸음 시리즈' 이름을 '단원 문제집' · STEP 1~3으로 (2026-12 사용자). 열 이름(series_*)은 그대로, 종류 글자만 바꿈
update problem_sets set kind = '단원 문제집' where kind = '걸음 시리즈';

create or replace function public.set_series(p_set_id uuid, p_step int, p_unit text, p_no int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception '담당 교사만 바꿀 수 있습니다.'; end if;
  if p_step is null then
    update problem_sets set series_step = null, series_unit = null, series_no = null,
           kind = case when kind in ('단원 문제집', '걸음 시리즈') then '실전 점검' else kind end
     where id = p_set_id;
  else
    if p_step not between 1 and 3 then raise exception 'STEP은 1 · 2 · 3 중 하나예요.'; end if;
    if coalesce(trim(p_unit), '') = '' then raise exception '단원을 적어 주세요.'; end if;
    update problem_sets set series_step = p_step, series_unit = left(trim(p_unit), 40), series_no = p_no, kind = '단원 문제집'
     where id = p_set_id;
  end if;
end $$;
revoke all on function public.set_series(uuid, int, text, int) from public, anon;
grant execute on function public.set_series(uuid, int, text, int) to authenticated;
