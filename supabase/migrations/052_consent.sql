-- 052: 개인정보 수집 · 이용 동의 (2026-12 사용자 요청: 처음 가입할 때 동의 창)
-- students.consent_ver = 동의한 안내문 판(config CONSENT_VER와 같게), consent_at = 동의한 때. 이미 가입한 학생은 다음 로그인 때 한 번.
-- 학생을 지우면(041) 행과 함께 사라짐. 여러 번 실행해도 안전.
alter table public.students add column if not exists consent_ver int;
alter table public.students add column if not exists consent_at timestamptz;

-- 학생: 내 동의 판 확인(p_ver null) 또는 동의 기록(p_ver)
create or replace function public.student_consent(p_no text, p_name text, p_pin text, p_ver int default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v jsonb; v_no text := left(trim(coalesce(p_no, '')), 20); r int;
begin
  v := public.check_student(v_no, p_name, p_pin, false);
  if v ? 'error' then return v; end if;
  if v ->> 'status' <> 'ok' then return jsonb_build_object('error', '처음 화면에서 비밀번호를 먼저 정하세요.'); end if;
  if p_ver is not null and p_ver between 1 and 100 then
    update students set consent_ver = greatest(coalesce(consent_ver, 0), p_ver), consent_at = now() where student_no = v_no;
  end if;
  select consent_ver into r from students where student_no = v_no;
  return jsonb_build_object('ver', coalesce(r, 0));
end $$;
grant execute on function public.student_consent(text, text, text, int) to anon, authenticated;
