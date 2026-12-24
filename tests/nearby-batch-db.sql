-- Read-only verification after applying migration 21. Expect false,false,true,true.
select has_function_privilege('anon','public.consume_nearby_batch_rate_limit(uuid,integer)','EXECUTE') as anon_execute,
       has_function_privilege('authenticated','public.consume_nearby_batch_rate_limit(uuid,integer)','EXECUTE') as authenticated_execute,
       has_function_privilege('service_role','public.consume_nearby_batch_rate_limit(uuid,integer)','EXECUTE') as service_role_execute,
       p.prosecdef as security_definer, p.proconfig as function_settings
from pg_proc p where p.oid='public.consume_nearby_batch_rate_limit(uuid,integer)'::regprocedure;
