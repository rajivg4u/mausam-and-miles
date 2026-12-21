-- Read-only checks. Run each SELECT in Supabase SQL Editor after migration 19.

select c.relname as table_name, c.relrowsecurity as rls_enabled,
       has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') as anon_access,
       has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') as authenticated_access,
       has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE') as service_role_direct_access
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('api_rate_limits', 'api_provider_cooldowns')
order by c.relname;

select has_function_privilege('anon', 'public.consume_api_rate_limit(uuid,text)', 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', 'public.consume_api_rate_limit(uuid,text)', 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', 'public.consume_api_rate_limit(uuid,text)', 'EXECUTE') as service_role_execute,
       p.prosecdef as security_definer, p.proconfig as function_settings
from pg_proc p
where p.oid = 'public.consume_api_rate_limit(uuid,text)'::regprocedure;

-- Counts only, without user identifiers or any personal/location data.
select scope, count(*) as counter_rows, sum(requests) as stored_attempts
from public.api_rate_limits group by scope order by scope;
