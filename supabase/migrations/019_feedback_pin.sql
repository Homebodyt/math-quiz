-- 학생 기능 추가 (여러 번 실행해도 안전)
-- ① 해설 보고 '이해했어요 / 모르겠어요' 표시 → 교사 대시보드 문항별로 모임
-- ② 학생이 스스로 비밀번호 바꾸기

create table if not exists public.feedback (
  student_no text not null references public.students(student_no) on update cascade on delete cascade,
  problem_id uuid not null references public.problems(id) on delete cascade,
  set_id     uuid references public.problem_sets(id) on delete set null,
  understood boolean not null,
  updated_at timestamptz not null default now(),
  primary key (student_no, problem_id)
);
create index if not exists feedback_set_idx on public.feedback(set_id);
alter table public.feedback enable row level security;
drop policy if exists feedback_teacher_read on public.feedback;
create policy feedback_teacher_read on public.feedback for select to authenticated using (public.is_teacher());
drop policy if exists feedback_teacher_delete on public.feedback;
create policy feedback_teacher_delete on public.feedback for delete to authenticated using (public.is_teacher());

-- 학생: 이해 표시 (p_understood = null 이면 표시 지움). 제출한 적 있는 문제지의 문제만
create or replace function public.set_feedback(p_set_id uuid, p_problem_id uuid, p_student_no text, p_student_name text, p_pin text, p_understood boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if not exists (select 1 from attempts a join responses r on r.attempt_id = a.id
                 where a.set_id = p_set_id and a.student_no = v_no and r.problem_id = p_problem_id) then
    return jsonb_build_object('error', '먼저 문제를 풀고 제출해야 해요.');
  end if;
  if p_understood is null then
    delete from feedback where student_no = v_no and problem_id = p_problem_id;
  else
    insert into feedback (student_no, problem_id, set_id, understood) values (v_no, p_problem_id, p_set_id, p_understood)
    on conflict (student_no, problem_id) do update set understood = excluded.understood, set_id = excluded.set_id, updated_at = now();
  end if;
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function public.set_feedback(uuid, uuid, text, text, text, boolean) from public;
grant execute on function public.set_feedback(uuid, uuid, text, text, text, boolean) to anon, authenticated;

-- 학생: 비밀번호 바꾸기 (지금 비밀번호가 맞아야 함, 쉬운 비밀번호 금지 규칙 그대로)
create or replace function public.change_pin(p_student_no text, p_student_name text, p_old_pin text, p_new_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  v_reason text;
begin
  v_check := public.check_student(v_no, p_student_name, p_old_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if coalesce(p_new_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', '새 비밀번호는 숫자 4자리입니다.'); end if;
  if p_new_pin = p_old_pin then return jsonb_build_object('error', '지금 비밀번호와 다른 숫자를 쓰세요.'); end if;
  v_reason := public.easy_pin_reason(p_new_pin, v_no);
  if v_reason is not null then return jsonb_build_object('error', v_reason); end if;
  update students set pin_hash = crypt(p_new_pin, gen_salt('bf', 8)), failed_count = 0, locked_until = null where student_no = v_no;
  return jsonb_build_object('status', 'ok');
end $$;
revoke all on function public.change_pin(text, text, text, text) from public;
grant execute on function public.change_pin(text, text, text, text) to anon, authenticated;

-- 해설: 문항마다 내 이해 표시(understood: true/false/null)도 함께
create or replace function public.get_review(p_set_id uuid, p_student_no text, p_student_name text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_check jsonb;
  v_no text := left(trim(coalesce(p_student_no, '')), 20);
  a record;
begin
  v_check := public.check_student(v_no, p_student_name, p_pin, false);
  if v_check ? 'error' then return v_check; end if;
  if v_check ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;

  select * into a from attempts where set_id = p_set_id and student_no = v_no order by created_at desc limit 1;
  if not found then return jsonb_build_object('error', '먼저 문제를 풀고 제출해야 해설을 볼 수 있어요.'); end if;

  return jsonb_build_object('score', a.score, 'total', a.total, 'created_at', a.created_at,
    'tries', (select count(*) from attempts where set_id = p_set_id and student_no = v_no),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
               'problem_id', p.id, 'label', p.label, 'category', p.category, 'kind', p.kind, 'body', p.body,
               'choices', p.choices, 'image_url', p.image_url, 'given', r.given, 'answer', p.answer,
               'explanation', p.explanation, 'is_correct', r.is_correct, 'seconds', r.seconds, 'understood', f.understood)
             order by coalesce(i.position, 9999), r.id)
      from responses r join problems p on p.id = r.problem_id
      left join set_items i on i.set_id = p_set_id and i.problem_id = r.problem_id
      left join feedback f on f.student_no = v_no and f.problem_id = r.problem_id
      where r.attempt_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.get_review(uuid, text, text, text) from public;
grant execute on function public.get_review(uuid, text, text, text) to anon, authenticated;
