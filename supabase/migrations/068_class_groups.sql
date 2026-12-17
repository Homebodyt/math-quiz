-- 068: 수업반 (이동수업) (여러 번 실행해도 안전, 067 다음)
-- 2026-12 사용자: 이동수업이 많음 → 학번 반(앞 3자리) 말고 과목마다 수업반을 만들어 학생을 넣음.
-- 한 학생은 과목마다 수업반 하나(class_members 기본 키 = 과목 + 학번). 학번은 가입 전에도 넣을 수 있게 students와 외래 키 없음.
-- 쓰는 곳: 교사 화면 반 상자 · 리모컨 관찰 칩 · 발표 '지난 수업 복습' 반 버튼 · 학생 '우리 반 속도 등수'(그 과목 기록으로)

create table if not exists public.class_groups (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (char_length(subject) between 1 and 20),
  name text not null check (char_length(name) between 1 and 20),
  created_at timestamptz not null default now()
);
create table if not exists public.class_members (
  group_id uuid not null references public.class_groups(id) on delete cascade,
  subject text not null,
  student_no text not null check (char_length(student_no) between 1 and 20),
  primary key (subject, student_no)
);
create index if not exists class_members_group on public.class_members (group_id);
alter table public.class_groups enable row level security;
alter table public.class_members enable row level security;
drop policy if exists teacher_read on public.class_groups;
drop policy if exists owner_all on public.class_groups;
drop policy if exists teacher_read on public.class_members;
drop policy if exists owner_all on public.class_members;
create policy teacher_read on public.class_groups for select to authenticated using (public.is_teacher());
create policy owner_all on public.class_groups for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy teacher_read on public.class_members for select to authenticated using (public.is_teacher());
create policy owner_all on public.class_members for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- 수업반 저장: 이름 · 과목 · 명단을 한 번에. 같은 과목 다른 반에 있던 학생은 이 반으로 옮김
create or replace function public.save_class_group(p_id uuid, p_subject text, p_name text, p_members text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; v_subj text := left(trim(coalesce(p_subject, '')), 20); v_name text := left(trim(coalesce(p_name, '')), 20);
  v_nos text[];
begin
  if not public.is_owner() then raise exception '담당 교사만 할 수 있어요.'; end if;
  if v_subj = '' or v_name = '' then raise exception '과목과 반 이름을 넣어 주세요.'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_nos from (select left(trim(u), 20) x from unnest(coalesce(p_members, '{}')) u) t where x <> '';
  if cardinality(v_nos) > 400 then raise exception '한 반에 400명까지예요.'; end if;
  if v_id is null then
    insert into class_groups (subject, name) values (v_subj, v_name) returning id into v_id;
  else
    update class_groups set subject = v_subj, name = v_name where id = v_id;
    if not found then raise exception '수업반을 찾을 수 없어요.'; end if;
  end if;
  delete from class_members where group_id = v_id;
  delete from class_members where subject = v_subj and student_no = any(v_nos);
  insert into class_members (group_id, subject, student_no) select v_id, v_subj, x from unnest(v_nos) x;
  return v_id;
end $$;
revoke all on function public.save_class_group(uuid, text, text, text[]) from public, anon;
grant execute on function public.save_class_group(uuid, text, text, text[]) to authenticated;

-- 학번을 고치면(update_student) 수업반도 따라감
create or replace function public.class_members_follow() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.student_no is distinct from old.student_no then
    update class_members set student_no = new.student_no where student_no = old.student_no
      and not exists (select 1 from class_members m2 where m2.subject = class_members.subject and m2.student_no = new.student_no);
  end if;
  return new;
end $$;
drop trigger if exists class_members_follow on public.students;
create trigger class_members_follow after update of student_no on public.students for each row execute function public.class_members_follow();

-- 속도 순위: 과목마다 따로 잰 빠르기 (speed_board_at과 같은 기준 + 과목)
create or replace function public.speed_subj_at(p_until timestamptz)
returns table (student_no text, subject text, idx numeric, n_win int)
language sql stable security definer set search_path = public as $$
  with u as (
    select a.student_no, r.problem_id, r.seconds, r.is_correct, a.id attempt_id, a.created_at, ps.subject
    from responses r join attempts a on a.id = r.attempt_id join problem_sets ps on ps.id = a.set_id
    where not coalesce(r.carried, false) and a.created_at < p_until
    union all
    select pt.student_no, pt.problem_id, pt.seconds, pt.is_correct, null::uuid, pt.created_at,
           coalesce((select s2.subject from problem_sets s2 where s2.id = pt.src_set), p.subject)
    from practice_tries pt join problems p on p.id = pt.problem_id where pt.created_at < p_until
  ), f as (
    select distinct on (student_no, problem_id) * from u order by student_no, problem_id, created_at
  ), ok as (
    select f.student_no, f.subject,
           least(f.seconds::numeric / greatest((public.blend_targets(public.time_est(p.difficulty, p.time_factor), null, 0))[1], 1), 3) ratio,
           row_number() over (partition by f.student_no, f.subject order by f.created_at desc) rn
    from f join problems p on p.id = f.problem_id
    where f.created_at >= p_until - interval '14 days' and f.subject is not null
      and f.is_correct and f.seconds is not null
      and not (f.seconds <= public.guess_secs() and not public.fast_ok(f.attempt_id, f.problem_id))
      and not coalesce(public.attempt_is_fast(f.attempt_id), false)
  )
  select student_no, subject, round(avg(ratio) filter (where rn <= 20), 4), count(*)::int
  from ok group by student_no, subject
$$;
revoke all on function public.speed_subj_at(timestamptz) from public, anon, authenticated;

-- 반 등수: 수업반에 든 학생은 그 수업반 안에서(그 과목 기록으로, 수업반마다 한 줄), 아무 수업반에도 없는 학생은 예전처럼 학번 반.
-- 학년 1위는 그대로 전체 기록으로. gid = 수업반 id(학번 반이면 null)
drop function if exists public.speed_ranks();
create function public.speed_ranks()
returns table (student_no text, cls text, grade text, idx numeric, cls_rank int, grade_rank int, gid uuid)
language sql stable security definer set search_path = public as $$
  with b as (select * from public.speed_board_at(public.speed_week_start()) where n_win >= 10),
  gr as (select b.student_no, rank() over (partition by b.grade order by b.idx)::int grade_rank from b),
  s as (select * from public.speed_subj_at(public.speed_week_start()) where n_win >= 10),
  g as (
    select m.student_no, cg.name, cg.id gid, s.idx from class_members m
      join class_groups cg on cg.id = m.group_id join s on s.student_no = m.student_no and s.subject = cg.subject
  )
  select g.student_no, g.name, left(g.student_no, 1), g.idx, rank() over (partition by g.gid order by g.idx)::int,
         coalesce(gr.grade_rank, 999), g.gid
    from g left join gr on gr.student_no = g.student_no
  union all
  select b.student_no, b.cls, b.grade, b.idx, rank() over (partition by b.cls order by b.idx)::int, gr.grade_rank, null::uuid
    from b join gr on gr.student_no = b.student_no
   where not exists (select 1 from class_members m where m.student_no = b.student_no)
$$;
revoke all on function public.speed_ranks() from public, anon, authenticated;

create or replace function public.get_speed_rank(p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_check jsonb; v_no text := left(trim(coalesce(p_student_no, '')), 20); v_rank int; v_top boolean;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  select min(s.cls_rank), bool_or(s.grade_rank = 1) into v_rank, v_top from public.speed_ranks() s where s.student_no = v_no;
  return jsonb_build_object('week', public.speed_week_start(),
    'cls_rank', case when v_rank <= 3 then v_rank end, 'grade_top', coalesce(v_top, false));
end $$;
revoke all on function public.get_speed_rank(text, text, text) from public;
grant execute on function public.get_speed_rank(text, text, text) to anon, authenticated;

-- 교사: [학번, 이름, 반 등수, 학년 1위?, 빠르기, 반 이름, 수업반 id]
create or replace function public.speed_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_teacher() then raise exception '교사 계정만 가능합니다.'; end if;
  return jsonb_build_object('week', public.speed_week_start(), 'rows', coalesce((
    select jsonb_agg(jsonb_build_array(s.student_no, st.student_name, s.cls_rank, s.grade_rank = 1, s.idx, s.cls, s.gid) order by s.cls, s.cls_rank)
    from public.speed_ranks() s left join students st on st.student_no = s.student_no
    where s.cls_rank <= 3 or s.grade_rank = 1), '[]'::jsonb));
end $$;
revoke all on function public.speed_board() from public, anon;
grant execute on function public.speed_board() to authenticated;

-- 발표 '지난 수업 복습': 반 = 'g:수업반id'(그 과목 수업반) 또는 학번 앞 3자리(수업반에 없는 학생).
-- 반 목록은 [값, 이름] 짝으로
create or replace function public.present_review(p_code text, p_deck uuid, p_class text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d decks; v_subj text; v_set uuid; s problem_sets; v_in text := trim(coalesce(p_class, ''));
  v_gid uuid; v_cls text; v_nos text[];
begin
  if not public.present_code_ok(p_code) then return jsonb_build_object('error', '코드 시간이 지났어요.'); end if;
  d := public.present_pick(p_code, p_deck);
  if d.id is null then return jsonb_build_object('error', '수업 자료를 찾을 수 없어요.'); end if;
  select subject into v_subj from problem_sets where id = d.set_id;
  if v_in = '' then
    return jsonb_build_object('classes', coalesce((select jsonb_agg(jsonb_build_array(v, l) order by k, l) from (
      select distinct 'g:' || cg.id::text v, cg.name l, 0 k
        from attempts a join problem_sets ps on ps.id = a.set_id
        join class_members m on m.student_no = a.student_no join class_groups cg on cg.id = m.group_id and cg.subject = ps.subject
       where a.in_class and a.created_at > now() - interval '120 days'
         and (v_subj is null or ps.subject = v_subj) and (d.set_id is null or a.set_id <> d.set_id)
      union
      select distinct left(a.student_no, 3), left(a.student_no, 3) || '반', 1
        from attempts a join problem_sets ps on ps.id = a.set_id
       where a.in_class and a.created_at > now() - interval '120 days' and length(a.student_no) = 5
         and (v_subj is null or ps.subject = v_subj) and (d.set_id is null or a.set_id <> d.set_id)
         and not exists (select 1 from class_members m where m.student_no = a.student_no and m.subject = ps.subject)) t), '[]'::jsonb));
  end if;
  if v_in like 'g:%' then
    begin v_gid := substr(v_in, 3)::uuid; exception when others then return jsonb_build_object('set', null, 'items', '[]'::jsonb); end;
    select coalesce(array_agg(student_no), '{}') into v_nos from class_members where group_id = v_gid;
  else
    v_cls := left(v_in, 3);
    select coalesce(array_agg(distinct student_no), '{}') into v_nos from attempts
     where student_no like v_cls || '%' and length(student_no) = 5;
  end if;
  select a.set_id into v_set from attempts a join problem_sets ps on ps.id = a.set_id
   where a.in_class and a.student_no = any(v_nos)
     and (v_subj is null or ps.subject = v_subj) and (d.set_id is null or a.set_id <> d.set_id)
   order by a.created_at desc limit 1;
  if v_set is null then return jsonb_build_object('set', null, 'items', '[]'::jsonb); end if;
  select * into s from problem_sets where id = v_set;
  return jsonb_build_object('set', jsonb_build_object('id', s.id, 'title', s.title), 'items', coalesce((
    with stu as (
      select distinct a.student_no from attempts a where a.set_id = v_set and a.in_class and a.student_no = any(v_nos)
    ), last as (
      select distinct on (a.student_no) a.student_no, a.id from attempts a join stu on stu.student_no = a.student_no
       where a.set_id = v_set order by a.student_no, a.created_at desc
    ), st as (
      select r.problem_id, count(*) n, count(*) filter (where r.is_correct) ok,
             count(*) filter (where not r.is_correct and not exists (
               select 1 from twin_tries tt where tt.student_no = l.student_no and tt.problem_id = r.problem_id and (tt.is_correct or tt.review_ok))) left_n
        from last l join responses r on r.attempt_id = l.id group by r.problem_id
    ), w as (
      select r.problem_id, r.given, count(*) c from last l join responses r on r.attempt_id = l.id
       where not r.is_correct and coalesce(trim(r.given), '') <> '' group by r.problem_id, r.given
    ), pick as (
      select st.*, si.position from st join set_items si on si.set_id = v_set and si.problem_id = st.problem_id
       where st.left_n > 0 order by st.left_n desc, st.ok::float / st.n, si.position limit 2
    )
    select jsonb_agg(jsonb_build_object('id', p.id, 'label', coalesce(p.label, pick.position::text), 'kind', p.kind, 'choices', p.choices,
        'body', p.body, 'image_url', p.image_url, 'answer', p.answer, 'explanation', p.explanation,
        'n', pick.n, 'ok', pick.ok, 'left', pick.left_n,
        'wrong', coalesce((select jsonb_agg(jsonb_build_object('given', w.given, 'n', w.c) order by w.c desc) from (select * from w where w.problem_id = p.id order by c desc limit 3) w), '[]'::jsonb))
      order by pick.left_n desc, pick.ok::float / pick.n)
    from pick join problems p on p.id = pick.problem_id), '[]'::jsonb));
end $$;
