-- 061: 무료 요금제 일시 정지 방지용 '심장 박동'
-- GitHub Actions(.github/workflows/keepalive.yml)가 3일마다 keepalive()를 불러 시각을 갱신한다.
-- 표에는 시각과 횟수만 있고, 학생 정보는 없다. anon은 표를 직접 읽거나 쓸 수 없고 함수만 부를 수 있다.
create table if not exists public.keepalive (
  id int primary key default 1 check (id = 1),
  at timestamptz not null default now(),
  n bigint not null default 0
);
alter table public.keepalive enable row level security;
insert into public.keepalive (id) values (1) on conflict (id) do nothing;

create or replace function public.keepalive() returns timestamptz
language sql security definer set search_path = public as $$
  update public.keepalive set at = now(), n = n + 1 where id = 1 returning at;
$$;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;

-- 두 번째 안전장치: 데이터베이스 안에서도 하루 한 번 갱신 (pg_cron)
create extension if not exists pg_cron;
select cron.unschedule('keepalive-daily') where exists (select 1 from cron.job where jobname = 'keepalive-daily');
select cron.schedule('keepalive-daily', '23 19 * * *', $$select public.keepalive()$$);
