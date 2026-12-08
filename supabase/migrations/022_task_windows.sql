-- 수행평가 제출 받기 예약 (여러 번 실행해도 안전)
-- 교사가 '시작 ~ 끝' 시간을 여러 개(띄엄띄엄 있는 날짜) 정해 두면 그 사이에만 저절로 열림.
-- 지금 바로 여는 것(is_open + open_until)은 그대로 쓰고, 둘 중 하나라도 열려 있으면 열림.

alter table public.tasks add column if not exists windows jsonb not null default '[]'::jsonb;  -- [{"s": 시작, "e": 끝}, …] 시작 순

-- 열려 있나: 지금 바로 연 것 또는 지금이 예약 시간 안
create or replace function public.task_is_open(t public.tasks)
returns boolean language sql stable as $$
  select (t.is_open and (t.open_until is null or t.open_until > now()))
      or exists (select 1 from jsonb_array_elements(coalesce(t.windows, '[]'::jsonb)) w
                 where (w ->> 's')::timestamptz <= now() and (w ->> 'e')::timestamptz > now())
$$;

-- 지금 열린 것이 언제 닫히나 (null = 교사가 닫을 때까지, 닫혀 있으면 null)
create or replace function public.task_open_end(t public.tasks)
returns timestamptz language sql stable as $$
  select case
    when t.is_open and t.open_until is null then null
    else (select max(x) from (
            select t.open_until as x where t.is_open and t.open_until > now()
            union all
            select (w ->> 'e')::timestamptz from jsonb_array_elements(coalesce(t.windows, '[]'::jsonb)) w
              where (w ->> 's')::timestamptz <= now() and (w ->> 'e')::timestamptz > now()) z)
  end
$$;

-- 교사: 예약 시간 저장 (지난 것은 버림, 30개까지, 60일 안)
create or replace function public.set_task_windows(p_task_id uuid, p_windows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; t tasks;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  if jsonb_typeof(coalesce(p_windows, '[]'::jsonb)) <> 'array' then raise exception '예약 모양이 맞지 않아요.'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_windows, '[]'::jsonb)) w
             where (w ->> 'e')::timestamptz <= (w ->> 's')::timestamptz) then
    raise exception '끝 시각은 시작 시각보다 뒤여야 해요.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_windows, '[]'::jsonb)) w
             where (w ->> 'e')::timestamptz > now() + interval '60 days') then
    raise exception '60일 안으로 정해 주세요.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('s', s, 'e', e) order by s), '[]'::jsonb) into v
  from (select (w ->> 's')::timestamptz s, (w ->> 'e')::timestamptz e
        from jsonb_array_elements(coalesce(p_windows, '[]'::jsonb)) w) q
  where e > now();
  if jsonb_array_length(v) > 30 then raise exception '예약은 30개까지 넣을 수 있어요.'; end if;
  update tasks set windows = v where id = p_task_id returning * into t;
  if not found then raise exception '수행평가를 찾지 못했어요.'; end if;
  return jsonb_build_object('is_open', public.task_is_open(t), 'open_until', public.task_open_end(t), 'windows', t.windows);
end $$;
revoke all on function public.set_task_windows(uuid, jsonb) from public;
grant execute on function public.set_task_windows(uuid, jsonb) to authenticated;

-- 교사: 지금 바로 열기/닫기. 닫으면 지금 진행 중인 예약도 끝냄(앞으로의 예약은 남김)
create or replace function public.set_task_open(p_task_id uuid, p_open boolean, p_minutes int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t tasks;
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  if p_open then
    update tasks set is_open = true, opened_at = now(),
      open_until = case when p_minutes is null then null else now() + make_interval(mins => greatest(1, least(p_minutes, 60 * 24 * 60))) end
    where id = p_task_id returning * into t;
  else
    update tasks set is_open = false, open_until = null,
      windows = coalesce((select jsonb_agg(w order by (w ->> 's')::timestamptz)
                          from jsonb_array_elements(windows) w where (w ->> 's')::timestamptz > now()), '[]'::jsonb)
    where id = p_task_id returning * into t;
  end if;
  return jsonb_build_object('is_open', public.task_is_open(t), 'open_until', public.task_open_end(t));
end $$;
revoke all on function public.set_task_open(uuid, boolean, int) from public;
grant execute on function public.set_task_open(uuid, boolean, int) to authenticated;

-- 학생: 열린 과제 (open_until = 지금 열린 것이 닫히는 때, 정렬은 최근에 열린 순)
create or replace function public.get_open_tasks(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  if not exists (select 1 from tasks t where public.task_is_open(t)) then return '[]'::jsonb; end if;
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'title', t.title, 'subject', t.subject, 'guide', t.guide, 'kinds', t.kinds, 'open_until', public.task_open_end(t),
      'sub', (select jsonb_build_object('submitted_at', s.submitted_at, 'complete', s.complete, 'body', s.body, 'version', s.version,
                'files', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'name', f.name, 'size', f.size) order by f.id)
                                   from task_files f where f.sub_id = s.id), '[]'::jsonb))
              from task_subs s where s.task_id = t.id and s.student_no = v_no))
      order by t.opened_at desc nulls last, t.created_at desc)
    from tasks t where public.task_is_open(t)), '[]'::jsonb);
end $$;
revoke all on function public.get_open_tasks(text, text, text) from public;
grant execute on function public.get_open_tasks(text, text, text) to anon, authenticated;
