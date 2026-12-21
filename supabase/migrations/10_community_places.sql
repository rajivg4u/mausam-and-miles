begin;
-- New tables only. Existing auth, preferences, saved places and attractions are unchanged.
create table public.community_places (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 1 and 160),
 latitude numeric(9,6) not null check (latitude between -90 and 90),
 longitude numeric(9,6) not null check (longitude between -180 and 180),
 address text not null default '' check (length(address)<=500),
 created_at timestamptz not null default now()
);
-- Exact normalized name and coordinate bucket; nearby duplicates require review.
create unique index community_places_identity on public.community_places
 (lower(regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g')), round(latitude,4), round(longitude,4));
create table public.place_recommendations (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 place_id uuid not null references public.community_places(id) on delete restrict,
 categories text[] not null check (cardinality(categories) between 1 and 10 and array_position(categories,null) is null and categories <@ array['breakfast','lunch','dinner','tea_coffee','rest','overnight','attraction','fuel','hidden_gem','ev_charging']),
 rating smallint not null check (rating between 1 and 5),
 cost_band text check (cost_band in ('free','under_100','100_250','250_500','500_1000','over_1000','not_applicable')),
 facilities text[] not null default '{}' check (cardinality(facilities)<=8 and array_position(facilities,null) is null and facilities <@ array['restrooms','parking','vegetarian','non_vegetarian','family_friendly','accessible','ev_charging','open_late']),
 experience text not null default '' check (length(experience)<=2000),
 visited_on date check (visited_on<=current_date),
 visibility text not null default 'private' check (visibility in ('private','public')),
 moderation_status text not null default 'pending' check (moderation_status in ('pending','approved','rejected')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,place_id)
);
create index place_recommendations_place_idx on public.place_recommendations(place_id);
create table public.recommendation_reports (
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 recommendation_id uuid not null references public.place_recommendations(id) on delete cascade,
 reason text not null check (length(btrim(reason)) between 1 and 1000),
 created_at timestamptz not null default now(), unique(reporter_id,recommendation_id)
);
create table public.user_journey_preferences (
 user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
 rest_interval_minutes integer not null default 150 check (rest_interval_minutes between 30 and 240),
 rest_duration_minutes integer not null default 20 check (rest_duration_minutes between 15 and 120),
 recommend_meals boolean not null default true
);
alter table public.community_places enable row level security;
alter table public.place_recommendations enable row level security;
alter table public.recommendation_reports enable row level security;
alter table public.user_journey_preferences enable row level security;
revoke all on public.community_places, public.place_recommendations, public.recommendation_reports, public.user_journey_preferences from public, anon, authenticated;
-- Foundation is deliberately server-only for place creation and moderation.
grant select, delete on public.place_recommendations to authenticated;
grant update (categories,rating,cost_band,facilities,experience,visited_on,visibility) on public.place_recommendations to authenticated;
grant select on public.community_places to authenticated;
grant select, insert, update, delete on public.user_journey_preferences to authenticated;
grant all on public.community_places, public.place_recommendations, public.recommendation_reports, public.user_journey_preferences to service_role;
create policy recommendation_owner_read on public.place_recommendations for select to authenticated using (user_id=(select auth.uid()));
create policy recommendation_owner_update on public.place_recommendations for update to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create policy recommendation_owner_delete on public.place_recommendations for delete to authenticated using (user_id=(select auth.uid()));
create policy place_owner_read on public.community_places for select to authenticated using (exists(select 1 from public.place_recommendations r where r.place_id=community_places.id and r.user_id=(select auth.uid())));
create policy journey_preferences_owner on public.user_journey_preferences for all to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create function public.reset_community_review() returns trigger language plpgsql set search_path='' as $$
begin
 new.updated_at=now();
 if current_user not in ('postgres','service_role','supabase_admin') then new.moderation_status='pending'; end if;
 return new;
end; $$;
create trigger community_review_update before update on public.place_recommendations for each row execute function public.reset_community_review();
commit;
