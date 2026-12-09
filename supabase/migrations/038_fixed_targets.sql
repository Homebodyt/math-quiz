-- 038: 등급별 기준 시간을 '고정된 자'로 (여러 번 실행해도 안전, 037 다음)
-- 사용자와 의논(2026-12): 학생 기록으로 기준을 정하면 다 같이 빨라질 때 기준도 빨라져 성장이 안 보이고,
-- 연습 문제는 열심히 하는 학생만 풀어 기준이 빡빡해짐 → 기준 = 예상 시간(★ 기본표 × 문항 배수 time_factor)만.
-- 학생 기록은 예측이 어긋난 문제를 찾아 time_factor를 사용자 확인 후 고치는 데만 씀 (저절로 바뀌지 않음).
-- p_data · p_n 은 받기만 하고 쓰지 않음 (부르는 곳을 그대로 두려고).
create or replace function public.blend_targets(p_est int[], p_data int[], p_n int) returns int[] language plpgsql immutable as $$
declare t int[] := p_est; g int;
begin
  for g in reverse 7..1 loop
    if t[g] is not null and t[g + 1] is not null and t[g] > t[g + 1] then t[g] := t[g + 1]; end if;
  end loop;
  return t;
end $$;
