-- V4.4.6.1: a personal favourite does not require an invented rating.
-- Nullable only; existing rating values, CHECK, RLS, grants and RPC signature are unchanged.
begin;
alter table public.place_recommendations alter column rating drop not null;
commit;
