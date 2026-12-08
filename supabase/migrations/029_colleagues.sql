-- 029: 동료 교사(보기 권한) 계정 (2026-12 사용자 요청)
-- 동료 교사는 대시보드 보기 · 수업 모드 진행 · 수행평가 제출 현황 보기만. 모든 반을 봄.
-- 문제 · 문제지 · 학생 · 수행평가 만들기/바꾸기/지우기는 담당 교사(owner)만.
-- 계정(이메일 · 비밀번호)은 Supabase 대시보드 Authentication → Users → Add user에서 만들고,
-- 교사 화면 '동료 교사'에서 이메일을 넣으면 들어올 수 있음. 여러 번 실행해도 안전.

alter table public.teachers add column if not exists role text not null default 'owner';
alter table public.teachers add column if not exists name text;
alter table public.teachers add column if not exists added_at timestamptz not null default now();
do $$ begin
  alter table public.teachers add constraint teachers_role_chk check (role in ('owner', 'viewer'));
exception when duplicate_object then null; end $$;

create or replace function public.is_owner()
 returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.teachers t
                 where lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and t.role = 'owner');
$$;
create or replace function public.my_role()
 returns text language sql stable security definer set search_path to 'public' as $$
  select t.role from public.teachers t where lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', '')) limit 1;
$$;

-- 표: 읽기는 교사 모두, 쓰기는 담당 교사만
do $$ declare t text; begin
  foreach t in array array['app_settings','attempts','problem_sets','problems','responses','set_items','students'] loop
    execute format('drop policy if exists teacher_all on public.%I', t);
    execute format('drop policy if exists teacher_read on public.%I', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy teacher_read on public.%I for select to authenticated using (public.is_teacher())', t);
    execute format('create policy owner_all on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
  end loop;
end $$;
drop policy if exists tasks_teacher_all on public.tasks;
drop policy if exists tasks_teacher_read on public.tasks;
drop policy if exists tasks_owner_all on public.tasks;
create policy tasks_teacher_read on public.tasks for select to authenticated using (public.is_teacher());
create policy tasks_owner_all on public.tasks for all to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists feedback_teacher_delete on public.feedback;
create policy feedback_teacher_delete on public.feedback for delete to authenticated using (public.is_owner());
drop policy if exists work_teacher_delete on public.work;
create policy work_teacher_delete on public.work for delete to authenticated using (public.is_owner());
drop policy if exists task_subs_teacher_delete on public.task_subs;
create policy task_subs_teacher_delete on public.task_subs for delete to authenticated using (public.is_owner());
drop policy if exists twin_tries_teacher_delete on public.twin_tries;
create policy twin_tries_teacher_delete on public.twin_tries for delete to authenticated using (public.is_owner());

drop policy if exists "problem images: teacher insert" on storage.objects;
create policy "problem images: teacher insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'problem-images' and public.is_owner());
drop policy if exists "problem images: teacher update" on storage.objects;
create policy "problem images: teacher update" on storage.objects for update to authenticated
  using (bucket_id = 'problem-images' and public.is_owner());
drop policy if exists "problem images: teacher delete" on storage.objects;
create policy "problem images: teacher delete" on storage.objects for delete to authenticated
  using (bucket_id = 'problem-images' and public.is_owner());

-- 동료 교사 목록 · 추가 · 빼기 (담당 교사만)
create or replace function public.list_teachers()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('email', t.email, 'role', t.role, 'name', t.name, 'added_at', t.added_at,
      'has_account', exists (select 1 from auth.users u where lower(u.email) = lower(t.email)))
    order by t.role, t.added_at) from public.teachers t), '[]'::jsonb);
end $$;
create or replace function public.add_colleague(p_email text, p_name text)
 returns void language plpgsql security definer set search_path to 'public' as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception '이메일 주소를 확인해 주세요.'; end if;
  if exists (select 1 from public.teachers t where lower(t.email) = e) then raise exception '이미 들어 있는 이메일이에요.'; end if;
  insert into public.teachers (email, role, name) values (e, 'viewer', nullif(left(trim(coalesce(p_name, '')), 20), ''));
end $$;
create or replace function public.remove_colleague(p_email text)
 returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  delete from public.teachers t where lower(t.email) = lower(trim(coalesce(p_email, ''))) and t.role = 'viewer';
end $$;

revoke all on function public.list_teachers() from public, anon;
revoke all on function public.add_colleague(text, text) from public, anon;
revoke all on function public.remove_colleague(text) from public, anon;
grant execute on function public.is_owner() to anon, authenticated;
grant execute on function public.my_role() to authenticated;
grant execute on function public.list_teachers() to authenticated;
grant execute on function public.add_colleague(text, text) to authenticated;
grant execute on function public.remove_colleague(text) to authenticated;

-- 바꾸는 함수는 담당 교사만 (아래는 기존 함수에서 확인 줄만 is_owner로 바꾼 것)
CREATE OR REPLACE FUNCTION public.new_sync_key()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare k text := encode(gen_random_bytes(24), 'hex');
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  update app_settings set sync_key_hash = encode(digest(k, 'sha256'), 'hex') where id = 1;
  return k;
end $function$;

CREATE OR REPLACE FUNCTION public.save_set(p_id uuid, p_title text, p_is_open boolean, p_problem_ids uuid[], p_mode text DEFAULT 'all'::text, p_subject text DEFAULT '확률과 통계'::text, p_kind text DEFAULT '실전 점검'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.set_signup(p_open boolean)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v timestamptz;
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  insert into app_settings (id) values (1) on conflict (id) do nothing;
  update app_settings set signup_until = case when p_open then now() + interval '1 day' end where id = 1
  returning signup_until into v;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.set_task_open(p_task_id uuid, p_open boolean, p_minutes integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t tasks;
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.set_task_windows(p_task_id uuid, p_windows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v jsonb; t tasks;
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.update_student(p_old_no text, p_new_no text, p_new_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_no   text := left(trim(coalesce(p_new_no, '')), 20);
  v_name text := left(trim(coalesce(p_new_name, '')), 30);
begin
  if not public.is_owner() then raise exception '보기 권한 계정은 바꿀 수 없어요.'; end if;
  if v_no = '' or v_name = '' then raise exception '학번과 이름을 입력하세요.'; end if;
  if not exists (select 1 from students where student_no = p_old_no) then raise exception '학생을 찾을 수 없습니다.'; end if;
  if v_no <> p_old_no and exists (select 1 from students where student_no = v_no) then
    raise exception '%', '학번 ' || v_no || '은(는) 이미 가입한 학생이 있어요.';
  end if;
  update students set student_no = v_no, student_name = v_name where student_no = p_old_no;
  update attempts set student_no = v_no, student_name = v_name where student_no = p_old_no;
end $function$;
