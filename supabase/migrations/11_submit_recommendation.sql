begin;
create function public.submit_place_recommendation(p_user uuid,p_name text,p_lat numeric,p_lon numeric,p_address text,p_categories text[],p_rating integer,p_cost text,p_facilities text[],p_experience text,p_visited date,p_visibility text) returns void language plpgsql set search_path='' as $$
declare v_place uuid;
begin
  -- Serialize matching identities; do not disclose existing private records.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lower(regexp_replace(btrim(p_name),'[[:space:]]+',' ','g')) || ':' || round(p_lat,4)::text || ':' || round(p_lon,4)::text,0));
  select id into v_place from public.community_places where lower(regexp_replace(btrim(name),'[[:space:]]+',' ','g'))=lower(regexp_replace(btrim(p_name),'[[:space:]]+',' ','g')) and round(latitude,4)=round(p_lat,4) and round(longitude,4)=round(p_lon,4);
  if v_place is null then
    insert into public.community_places(name,latitude,longitude,address) values(p_name,p_lat,p_lon,p_address) returning id into v_place;
  end if;
  insert into public.place_recommendations(user_id,place_id,categories,rating,cost_band,facilities,experience,visited_on,visibility,moderation_status) values(p_user,v_place,p_categories,p_rating,p_cost,p_facilities,p_experience,p_visited,p_visibility,'pending');
end; $$;
revoke all on function public.submit_place_recommendation(uuid,text,numeric,numeric,text,text[],integer,text,text[],text,date,text) from public,anon,authenticated;
grant execute on function public.submit_place_recommendation(uuid,text,numeric,numeric,text,text[],integer,text,text[],text,date,text) to service_role;
commit;
