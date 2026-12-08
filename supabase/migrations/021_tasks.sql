-- 수행평가 제출 (여러 번 실행해도 안전)
-- 교사가 과제를 만들고 [제출 받기]를 열어 둔 동안만 학생이 앱으로 제출(사진 · 파일 · 글 · 펜).
-- 파일은 먼저 이 DB에 저장 → 교사 구글 계정의 Apps Script가 5분마다 가져가 드라이브(과제/반/학생 폴더) +
-- '제출 목록' 시트에 정리하고, 옮긴 파일은 DB에서 지움(data = null). 드라이브 연결 열쇠(sync key)로만 가져갈 수 있음.

-- ① 과제
create table if not exists public.tasks (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 100),
  subject     text not null default '확률과 통계',
  guide       text not null default '',                       -- 학생에게 보여 줄 안내
  kinds       text[] not null default '{photo,file,text,pen}', -- 받을 모양: photo 사진 · file 파일 · text 글 · pen 펜
  is_open     boolean not null default false,
  open_until  timestamptz,                                    -- 이때 저절로 닫힘 (null = 교사가 닫을 때까지)
  opened_at   timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.tasks enable row level security;
drop policy if exists tasks_teacher_all on public.tasks;
create policy tasks_teacher_all on public.tasks for all to authenticated using (public.is_teacher()) with check (public.is_teacher());

-- ② 제출 (학생마다 한 줄, 다시 내면 version이 올라가고 파일은 새로)
create table if not exists public.task_subs (
  id            bigserial primary key,
  task_id       uuid not null references public.tasks(id) on delete cascade,
  student_no    text not null references public.students(student_no) on update cascade on delete cascade,
  student_name  text,
  body          text not null default '',
  version       int not null default 1,
  file_count    int not null default 0,
  complete      boolean not null default false,   -- 파일이 모두 올라왔는지
  submitted_at  timestamptz not null default now(),
  synced_at     timestamptz,                       -- 드라이브로 옮긴 때 (다시 내면 null)
  synced_version int,
  drive_folder  text,                              -- 드라이브 학생 폴더 id
  unique (task_id, student_no)
);
create index if not exists task_subs_sync_idx on public.task_subs(complete, synced_at);
alter table public.task_subs enable row level security;
drop policy if exists task_subs_teacher_read on public.task_subs;
create policy task_subs_teacher_read on public.task_subs for select to authenticated using (public.is_teacher());
drop policy if exists task_subs_teacher_delete on public.task_subs;
create policy task_subs_teacher_delete on public.task_subs for delete to authenticated using (public.is_teacher());

-- ③ 제출 파일 (data = base64, 드라이브로 옮기면 null)
create table if not exists public.task_files (
  id         bigserial primary key,
  sub_id     bigint not null references public.task_subs(id) on delete cascade,
  kind       text not null check (kind in ('photo', 'file', 'pen')),
  name       text not null,
  mime       text not null default 'application/octet-stream',
  size       int not null default 0,
  data       text,
  uploaded   boolean not null default false,
  drive_id   text,
  created_at timestamptz not null default now()
);
create index if not exists task_files_sub_idx on public.task_files(sub_id);
alter table public.task_files enable row level security;
drop policy if exists task_files_teacher_read on public.task_files;
create policy task_files_teacher_read on public.task_files for select to authenticated using (public.is_teacher());

-- ④ 드라이브 연결 열쇠 (해시만 저장)
alter table public.app_settings add column if not exists sync_key_hash text;
alter table public.app_settings add column if not exists synced_at timestamptz;   -- Apps Script가 마지막으로 다녀간 때

create or replace function public.task_is_open(t public.tasks)
returns boolean language sql stable as $$ select t.is_open and (t.open_until is null or t.open_until > now()) $$;

-- ⑤ 교사: 제출 받기 열기/닫기 (p_minutes: 몇 분 동안, null이면 닫을 때까지)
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
    update tasks set is_open = false, open_until = null where id = p_task_id returning * into t;
  end if;
  return jsonb_build_object('is_open', public.task_is_open(t), 'open_until', t.open_until);
end $$;
revoke all on function public.set_task_open(uuid, boolean, int) from public;
grant execute on function public.set_task_open(uuid, boolean, int) to authenticated;

-- ⑥ 교사: 드라이브 연결 열쇠 새로 만들기 (한 번만 보여 줌, 예전 열쇠는 못 씀)
create or replace function public.new_sync_key()
returns text language plpgsql security definer set search_path = public, extensions as $$
declare k text := encode(gen_random_bytes(24), 'hex');
begin
  if not public.is_teacher() then raise exception '교사만 할 수 있어요.'; end if;
  update app_settings set sync_key_hash = encode(digest(k, 'sha256'), 'hex') where id = 1;
  return k;
end $$;
revoke all on function public.new_sync_key() from public;
grant execute on function public.new_sync_key() to authenticated;

-- ⑦ 학생: 열린 과제 + 내 제출 상태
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
      'id', t.id, 'title', t.title, 'subject', t.subject, 'guide', t.guide, 'kinds', t.kinds, 'open_until', t.open_until,
      'sub', (select jsonb_build_object('submitted_at', s.submitted_at, 'complete', s.complete, 'body', s.body, 'version', s.version,
                'files', coalesce((select jsonb_agg(jsonb_build_object('kind', f.kind, 'name', f.name, 'size', f.size) order by f.id)
                                   from task_files f where f.sub_id = s.id), '[]'::jsonb))
              from task_subs s where s.task_id = t.id and s.student_no = v_no))
      order by t.opened_at desc nulls last)
    from tasks t where public.task_is_open(t)), '[]'::jsonb);
end $$;
revoke all on function public.get_open_tasks(text, text, text) from public;
grant execute on function public.get_open_tasks(text, text, text) to anon, authenticated;

-- ⑧ 학생: 제출 시작 (글 + 올릴 파일 목록). 예전 제출은 새것으로 바뀜. 돌려준 파일 id마다 task_add_file로 내용을 올림
create or replace function public.submit_task(p_task_id uuid, p_student_no text, p_student_name text, p_pin text,
  p_body text, p_files jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  t tasks;
  v_sub task_subs;
  v_n int := coalesce(jsonb_array_length(case when jsonb_typeof(p_files) = 'array' then p_files end), 0);
  v_ids bigint[] := '{}';
  v_id bigint;
  f jsonb;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select * into t from tasks where id = p_task_id;
  if not found or not public.task_is_open(t) then return jsonb_build_object('error', '지금은 제출 받는 시간이 아니에요.'); end if;
  if v_n > 10 then return jsonb_build_object('error', '파일은 10개까지 낼 수 있어요.'); end if;
  if char_length(coalesce(p_body, '')) > 20000 then return jsonb_build_object('error', '글이 너무 길어요. (2만 자까지)'); end if;
  if v_n = 0 and trim(coalesce(p_body, '')) = '' then return jsonb_build_object('error', '낼 것이 없어요. 사진·파일·글·펜 중 하나는 넣어 주세요.'); end if;
  if trim(coalesce(p_body, '')) <> '' and not ('text' = any(t.kinds)) then return jsonb_build_object('error', '이 과제는 글을 받지 않아요.'); end if;
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    if not (f ->> 'kind' = any(t.kinds)) then return jsonb_build_object('error', '이 과제가 받지 않는 모양의 파일이 있어요.'); end if;
    if coalesce((f ->> 'size')::int, 0) > 15 * 1024 * 1024 then return jsonb_build_object('error', '파일 하나는 15MB까지 낼 수 있어요.'); end if;
  end loop;

  insert into task_subs (task_id, student_no, student_name, body, file_count, complete, submitted_at)
  values (p_task_id, v_no, (select student_name from students where student_no = v_no), coalesce(p_body, ''), v_n, v_n = 0, now())
  on conflict (task_id, student_no) do update set
    body = excluded.body, file_count = excluded.file_count, complete = excluded.complete,
    version = task_subs.version + 1, submitted_at = now(), synced_at = null
  returning * into v_sub;
  delete from task_files where sub_id = v_sub.id;
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    insert into task_files (sub_id, kind, name, mime, size)
    values (v_sub.id, f ->> 'kind', left(coalesce(nullif(trim(f ->> 'name'), ''), '파일'), 120),
            left(coalesce(f ->> 'mime', 'application/octet-stream'), 100), coalesce((f ->> 'size')::int, 0))
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return jsonb_build_object('status', 'ok', 'version', v_sub.version, 'file_ids', to_jsonb(v_ids), 'complete', v_sub.complete);
end $$;
revoke all on function public.submit_task(uuid, text, text, text, text, jsonb) from public;
grant execute on function public.submit_task(uuid, text, text, text, text, jsonb) to anon, authenticated;

-- ⑨ 학생: 파일 내용 올리기 (base64). 마지막 파일이 올라오면 제출 완료
create or replace function public.task_add_file(p_file_id bigint, p_student_no text, p_student_name text, p_pin text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  v_sub task_subs;
  v_left int;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select s.* into v_sub from task_files f join task_subs s on s.id = f.sub_id join tasks t on t.id = s.task_id
  where f.id = p_file_id and s.student_no = v_no and public.task_is_open(t);
  if not found then return jsonb_build_object('error', '지금은 제출 받는 시간이 아니에요.'); end if;
  if char_length(coalesce(p_data, '')) = 0 or char_length(p_data) > 21000000 then return jsonb_build_object('error', '파일이 비었거나 너무 커요. (15MB까지)'); end if;
  update task_files set data = p_data, uploaded = true where id = p_file_id;
  select count(*) into v_left from task_files where sub_id = v_sub.id and not uploaded;
  if v_left = 0 then update task_subs set complete = true, submitted_at = now() where id = v_sub.id; end if;
  return jsonb_build_object('status', 'ok', 'complete', v_left = 0);
end $$;
revoke all on function public.task_add_file(bigint, text, text, text, text) from public;
grant execute on function public.task_add_file(bigint, text, text, text, text) to anon, authenticated;

-- ⑩ 드라이브 연결(Apps Script): 열쇠가 맞을 때만
create or replace function public.sync_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select coalesce(length(p_key) >= 32 and (select sync_key_hash from app_settings limit 1) = encode(digest(p_key, 'sha256'), 'hex'), false);
$$;
revoke all on function public.sync_key_ok(text) from public;

-- 옮길 제출 목록 (파일 내용은 빼고)
create or replace function public.task_sync_list(p_key text, p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.sync_key_ok(p_key) then return jsonb_build_object('error', '드라이브 연결 열쇠가 맞지 않아요. 교사 화면에서 새 열쇠를 받아 코드에 넣어 주세요.'); end if;
  update app_settings set synced_at = now() where id = 1;
  return jsonb_build_object('subs', coalesce((
    select jsonb_agg(x) from (
      select jsonb_build_object('id', s.id, 'version', s.version, 'task_id', s.task_id, 'task', t.title, 'subject', t.subject,
        'student_no', s.student_no, 'student_name', coalesce(st.student_name, s.student_name), 'body', s.body,
        'submitted_at', s.submitted_at, 'folder', s.drive_folder,
        'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'name', f.name, 'mime', f.mime, 'size', f.size) order by f.id)
                           from task_files f where f.sub_id = s.id), '[]'::jsonb)) as x
      from task_subs s join tasks t on t.id = s.task_id left join students st on st.student_no = s.student_no
      where s.complete and s.synced_at is null
      order by s.submitted_at
      limit greatest(1, least(coalesce(p_limit, 20), 100))) q), '[]'::jsonb));
end $$;
revoke all on function public.task_sync_list(text, int) from public;
grant execute on function public.task_sync_list(text, int) to anon, authenticated;

-- 파일 하나의 내용
create or replace function public.task_sync_file(p_key text, p_file_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not public.sync_key_ok(p_key) then return jsonb_build_object('error', '드라이브 연결 열쇠가 맞지 않아요.'); end if;
  select name, mime, data into r from task_files where id = p_file_id;
  if not found then return jsonb_build_object('error', '없는 파일이에요.'); end if;
  return jsonb_build_object('name', r.name, 'mime', r.mime, 'data', r.data);
end $$;
revoke all on function public.task_sync_file(text, bigint) from public;
grant execute on function public.task_sync_file(text, bigint) to anon, authenticated;

-- 옮기기 끝: 그사이 다시 내지 않았으면(version 같음) 옮긴 것으로 표시하고 DB의 파일 내용은 지움
create or replace function public.task_sync_done(p_key text, p_sub_id bigint, p_version int, p_folder text, p_files jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f jsonb; v_ok boolean;
begin
  if not public.sync_key_ok(p_key) then return jsonb_build_object('error', '드라이브 연결 열쇠가 맞지 않아요.'); end if;
  update task_subs set synced_at = now(), synced_version = version, drive_folder = left(p_folder, 200)
  where id = p_sub_id and version = p_version returning true into v_ok;
  if not coalesce(v_ok, false) then return jsonb_build_object('status', 'changed'); end if;
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    update task_files set drive_id = left(f ->> 'drive_id', 200), data = null
    where id = (f ->> 'id')::bigint and sub_id = p_sub_id;
  end loop;
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function public.task_sync_done(text, bigint, int, text, jsonb) from public;
grant execute on function public.task_sync_done(text, bigint, int, text, jsonb) to anon, authenticated;

-- ⑪ 교사: 제출한 파일 내용 보기 (드라이브로 옮기기 전)
-- task_files 표를 교사가 직접 select 할 수 있으므로 따로 함수는 두지 않음
