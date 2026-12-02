-- Open Island Transit Data: the outside checks keep the reply's status
-- (December 2, 2026). The collector jobs (collect-*) are untouched.
--
-- record_outside_checks() (migration 0007) read back the replies to its two
-- requests without looking at their status. A refused dispatch token (HTTP
-- 401, for example once it expires or is revoked) still moved
-- dispatch_token_checked_at on, so nothing showed that GitHub had refused
-- it. Now the status is kept in dispatch_token_status and shown in
-- status_now, and scripts/anomaly.py reports anything but a 2xx as a problem.
-- The site check also needs a 2xx before it takes a date from the reply, and
-- a date that cannot be read leaves the stored one as it was.

alter table public.collector_state
  add column if not exists dispatch_token_status integer;

create or replace function public.record_outside_checks()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state public.collector_state;
  v_reply record;
  v_body jsonb;
  v_expiry timestamptz;
  v_through date;
  v_built timestamptz;
begin
  select * into v_state from public.collector_state where id = 1;
  if v_state.token_request_id is not null then
    select status_code, headers into v_reply
      from net._http_response where id = v_state.token_request_id;
    if found then
      begin
        v_expiry := replace(v_reply.headers ->> 'github-authentication-token-expiration', ' UTC', '')
                      ::timestamp at time zone 'UTC';
      exception when others then
        v_expiry := null;
      end;
      update public.collector_state set
        dispatch_token_checked_at = now(),
        dispatch_token_status = v_reply.status_code,
        token_request_id = null,
        dispatch_token_expires_at = case
          when v_reply.status_code between 200 and 299
            then coalesce(v_expiry, dispatch_token_expires_at)
          else dispatch_token_expires_at end
      where id = 1;
    end if;
  end if;
  if v_state.site_request_id is not null then
    select status_code, content into v_reply
      from net._http_response where id = v_state.site_request_id;
    if found then
      v_body := null;
      if v_reply.status_code between 200 and 299 then
        begin
          v_body := v_reply.content::jsonb;
        exception when others then
          v_body := null;
        end;
      end if;
      begin
        v_through := (v_body ->> 'data_through')::date;
      exception when others then
        v_through := null;
      end;
      begin
        v_built := (v_body ->> 'built_at')::timestamptz;
      exception when others then
        v_built := null;
      end;
      update public.collector_state set
        site_checked_at = now(),
        site_request_id = null,
        site_data_through = coalesce(v_through, site_data_through),
        site_built_at = coalesce(v_built, site_built_at)
      where id = 1;
    end if;
  end if;
end;
$$;

revoke all on function public.record_outside_checks() from public, anon, authenticated;

-- status_now reads collector_state as the caller (security_invoker).
grant select (dispatch_token_status) on public.collector_state to anon, authenticated;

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
  (select logged_at from public.fetch_log order by fetch_id limit 1) as collecting_since,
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
