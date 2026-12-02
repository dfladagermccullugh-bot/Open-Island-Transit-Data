-- Open Island Transit Data: the prune job lists the days still stored
-- (collect/0.3.1, December 2, 2026). The collector jobs (collect-*) are
-- untouched.
--
-- Before, the prune job started at the oldest stored day and tried at most 14
-- archived days from there. One day that could never be pruned (an archive
-- that never matches) kept the start fixed, the 14 places filled with days
-- pruned already, and every later day stayed stored until the database was
-- full. stored_raw_days() lists only the Pacific days that still have stored
-- responses, so a stuck day takes one place and the rest move on.
--
-- The index on fetch_log (logged_at) serves day_digest() and prune_raw(),
-- which select one Pacific day by logged_at; until now only (feed, logged_at)
-- was indexed, so each call read the whole table.

create index if not exists fetch_log_logged_at_idx on public.fetch_log (logged_at);

create or replace function public.stored_raw_days()
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(d order by d), '{}')
  from (
    select distinct (f.logged_at at time zone 'America/Los_Angeles')::date as d
    from public.raw_response r
    join public.fetch_log f on f.fetch_id = r.fetch_id
  ) days;
$$;

revoke all on function public.stored_raw_days() from public, anon, authenticated;
grant execute on function public.stored_raw_days() to service_role;
