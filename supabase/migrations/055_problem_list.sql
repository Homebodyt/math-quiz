-- 055: 문제가 많아져도(3000개) 교사 화면이 가볍게 (2026-12 사용자)
-- 문제 은행 목록은 해설 · 힌트 · 그림 없이 받고(그림은 있는지만), 펼치거나 고칠 때만 그 문제 전체를 받음
create or replace view public.problem_list with (security_invoker = true) as
  select id, category, kind, body, choices, answer, label, difficulty, twin_of, time_factor, practice, subject, created_at,
         image_url is not null as has_img
  from public.problems;
revoke all on public.problem_list from public, anon;
grant select on public.problem_list to authenticated;
