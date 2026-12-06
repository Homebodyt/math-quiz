-- 문제 그림 기능 추가 (이미 schema.sql 을 실행한 프로젝트에 한 번 실행)
alter table public.problems add column if not exists image_url text;

-- 학생에게 보내는 문제에 그림 주소 포함 (반환 형식이 바뀌어 다시 만듦)
drop function if exists public.get_set_problems(uuid);
create function public.get_set_problems(p_set_id uuid)
returns table (id uuid, "position" int, category text, kind text, body text, choices jsonb, image_url text)
language sql stable security definer set search_path = public as $$
  select p.id, i.position, p.category, p.kind, p.body, p.choices, p.image_url   -- 정답·해설은 보내지 않음
  from set_items i
  join problems p on p.id = i.problem_id
  join problem_sets s on s.id = i.set_id
  where i.set_id = p_set_id and s.is_open
  order by i.position;
$$;
grant execute on function public.get_set_problems(uuid) to anon, authenticated;

-- 채점 결과에도 그림 주소 포함
create or replace function public.submit_attempt(
  p_set_id uuid, p_student_no text, p_student_name text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_attempt uuid;
  v_no   text := left(trim(coalesce(p_student_no, '')), 20);
  v_name text := left(trim(coalesce(p_student_name, '')), 30);
  v_score int := 0;
  v_total int := 0;
  v_results jsonb := '[]'::jsonb;
  v_given text;
  v_ok boolean;
  r record;
begin
  if v_no = '' or v_name = '' then
    raise exception '학번과 이름을 입력하세요.';
  end if;
  if not exists (select 1 from problem_sets where id = p_set_id and is_open) then
    raise exception '지금은 풀 수 없는 문제지입니다.';
  end if;

  insert into attempts (set_id, student_no, student_name)
  values (p_set_id, v_no, v_name) returning id into v_attempt;

  for r in
    select p.* from set_items i join problems p on p.id = i.problem_id
    where i.set_id = p_set_id order by i.position
  loop
    v_given := left(coalesce(p_answers ->> r.id::text, ''), 100);
    v_ok := public.answers_match(v_given, r.answer);
    insert into responses (attempt_id, problem_id, given, is_correct)
    values (v_attempt, r.id, v_given, v_ok);
    v_total := v_total + 1;
    if v_ok then v_score := v_score + 1; end if;
    v_results := v_results || jsonb_build_object(
      'problem_id', r.id, 'category', r.category, 'kind', r.kind, 'body', r.body,
      'choices', r.choices, 'image_url', r.image_url, 'given', v_given, 'answer', r.answer,
      'explanation', r.explanation, 'is_correct', v_ok);
  end loop;

  update attempts set score = v_score, total = v_total where id = v_attempt;
  return jsonb_build_object('score', v_score, 'total', v_total, 'results', v_results);
end $$;
revoke all on function public.submit_attempt(uuid, text, text, jsonb) from public;
grant execute on function public.submit_attempt(uuid, text, text, jsonb) to anon, authenticated;

-- 그림 저장소: 누구나 볼 수 있고(학생 화면 표시용), 교사만 올리고 지울 수 있음
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('problem-images', 'problem-images', true, 5242880, array['image/webp', 'image/jpeg', 'image/png', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "problem images: teacher insert" on storage.objects;
drop policy if exists "problem images: teacher update" on storage.objects;
drop policy if exists "problem images: teacher delete" on storage.objects;
create policy "problem images: teacher insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'problem-images' and public.is_teacher());
create policy "problem images: teacher update" on storage.objects for update to authenticated
  using (bucket_id = 'problem-images' and public.is_teacher());
create policy "problem images: teacher delete" on storage.objects for delete to authenticated
  using (bucket_id = 'problem-images' and public.is_teacher());
