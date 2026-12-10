-- Open Island Transit Data: an alarm outside GitHub (plan of December 10,
-- 2026, session 2, item 1). The collector jobs (collect-*) are untouched.
--
-- Three checks on Healthchecks.io, in a free account kept for this project
-- only. Each is pinged from here only while things are healthy; when the
-- pings stop, Healthchecks.io emails Davin. So the alarm also goes off when
-- this database or its scheduler stops, and it does not depend on GitHub.
--
-- 1. collector: every 5 minutes, if the last good vehiclePositions fetch is
--    less than 2 minutes old.
-- 2. nightly: every hour, if the live site's figures (site_data_through,
--    read from the site every 6 hours by request_site_build) run through
--    yesterday, Pacific; before 18:00 UTC the day before yesterday is still
--    fine, since the nightly job runs from 08:35 UTC with retries.
-- 3. watchdog: twice an hour, if GitHub lists a completed watchdog run less
--    than 90 minutes old. Asked of GitHub's API with the dispatch token
--    (Actions read), and the reply read back three minutes later, as in
--    migration 0007.
--
-- The three ping addresses are kept in Vault (hc_collector_url,
-- hc_nightly_url, hc_watchdog_url), not in this repository; they were stored
-- by hand. Without an address a check pings nothing. Each ping posts a short
-- note that names its check, which Healthchecks.io shows in the check's log.

alter table public.collector_state
  add column if not exists watchdog_request_id bigint,
  add column if not exists watchdog_last_run_at timestamptz;

create or replace function public.hc_ping(p_check text, p_note text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
begin
  select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'hc_' || p_check || '_url';
  if v_url is null then
    return null;
  end if;
  return net.http_post(
    url     := v_url,
    body    := jsonb_build_object('check', p_check, 'note', p_note),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'User-Agent', 'open-island-transit-data-scheduler'),
    timeout_milliseconds := 10000
  );
end;
$$;

-- The notes below are null when the check must not ping.

create or replace function public.alarm_collector_note(p_now timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_age numeric;
begin
  select extract(epoch from p_now - max(requested_at)) into v_age
    from public.fetch_log
   where feed = 'vehiclePositions' and http_status = 200 and error_class is null
     and logged_at >= p_now - interval '15 minutes' and logged_at <= p_now;
  if v_age is null or v_age >= 120 then
    return null;
  end if;
  return format('last good vehiclePositions fetch %s s ago', round(v_age));
end;
$$;

create or replace function public.alarm_nightly_note(p_now timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_through date;
  v_today date := (p_now at time zone 'America/Los_Angeles')::date;
begin
  select site_data_through into v_through from public.collector_state where id = 1;
  if v_through is null then
    return null;
  end if;
  if v_through >= v_today - 1
     or (v_through >= v_today - 2 and extract(hour from p_now at time zone 'UTC') < 18) then
    return format('live site data through %s', v_through);
  end if;
  return null;
end;
$$;

create or replace function public.alarm_watchdog_note(p_last timestamptz,
                                                      p_now timestamptz default now())
returns text
language sql
immutable
as $$
  select case when p_last is not null and p_last <= p_now
                   and p_now - p_last < interval '90 minutes'
              then format('last completed watchdog run %s min ago',
                          round(extract(epoch from p_now - p_last) / 60))
         end;
$$;

create or replace function public.ping_collector()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := public.alarm_collector_note();
begin
  if v_note is not null then
    perform public.hc_ping('collector', v_note);
  end if;
  return v_note;
end;
$$;

create or replace function public.ping_nightly()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := public.alarm_nightly_note();
begin
  if v_note is not null then
    perform public.hc_ping('nightly', v_note);
  end if;
  return v_note;
end;
$$;

create or replace function public.request_watchdog_runs()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
  v_id bigint;
begin
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'github_dispatch_token';
  if v_token is null then
    return null;
  end if;
  v_id := net.http_get(
    url     := 'https://api.github.com/repos/dfladagermccullugh-bot/Open-Island-Transit-Data'
               || '/actions/workflows/watchdog.yml/runs?status=completed&per_page=1',
    headers := jsonb_build_object(
                 'Authorization', 'Bearer ' || v_token,
                 'Accept', 'application/vnd.github+json',
                 'X-GitHub-Api-Version', '2022-11-28',
                 'User-Agent', 'open-island-transit-data-scheduler'),
    timeout_milliseconds := 20000
  );
  update public.collector_state set watchdog_request_id = v_id where id = 1;
  return v_id;
end;
$$;

-- Reads back the reply to request_watchdog_runs(), keeps the time of the
-- latest completed run, and pings while that run is recent. A reply that is
-- not a 2xx, or that cannot be read, keeps the stored time.
create or replace function public.ping_watchdog()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_reply record;
  v_last timestamptz;
  v_note text;
begin
  select watchdog_request_id into v_id from public.collector_state where id = 1;
  if v_id is not null then
    select status_code, content into v_reply from net._http_response where id = v_id;
    if found then
      v_last := null;
      if v_reply.status_code between 200 and 299 then
        begin
          v_last := (v_reply.content::jsonb -> 'workflow_runs' -> 0 ->> 'updated_at')::timestamptz;
        exception when others then
          v_last := null;
        end;
      end if;
      update public.collector_state set
        watchdog_request_id = null,
        watchdog_last_run_at = coalesce(v_last, watchdog_last_run_at)
      where id = 1;
    end if;
  end if;
  select watchdog_last_run_at into v_last from public.collector_state where id = 1;
  v_note := public.alarm_watchdog_note(v_last);
  if v_note is not null then
    perform public.hc_ping('watchdog', v_note);
  end if;
  return v_note;
end;
$$;

revoke all on function public.hc_ping(text, text) from public, anon, authenticated;
revoke all on function public.alarm_collector_note(timestamptz) from public, anon, authenticated;
revoke all on function public.alarm_nightly_note(timestamptz) from public, anon, authenticated;
revoke all on function public.ping_collector() from public, anon, authenticated;
revoke all on function public.ping_nightly() from public, anon, authenticated;
revoke all on function public.request_watchdog_runs() from public, anon, authenticated;
revoke all on function public.ping_watchdog() from public, anon, authenticated;

select cron.schedule('alarm-collector', '*/5 * * * *', $$select public.ping_collector()$$);
select cron.schedule('alarm-nightly', '45 * * * *', $$select public.ping_nightly()$$);
select cron.schedule('alarm-watchdog-ask', '5,35 * * * *',
                     $$select public.request_watchdog_runs()$$);
select cron.schedule('alarm-watchdog', '8,38 * * * *', $$select public.ping_watchdog()$$);
