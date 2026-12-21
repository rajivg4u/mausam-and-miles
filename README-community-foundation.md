# V4.3.4.3.2.1 — database foundation
Run only supabase/migrations/10_community_places.sql in a test Supabase project first. Do not rerun schema.sql or old migrations. This migration intentionally fails if the new tables already exist. It is transactional.
Existing user_travel_preferences and saved_places are retained. Categories and facilities are controlled arrays on individual recommendations, rather than separate tables. No public/community read access or contribution insert is enabled yet. The next release needs a trusted authenticated server endpoint that derives the user ID from the session, validates coordinates, checks nearby duplicates and creates place + recommendation atomically. Never expose service-role credentials. Moderation and reports remain server-only. Approved public discovery will require a restricted projection that omits user IDs and private data. Orphan places require a future cleanup process. No UI or existing app files change.
Verify with:
```sql
select tablename, rowsecurity from pg_tables where schemaname='public' and tablename in ('community_places','place_recommendations','recommendation_reports','user_journey_preferences');
select tablename, policyname, cmd from pg_policies where schemaname='public' and tablename in ('community_places','place_recommendations','recommendation_reports','user_journey_preferences');
```
All four tables should have RLS enabled. Test with two authenticated accounts and an anonymous session before production. No database execution or live RLS tests have been performed by the author.
