-- 041: 학생 삭제 = 계정 + 그 학번의 풀이 기록 전부 (2026-12 사용자 확인: 지우고 다시 가입하면 예전 기록이 남아 있었음)
-- 학번은 해마다 다른 학생이 쓰므로 기록을 남기면 새 학생에게 붙음. 담당 교사(owner)만. 여러 번 실행해도 안전.
create or replace function public.delete_student(p_no text)
 returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_owner() then raise exception '담당 교사만 지울 수 있어요'; end if;
  delete from public.attempts where student_no = p_no;        -- responses · work(응시) 는 함께 지워짐
  delete from public.practice_tries where student_no = p_no;
  delete from public.twin_tries where student_no = p_no;
  delete from public.task_subs where student_no = p_no;
  delete from public.feedback where student_no = p_no;
  delete from public.work where student_no = p_no;
  delete from public.live_seen where student_no = p_no;
  delete from public.students where student_no = p_no;
end $$;
revoke all on function public.delete_student(text) from public, anon;
grant execute on function public.delete_student(text) to authenticated;
