-- Open Island Transit Data: the standby prune lists the days still stored
-- (standby-prune/0.1.1, December 2, 2026). Applied to the STANDBY project
-- only (ref nfcamqcdtblfwsnfzjje), like 0001.
--
-- Before, the prune started at the oldest stored day and planned at most 14
-- archived days from there. A day kept for good (its standby block never
-- "ok") kept the start fixed, the 14 places filled with days pruned already,
-- and every later day stayed stored. standby_stored_days() lists only the
-- Pacific days that still have rows in fetch_log.

create or replace function public.standby_stored_days()
returns date[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(d order by d), '{}')
  from (
    select distinct (logged_at at time zone 'America/Los_Angeles')::date as d
    from public.fetch_log
  ) days;
$$;

grant execute on function public.standby_stored_days() to anon, authenticated, service_role;
