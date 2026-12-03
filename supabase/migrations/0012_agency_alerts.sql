-- Open Island Transit Data: Island Transit's own rider alerts (collect/0.4.0,
-- December 3, 2026).
--
-- Passio's serviceAlerts feed has been empty on every fetch since
-- November 19, 2026. Island Transit posts its rider alerts (detours,
-- cancellations) through Simplify Transit, which publishes them as a
-- GTFS-Realtime Service Alerts feed. This table logs every fetch of that feed,
-- like fetch_log, and keeps the response bytes only when they differ from the
-- last bytes kept, since the feed changes a few times a day at most. A fetch
-- whose body was not kept names the fetch that holds the same bytes.
--
-- It is separate from fetch_log and raw_response on purpose: nothing in the
-- archive, the prune or the quality measures reads it, so adding it changes
-- no published file. Archiving it to GitHub comes in a later step; until then
-- rows stay here (a few kilobytes a day).

create table public.agency_alert_fetch (
  alert_fetch_id    bigint generated always as identity primary key,
  source            text not null check (source in ('simplifytransit')),
  url               text not null,
  scheduled_at      timestamptz,          -- when the scheduler fired
  requested_at      timestamptz,
  responded_at      timestamptz,
  latency_ms        integer,
  http_status       integer,              -- null if no HTTP response at all
  bytes             integer,
  sha256            text,                 -- of the body as received
  header_ts         timestamptz,          -- FeedHeader.timestamp
  entity_count      integer,              -- number of alerts
  error_class       text,                 -- null | timeout | network | http | decode
  error_msg         text,
  collector_version text not null,
  body_gz           bytea,                -- gzipped body, only when it changed
  same_as           bigint references public.agency_alert_fetch (alert_fetch_id),
  logged_at         timestamptz not null default clock_timestamp(),
  check (body_gz is null or same_as is null)
);
alter table public.agency_alert_fetch alter column body_gz set storage external;
create index agency_alert_fetch_requested_at_idx on public.agency_alert_fetch (requested_at);

alter table public.agency_alert_fetch enable row level security;
create policy "public read" on public.agency_alert_fetch
  for select to anon, authenticated using (true);

-- Called by the edge function. The body is kept when it differs from the last
-- body kept for the same source; otherwise same_as points at that fetch.
create or replace function public.record_agency_alert(p_row jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id       bigint;
  v_body     bytea;
  v_last_id  bigint;
  v_last_sha text;
  v_same     bigint;
begin
  if p_row->>'body_gz_b64' is not null then
    v_body := decode(p_row->>'body_gz_b64', 'base64');
    select alert_fetch_id, sha256 into v_last_id, v_last_sha
      from public.agency_alert_fetch
     where source = p_row->>'source' and body_gz is not null
     order by alert_fetch_id desc
     limit 1;
    if v_last_sha is not null and v_last_sha = p_row->>'sha256' then
      v_body := null;
      v_same := v_last_id;
    end if;
  end if;

  insert into public.agency_alert_fetch (
    source, url, scheduled_at, requested_at, responded_at, latency_ms, http_status,
    bytes, sha256, header_ts, entity_count, error_class, error_msg, collector_version,
    body_gz, same_as
  ) values (
    p_row->>'source',
    p_row->>'url',
    (p_row->>'scheduled_at')::timestamptz,
    (p_row->>'requested_at')::timestamptz,
    (p_row->>'responded_at')::timestamptz,
    (p_row->>'latency_ms')::integer,
    (p_row->>'http_status')::integer,
    (p_row->>'bytes')::integer,
    p_row->>'sha256',
    (p_row->>'header_ts')::timestamptz,
    (p_row->>'entity_count')::integer,
    p_row->>'error_class',
    p_row->>'error_msg',
    p_row->>'collector_version',
    v_body,
    v_same
  ) returning alert_fetch_id into v_id;
  return v_id;
end;
$$;

revoke all on function public.record_agency_alert(jsonb) from public, anon, authenticated;
grant execute on function public.record_agency_alert(jsonb) to service_role;

-- Every 5 minutes, like Passio's alerts (collect-alerts).
select cron.schedule(
  'collect-agency-alerts',
  '*/5 * * * *',
  $$select public.collector_tick('agency_alerts', array['simplifytransit'])$$
);
