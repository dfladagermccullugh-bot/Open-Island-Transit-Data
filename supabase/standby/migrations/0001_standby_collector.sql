-- Open Island Transit Data: the standby collector (plan of 2026-11-28, D3).
--
-- Applied to the SECOND Supabase project, `open-island-transit-standby`
-- (ref nfcamqcdtblfwsnfzjje, region us-east-2), never to the main collector.
-- That is why these files live in supabase/standby/migrations/ and not in
-- supabase/migrations/: replaying them on the main project would start a
-- second collector there.
--
-- The standby runs the same `collect` function as the main collector
-- (collect/0.3.0, the same four files), but once a minute and only for the
-- two feeds that carry buses: vehiclePositions and tripUpdates. The nightly
-- job on GitHub reads it (pipeline/archive/standby.py) and keeps its
-- responses only for minutes in which the main collector stored no good
-- response of that feed. Everything the standby logged for a day is archived
-- as standby-fetch-log-D.csv before the day may be deleted here.
--
-- Requires three Vault secrets, created once at setup (never committed):
--   collector_function_url   https://nfcamqcdtblfwsnfzjje.supabase.co/functions/v1/collect
--   standby_prune_url        https://nfcamqcdtblfwsnfzjje.supabase.co/functions/v1/standby-prune
--   collector_secret         random string, known only to this database

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables: the same columns as the main collector's.
-- ---------------------------------------------------------------------------
create table public.fetch_log (
  fetch_id          bigint generated always as identity primary key,
  feed              text not null
                    check (feed in ('vehiclePositions', 'tripUpdates', 'serviceAlerts')),
  scheduled_at      timestamptz,
  requested_at      timestamptz,
  responded_at      timestamptz,
  latency_ms        integer,
  http_status       integer,
  bytes             integer,
  sha256            text,
  header_ts         timestamptz,
  entity_count      integer,
  newest_entity_ts  timestamptz,
  error_class       text,
  error_msg         text,
  collector_version text not null,
  logged_at         timestamptz not null default clock_timestamp()
);
create index fetch_log_logged_at_idx on public.fetch_log (logged_at);
create index fetch_log_feed_logged_idx on public.fetch_log (feed, logged_at desc);

create table public.raw_response (
  fetch_id bigint primary key references public.fetch_log (fetch_id) on delete cascade,
  body_gz  bytea not null
);
alter table public.raw_response alter column body_gz set storage external;

create table public.collector_state (
  id                   integer primary key check (id = 1),
  consecutive_failures integer not null default 0,
  backoff_until        timestamptz,
  updated_at           timestamptz not null default clock_timestamp()
);
insert into public.collector_state (id) values (1);

create table public.prune_log (
  prune_id          bigint generated always as identity primary key,
  ran_at            timestamptz not null default clock_timestamp(),
  service_date      date,
  files_confirmed   integer,
  deleted           bigint,          -- fetch-log rows deleted (bodies go with them)
  static_cleared    bigint,          -- always null here
  error             text,
  note              text,
  collector_version text not null
);

-- The public may read; only the service role writes.
alter table public.fetch_log       enable row level security;
alter table public.raw_response    enable row level security;
alter table public.collector_state enable row level security;
alter table public.prune_log       enable row level security;
create policy "public read" on public.fetch_log       for select to anon, authenticated using (true);
create policy "public read" on public.raw_response    for select to anon, authenticated using (true);
create policy "public read" on public.collector_state for select to anon, authenticated using (true);
create policy "public read" on public.prune_log       for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on public.fetch_log, public.raw_response,
  public.collector_state, public.prune_log from anon, authenticated;
grant select on public.fetch_log, public.raw_response, public.collector_state, public.prune_log
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- record_fetches, record_prune, collector_secret_ok: as on the main
-- collector (supabase/migrations/0001, 0002, 0005), so that the unchanged
-- `collect` function works here.
-- ---------------------------------------------------------------------------
create or replace function public.record_fetches(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r         jsonb;
  v_id      bigint;
  v_n       integer := 0;
  v_failed  boolean := false;
  v_fails   integer;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.fetch_log (
      feed, scheduled_at, requested_at, responded_at, latency_ms, http_status,
      bytes, sha256, header_ts, entity_count, newest_entity_ts,
      error_class, error_msg, collector_version
    ) values (
      r->>'feed',
      (r->>'scheduled_at')::timestamptz,
      (r->>'requested_at')::timestamptz,
      (r->>'responded_at')::timestamptz,
      (r->>'latency_ms')::integer,
      (r->>'http_status')::integer,
      (r->>'bytes')::integer,
      r->>'sha256',
      (r->>'header_ts')::timestamptz,
      (r->>'entity_count')::integer,
      (r->>'newest_entity_ts')::timestamptz,
      r->>'error_class',
      r->>'error_msg',
      r->>'collector_version'
    ) returning fetch_id into v_id;

    if r ? 'body_gz_b64' and r->>'body_gz_b64' is not null then
      insert into public.raw_response (fetch_id, body_gz)
      values (v_id, decode(r->>'body_gz_b64', 'base64'));
    end if;

    if r->>'error_class' in ('timeout', 'network')
       or (r->>'http_status')::integer = 429
       or (r->>'http_status')::integer >= 500 then
      v_failed := true;
    end if;
    v_n := v_n + 1;
  end loop;

  if v_failed then
    update public.collector_state
       set consecutive_failures = consecutive_failures + 1,
           updated_at = clock_timestamp()
     where id = 1
    returning consecutive_failures into v_fails;
    if v_fails > 3 then
      update public.collector_state
         set backoff_until = clock_timestamp()
             + least(interval '60 seconds' * power(2, least(v_fails - 3, 10)), interval '10 minutes')
       where id = 1;
    end if;
  else
    update public.collector_state
       set consecutive_failures = 0, backoff_until = null, updated_at = clock_timestamp()
     where id = 1 and (consecutive_failures <> 0 or backoff_until is not null);
  end if;
  return v_n;
end;
$$;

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
    (service_date, files_confirmed, deleted, static_cleared, error, note, collector_version)
  select
    (r ->> 'service_date')::date,
    (r ->> 'files_confirmed')::integer,
    (r ->> 'deleted')::bigint,
    (r ->> 'static_cleared')::bigint,
    r ->> 'error',
    r ->> 'note',
    coalesce(r ->> 'collector_version', 'unknown')
  from jsonb_array_elements(p_rows) as r;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.collector_secret_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'collector_secret' and decrypted_secret = p_secret
  );
$$;

revoke all on function public.record_fetches(jsonb) from public, anon, authenticated;
revoke all on function public.record_prune(jsonb) from public, anon, authenticated;
revoke all on function public.collector_secret_ok(text) from public, anon, authenticated;
grant execute on function public.record_fetches(jsonb) to service_role;
grant execute on function public.record_prune(jsonb) to service_role;
grant execute on function public.collector_secret_ok(text) to service_role;

-- ---------------------------------------------------------------------------
-- Days, digests and pruning.
-- ---------------------------------------------------------------------------
create or replace function public.pacific_day_start(p_date date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (p_date::timestamp at time zone 'America/Los_Angeles');
$$;

-- standby_day_digest: every fetch-log row of a Pacific day, bodies or not.
-- digest is the md5 of "fetch_id:sha256" ("-" for no hash) for every row,
-- comma-joined in fetch_id order. pipeline/archive/standby.py computes the
-- same over the rows it archived.
create or replace function public.standby_day_digest(p_date date)
returns table (service_date date, fetch_rows bigint, raw_rows bigint, digest text)
language sql
stable
set search_path = ''
as $$
  select
    p_date,
    count(*),
    count(r.fetch_id),
    md5(coalesce(string_agg(f.fetch_id::text || ':' || coalesce(f.sha256, '-'), ','
                            order by f.fetch_id), ''))
  from public.fetch_log f
  left join public.raw_response r using (fetch_id)
  where f.logged_at >= public.pacific_day_start(p_date)
    and f.logged_at <  public.pacific_day_start(p_date + 1);
$$;

-- prune_standby: delete one day, log and bodies, but only when the caller
-- proves that the archive holds every row (count and digest), and the day is
-- at least 3 days old. Called by the standby-prune function after it has
-- confirmed the day's standby files in the Release.
create or replace function public.prune_standby(p_date date, p_fetch_rows bigint, p_digest text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today   date := (now() at time zone 'America/Los_Angeles')::date;
  v_rows    bigint;
  v_digest  text;
  v_deleted bigint;
begin
  if p_date > v_today - 3 then
    raise exception 'refusing to prune %: newer than 3 days', p_date;
  end if;
  select d.fetch_rows, d.digest into v_rows, v_digest from public.standby_day_digest(p_date) d;
  if v_rows = 0 then
    return 0;
  end if;
  if v_rows is distinct from p_fetch_rows or v_digest is distinct from p_digest then
    raise exception 'refusing to prune %: archive (% rows, %) does not match database (% rows, %)',
      p_date, p_fetch_rows, p_digest, v_rows, v_digest;
  end if;
  delete from public.fetch_log f
  where f.logged_at >= public.pacific_day_start(p_date)
    and f.logged_at <  public.pacific_day_start(p_date + 1);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- The oldest day still stored, for the prune function.
create or replace function public.standby_oldest_day()
returns date
language sql
stable
set search_path = ''
as $$
  select (min(logged_at) at time zone 'America/Los_Angeles')::date from public.fetch_log;
$$;

grant execute on function public.pacific_day_start(date) to anon, authenticated, service_role;
grant execute on function public.standby_day_digest(date) to anon, authenticated, service_role;
grant execute on function public.standby_oldest_day() to anon, authenticated, service_role;
revoke all on function public.prune_standby(date, bigint, text) from public, anon, authenticated;
grant execute on function public.prune_standby(date, bigint, text) to service_role;

-- ---------------------------------------------------------------------------
-- Views read by the nightly job and the watchdog.
-- ---------------------------------------------------------------------------
create view public.raw_export
with (security_invoker = true) as
select f.*, encode(r.body_gz, 'base64') as body_gz_b64
from public.fetch_log f
join public.raw_response r using (fetch_id);

create view public.status_now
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
  (select logged_at from public.fetch_log order by fetch_id limit 1) as collecting_since
from (values ('vehiclePositions'), ('tripUpdates')) as f (feed)
left join last_ok l on l.feed = f.feed
left join today t on t.feed = f.feed
group by f.feed, l.requested_at, l.entity_count, l.newest_entity_ts, l.latency_ms;

create or replace function public.collector_health()
returns table (
  database_bytes bigint,
  fetch_log_rows bigint,
  raw_rows bigint,
  oldest_raw_at timestamptz,
  consecutive_failures integer,
  backoff_until timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    pg_database_size(current_database()),
    (select count(*) from public.fetch_log),
    (select count(*) from public.raw_response),
    (select min(logged_at) from public.fetch_log),
    s.consecutive_failures,
    s.backoff_until
  from public.collector_state s where s.id = 1;
$$;

grant select on public.raw_export, public.status_now to anon, authenticated;
grant execute on function public.collector_health() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Scheduler.
-- ---------------------------------------------------------------------------
-- standby_tick: like the main collector_tick, for realtime ticks and the
-- daily prune. While backing off it logs the skipped tick.
create or replace function public.standby_tick(p_kind text, p_targets text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_until  timestamptz;
  v_url    text;
  v_secret text;
  v_now    timestamptz := clock_timestamp();
begin
  if p_kind = 'realtime' then
    select backoff_until into v_until from public.collector_state where id = 1;
    if v_until is not null and v_now < v_until then
      insert into public.fetch_log (feed, scheduled_at, error_class, error_msg, collector_version)
      select t, v_now, 'backoff_skip', 'backing off until ' || v_until::text, 'scheduler'
      from unnest(p_targets) as t;
      return;
    end if;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets
   where name = case p_kind when 'prune' then 'standby_prune_url' else 'collector_function_url' end;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'collector_secret';
  if v_url is null or v_secret is null then
    raise exception 'standby secrets are not configured in Vault';
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-collector-secret', v_secret),
    body    := jsonb_build_object('kind', p_kind, 'targets', to_jsonb(p_targets), 'scheduled_at', v_now),
    timeout_milliseconds := case p_kind when 'prune' then 140000 else 25000 end
  );
end;
$$;

revoke all on function public.standby_tick(text, text[]) from public, anon, authenticated;

-- Once a minute, at the start of the minute.
select cron.schedule(
  'standby-realtime',
  '* * * * *',
  $$select public.standby_tick('realtime', array['vehiclePositions', 'tripUpdates'])$$
);

-- Daily prune: 12:10 UTC, after the main prune (11:40) and the nightly
-- attempts of 08:35 to 11:23 UTC.
select cron.schedule(
  'standby-prune',
  '10 12 * * *',
  $$select public.standby_tick('prune', array[]::text[])$$
);

-- pg_cron and pg_net keep their own history; keep 7 days of cron's.
select cron.schedule(
  'prune-cron-history',
  '5 9 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
