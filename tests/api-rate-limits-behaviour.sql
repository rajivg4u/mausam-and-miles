-- Optional functional checks, preferably staging or a quiet maintenance window:
-- uses two existing registered users, briefly locks their counter rows and the
-- cooldown row, and rolls ALL changes back. Never exposes user UUIDs.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
create temporary table api_limit_test_results (test text, passed boolean) on commit drop;

do $test$
declare
  v_users uuid[];
  v_scope record;
  v_result record;
  v_counter integer;
  i integer;
begin
  select array_agg(u.id) into v_users from
    (select id from auth.users order by id limit 2) u;
  if coalesce(array_length(v_users, 1), 0) < 2 then
    raise exception 'Two registered users are required for this rollback-only test';
  end if;

  delete from public.api_rate_limits where user_id = any(v_users);
  delete from public.api_provider_cooldowns where provider = 'nominatim';

  for v_scope in select * from (values
    ('journey-route', 10, 60), ('journey-weather', 20, 60),
    ('nearby-recommendations', 30, 60), ('geocode', 60, 60),
    ('weather', 30, 60), ('places', 20, 60),
    ('contribution', 10, 3600)
  ) as s(scope, max_requests, window_seconds)
  loop
    for i in 1..v_scope.max_requests loop
      select * into v_result from public.consume_api_rate_limit(v_users[1], v_scope.scope);
      if not v_result.allowed or v_result.retry_after_seconds <> 0 then
        raise exception 'Unexpected denial: % attempt %', v_scope.scope, i;
      end if;
    end loop;
    select * into v_result from public.consume_api_rate_limit(v_users[1], v_scope.scope);
    select requests into v_counter from public.api_rate_limits
      where user_id = v_users[1] and scope = v_scope.scope;
    if v_result.allowed or v_result.retry_after_seconds not between 1 and v_scope.window_seconds
      or v_counter <> v_scope.max_requests then
      raise exception 'Limit or retry-after incorrect: %', v_scope.scope;
    end if;
    insert into api_limit_test_results values (v_scope.scope || ': exact limit, denied extra request', true);
  end loop;

  select * into v_result from public.consume_api_rate_limit(v_users[2], 'journey-route');
  if not v_result.allowed then raise exception 'User isolation failed'; end if;
  insert into api_limit_test_results values ('Second user unaffected by first user limits', true);

  -- Do not wait an hour: simulate elapsed windows inside this transaction.
  update public.api_rate_limits set window_started_at = clock_timestamp() - interval '61 seconds'
    where user_id = v_users[1] and scope = 'journey-route';
  select * into v_result from public.consume_api_rate_limit(v_users[1], 'journey-route');
  select requests into v_counter from public.api_rate_limits where user_id = v_users[1] and scope = 'journey-route';
  if not v_result.allowed or v_counter <> 1 then raise exception 'Minute reset failed'; end if;
  insert into api_limit_test_results values ('Minute window resets', true);
  update public.api_rate_limits set window_started_at = clock_timestamp() - interval '3598 seconds'
    where user_id = v_users[1] and scope = 'contribution';
  select * into v_result from public.consume_api_rate_limit(v_users[1], 'contribution');
  if v_result.allowed then raise exception 'Contribution reset prematurely'; end if;
  update public.api_rate_limits set window_started_at = clock_timestamp() - interval '3601 seconds'
    where user_id = v_users[1] and scope = 'contribution';
  select * into v_result from public.consume_api_rate_limit(v_users[1], 'contribution');
  select requests into v_counter from public.api_rate_limits where user_id = v_users[1] and scope = 'contribution';
  if not v_result.allowed or v_counter <> 1 then raise exception 'Hourly reset failed'; end if;
  insert into api_limit_test_results values ('Contribution hourly window resets only when due', true);

  select * into v_result from public.consume_api_rate_limit(v_users[1], 'reverse-geocode');
  if not v_result.allowed then raise exception 'First reverse-geocode denied'; end if;
  select * into v_result from public.consume_api_rate_limit(v_users[2], 'reverse-geocode');
  if v_result.allowed or v_result.retry_after_seconds <> 2 then raise exception 'Cross-user cooldown failed'; end if;
  update public.api_provider_cooldowns set next_allowed_at = clock_timestamp() - interval '1 second'
    where provider = 'nominatim';
  select * into v_result from public.consume_api_rate_limit(v_users[2], 'reverse-geocode');
  if not v_result.allowed then raise exception 'Cooldown release failed'; end if;
  insert into api_limit_test_results values ('Reverse-geocoding global cooldown across users', true);

  -- Denied provider attempts count toward the user cap, too.
  for i in 2..10 loop
    update public.api_provider_cooldowns set next_allowed_at = clock_timestamp() - interval '1 second'
      where provider = 'nominatim';
    select * into v_result from public.consume_api_rate_limit(v_users[1], 'reverse-geocode');
    if not v_result.allowed then raise exception 'User reverse-geocode cap too low'; end if;
  end loop;
  select * into v_result from public.consume_api_rate_limit(v_users[1], 'reverse-geocode');
  if v_result.allowed or v_result.retry_after_seconds not between 1 and 60 then
    raise exception 'Reverse-geocode per-user cap failed';
  end if;
  insert into api_limit_test_results values ('Reverse-geocoding per-user cap', true);

  begin
    perform public.consume_api_rate_limit(v_users[1], 'invalid-scope');
    raise exception 'Unknown scope accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.consume_api_rate_limit(null, 'places');
    raise exception 'Null identity accepted';
  exception when invalid_parameter_value then null;
  end;
  insert into api_limit_test_results values ('Unknown scopes and null identities rejected', true);
end;
$test$;

select test, passed from api_limit_test_results order by test;
rollback;
