-- Optional rollback-only behavior checks. Prefer a staging database or quiet window.
-- Uses one existing account's nearby counter temporarily; does not alter other scopes.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
do $test$
declare
  u uuid;
  r record;
  n integer;
begin
  select id into u from auth.users order by id limit 1;
  if u is null then raise exception 'A registered test user is required'; end if;
  delete from public.api_rate_limits where user_id=u and scope='nearby-recommendations';
  select * into r from public.consume_nearby_batch_rate_limit(u,15);
  if not r.allowed then raise exception 'First batch not admitted'; end if;
  select * into r from public.consume_api_rate_limit(u,'nearby-recommendations');
  if not r.allowed then raise exception 'Legacy GET should share counter'; end if;
  select * into r from public.consume_nearby_batch_rate_limit(u,15);
  if r.allowed or r.retry_after_seconds<1 or r.retry_after_seconds>60 then raise exception 'Over-limit batch admitted'; end if;
  select requests into n from public.api_rate_limits where user_id=u and scope='nearby-recommendations';
  if n<>16 then raise exception 'Denied batch changed counter'; end if;
  select * into r from public.consume_nearby_batch_rate_limit(u,14);
  if not r.allowed then raise exception 'Exact limit should be admitted'; end if;
  select * into r from public.consume_api_rate_limit(u,'nearby-recommendations');
  if r.allowed then raise exception 'Legacy GET exceeded shared limit'; end if;
  update public.api_rate_limits set window_started_at=clock_timestamp()-interval '61 seconds' where user_id=u and scope='nearby-recommendations';
  select * into r from public.consume_nearby_batch_rate_limit(u,12);
  if not r.allowed then raise exception 'Expired window not renewed'; end if;
  select requests into n from public.api_rate_limits where user_id=u and scope='nearby-recommendations';
  if n<>12 then raise exception 'Incorrect renewed counter'; end if;
  begin
    perform public.consume_nearby_batch_rate_limit(u,16);
    raise exception 'Invalid cost accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$test$;
select 'Shared 30-lookup allowance, legacy compatibility, atomic denial, renewal, bounded batch cost' as test, true as passed;
rollback;
