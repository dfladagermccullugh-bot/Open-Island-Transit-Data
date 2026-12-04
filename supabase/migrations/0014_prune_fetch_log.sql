-- Open Island Transit Data: the collector deletes the fetch log and Island
-- Transit's rider alerts once the archive holds them (collect/0.5.0, plan of
-- December 4, 2026, session 2; decision D1, approved by Davin on December 3).
-- The collector jobs (collect-*) are untouched.
--
-- Until now fetch_log rows were never deleted. They take about 3 MB a day,
-- and the free database holds 500 MB. Every row of a day is already in the
-- Release file fetch-log-<date>.csv, checked against the database's count
-- when the day was archived. Rider alerts (agency_alert_fetch, migration
-- 0012) take about 1 MB a day; each day is in raw-agency-alerts-<date>.parquet,
-- checked against agency_alert_day_digest (migration 0013).
--
-- Both deletions follow prune_raw: the collector first confirms the day's file
-- in the Release with a ranged GET, then the database checks the day's rows
-- against the manifest again before deleting. Both wait 7 days (Pacific), not
-- 3 as for responses, so a week of logs stays at hand for checks.

-- ---------------------------------------------------------------------------
-- collecting_since stays the first fetch (2026-11-19 21:24:41 UTC). status_now
-- read it from the oldest fetch_log row, which moves once old days are gone.
-- ---------------------------------------------------------------------------
alter table public.collector_state add column if not exists collecting_since timestamptz;
update public.collector_state
   set collecting_since = (select min(logged_at) from public.fetch_log)
 where id = 1 and collecting_since is null;
grant select (collecting_since) on public.collector_state to anon, authenticated;

create or replace view public.status_now
with (security_invoker = true) as
with today as (
  select *
  from public.fetch_log
  where logged_at >= (date_trunc('day', now() at time zone 'America/Los_Angeles')
                      at time zone 'America/Los_Angeles')
),
last_ok as (
  select distinct on (feed) feed, requested_at, entity_count, newest_entity_ts, latency_ms
  from public.fetch_log
  where http_status = 200 and error_class is null
    and logged_at >= now() - interval '2 days'
  order by feed, logged_at desc
)
select
  f.feed,
  l.requested_at                              as last_ok_at,
  extract(epoch from now() - l.requested_at)::integer as last_ok_age_s,
  l.entity_count                              as last_entity_count,
  l.newest_entity_ts                          as last_newest_entity_ts,
  l.latency_ms                                as last_latency_ms,
  count(t.fetch_id)                           as attempts_today,
  count(t.fetch_id) filter (where t.http_status = 200 and t.error_class is null) as ok_today,
  count(t.fetch_id) filter (where t.error_class is not null or t.http_status <> 200) as failed_today,
  max(t.entity_count)                         as max_entities_today,
  coalesce((select collecting_since from public.collector_state where id = 1),
           (select logged_at from public.fetch_log order by fetch_id limit 1))
                                              as collecting_since,
  (select dispatch_token_expires_at from public.collector_state where id = 1)
                                              as dispatch_token_expires_at,
  (select site_data_through from public.collector_state where id = 1) as site_data_through,
  (select site_built_at from public.collector_state where id = 1) as site_built_at,
  (select dispatch_token_status from public.collector_state where id = 1)
                                              as dispatch_token_status
from (values ('vehiclePositions'), ('tripUpdates'), ('serviceAlerts')) as f (feed)
left join last_ok l on l.feed = f.feed
left join today t on t.feed = f.feed
group by f.feed, l.requested_at, l.entity_count, l.newest_entity_ts, l.latency_ms;

grant select on public.status_now to anon, authenticated;

-- ---------------------------------------------------------------------------
-- prune_log: which kind of row a prune entry is about.
--   raw            stored responses and static downloads (as before)
--   fetch_log      the day's fetch_log rows
--   agency_alerts  the day's agency_alert_fetch rows
-- ---------------------------------------------------------------------------
alter table public.prune_log
  add column if not exists kind text not null default 'raw'
  check (kind in ('raw', 'fetch_log', 'agency_alerts'));

create or replace function public.record_prune(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.prune_log
    (service_date, files_confirmed, deleted, static_cleared, error, note, collector_version, kind)
  select
    (r ->> 'service_date')::date,
    (r ->> 'files_confirmed')::integer,
    (r ->> 'deleted')::bigint,
    (r ->> 'static_cleared')::bigint,
    r ->> 'error',
    r ->> 'note',
    coalesce(r ->> 'collector_version', 'unknown'),
    coalesce(r ->> 'kind', 'raw')
  from jsonb_array_elements(p_rows) as r;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.record_prune(jsonb) from public, anon, authenticated;
grant execute on function public.record_prune(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- prune_fetch_log: delete one Pacific day's fetch_log rows, only when
--   1. the day is at least 7 days old (Pacific),
--   2. no stored response of the day remains (prune_raw has run; the foreign
--      key from raw_response would refuse anyway),
--   3. the day's row count, first fetch_id and last fetch_id equal the
--      manifest's fetch_rows, first_fetch_id and last_fetch_id.
-- Returns the rows deleted (0 when none are left).
-- ---------------------------------------------------------------------------
create or replace function public.prune_fetch_log(
  p_date date, p_fetch_rows bigint, p_first_fetch_id bigint, p_last_fetch_id bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today   date := (now() at time zone 'America/Los_Angeles')::date;
  v_rows    bigint;
  v_first   bigint;
  v_last    bigint;
  v_deleted bigint;
begin
  if p_date > v_today - 7 then
    raise exception 'refusing to prune the fetch log of %: newer than 7 days', p_date;
  end if;
  select count(*), min(f.fetch_id), max(f.fetch_id) into v_rows, v_first, v_last
    from public.fetch_log f
   where f.logged_at >= public.pacific_day_start(p_date)
     and f.logged_at <  public.pacific_day_start(p_date + 1);
  if v_rows = 0 then
    return 0;
  end if;
  if exists (
    select 1 from public.raw_response r
      join public.fetch_log f on f.fetch_id = r.fetch_id
     where f.logged_at >= public.pacific_day_start(p_date)
       and f.logged_at <  public.pacific_day_start(p_date + 1)
  ) then
    raise exception 'refusing to prune the fetch log of %: stored responses remain', p_date;
  end if;
  if (v_rows, v_first, v_last) is distinct from (p_fetch_rows, p_first_fetch_id, p_last_fetch_id) then
    raise exception 'refusing to prune the fetch log of %: archive (% rows, ids % to %) does not match database (% rows, ids % to %)',
      p_date, p_fetch_rows, p_first_fetch_id, p_last_fetch_id, v_rows, v_first, v_last;
  end if;
  delete from public.fetch_log f
   where f.logged_at >= public.pacific_day_start(p_date)
     and f.logged_at <  public.pacific_day_start(p_date + 1);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_fetch_log(date, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.prune_fetch_log(date, bigint, bigint, bigint) to service_role;

-- ---------------------------------------------------------------------------
-- Rider alerts. A row whose body was not kept names the row that holds the
-- same bytes (same_as), which may lie on an earlier day. The archive's day
-- files carry those bodies, so a later day no longer needs the earlier row
-- once it is archived: same_as is cleared when its target is deleted.
-- ---------------------------------------------------------------------------
alter table public.agency_alert_fetch
  drop constraint if exists agency_alert_fetch_same_as_fkey,
  add constraint agency_alert_fetch_same_as_fkey
    foreign key (same_as) references public.agency_alert_fetch (alert_fetch_id) on delete set null;
create index if not exists agency_alert_fetch_logged_at_idx on public.agency_alert_fetch (logged_at);
create index if not exists agency_alert_fetch_same_as_idx on public.agency_alert_fetch (same_as);

-- prune_agency_alerts: delete one Pacific day's agency_alert_fetch rows, only
-- when
--   1. the day is at least 7 days old (Pacific),
--   2. the day's count and digest (agency_alert_day_digest) equal the
--      manifest's agency_alerts block,
--   3. every row of another day that names one of this day's rows in same_as
--      lies on a day in p_archived_days (days whose block reads "ok"), so its
--      day file already carries the body.
-- Returns the rows deleted (0 when none are left).
create or replace function public.prune_agency_alerts(
  p_date date, p_fetch_rows bigint, p_digest text, p_archived_days date[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today   date := (now() at time zone 'America/Los_Angeles')::date;
  v_rows    bigint;
  v_digest  text;
  v_waiting date;
  v_deleted bigint;
begin
  if p_date > v_today - 7 then
    raise exception 'refusing to prune the rider alerts of %: newer than 7 days', p_date;
  end if;
  select d.fetch_rows, d.digest into v_rows, v_digest from public.agency_alert_day_digest(p_date) d;
  if v_rows = 0 then
    return 0;
  end if;
  if v_rows is distinct from p_fetch_rows or v_digest is distinct from p_digest then
    raise exception 'refusing to prune the rider alerts of %: archive (% rows, %) does not match database (% rows, %)',
      p_date, p_fetch_rows, p_digest, v_rows, v_digest;
  end if;
  select min((r.logged_at at time zone 'America/Los_Angeles')::date) into v_waiting
    from public.agency_alert_fetch r
    join public.agency_alert_fetch t on t.alert_fetch_id = r.same_as
   where t.logged_at >= public.pacific_day_start(p_date)
     and t.logged_at <  public.pacific_day_start(p_date + 1)
     and not (r.logged_at >= public.pacific_day_start(p_date)
              and r.logged_at < public.pacific_day_start(p_date + 1))
     and not ((r.logged_at at time zone 'America/Los_Angeles')::date = any (coalesce(p_archived_days, '{}')));
  if v_waiting is not null then
    raise exception 'refusing to prune the rider alerts of %: % names one of its rows and is not archived yet',
      p_date, v_waiting;
  end if;
  delete from public.agency_alert_fetch a
   where a.logged_at >= public.pacific_day_start(p_date)
     and a.logged_at <  public.pacific_day_start(p_date + 1);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_agency_alerts(date, bigint, text, date[]) from public, anon, authenticated;
grant execute on function public.prune_agency_alerts(date, bigint, text, date[]) to service_role;

-- ---------------------------------------------------------------------------
-- The days still stored, as stored_raw_days (migration 0009), so a day that
-- can never be pruned takes one place and the rest move on.
-- ---------------------------------------------------------------------------
create or replace function public.stored_fetch_log_days()
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(d order by d), '{}')
  from (
    select distinct (f.logged_at at time zone 'America/Los_Angeles')::date as d
    from public.fetch_log f
  ) days;
$$;

create or replace function public.stored_agency_alert_days()
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(d order by d), '{}')
  from (
    select distinct (a.logged_at at time zone 'America/Los_Angeles')::date as d
    from public.agency_alert_fetch a
  ) days;
$$;

revoke all on function public.stored_fetch_log_days() from public, anon, authenticated;
revoke all on function public.stored_agency_alert_days() from public, anon, authenticated;
grant execute on function public.stored_fetch_log_days() to service_role;
grant execute on function public.stored_agency_alert_days() to service_role;
