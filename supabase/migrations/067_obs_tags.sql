-- 067 수업 관찰 칩 (2026-12 사용자: 세특 근거를 편하게 모으기 — 리모컨에서 학생 이름 → 칩 하나 누르기)
-- teacher_notes에 칩(tag) · 그때 수업 자리(ctx: '6차시 확률의 덧셈정리 · 예제 1(1)')를 더함. 칩만 있고 글이 없어도 됨
alter table public.teacher_notes add column if not exists tag text;
alter table public.teacher_notes add column if not exists ctx text;
alter table public.teacher_notes drop constraint if exists teacher_notes_body_check;
alter table public.teacher_notes drop constraint if exists teacher_notes_body_tag;
alter table public.teacher_notes alter column body set default '';
alter table public.teacher_notes add constraint teacher_notes_body_tag check (
  char_length(body) <= 500 and (char_length(body) >= 1 or char_length(coalesce(tag, '')) >= 1)
  and char_length(coalesce(tag, '')) <= 20 and char_length(coalesce(ctx, '')) <= 80);
create index if not exists teacher_notes_set on public.teacher_notes (set_id, created_at desc);
