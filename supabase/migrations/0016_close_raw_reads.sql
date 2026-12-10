-- Open Island Transit Data: the raw bodies are no longer open to the
-- publishable key (D2, plan of December 10, 2026, session 2, item 3). The
-- collector jobs (collect-*) are untouched.
--
-- Since migration 0001 anyone with the publishable key (public by design,
-- in .env.example) could page through raw_response and raw_export, the
-- schedule zips and, since 0012, the rider alerts' bodies. One such reader
-- could use up the free plan's 5 GB of monthly transfer and stop the
-- nightly archive. Every body is published anyway, in the GitHub Releases,
-- once its day is archived. The nightly job now reads them with a secret key
-- (repository secret SUPABASE_SECRET_KEY, pipeline/config.py
-- SUPABASE_READ_KEY), which bypasses row-level security.
--
-- Still open to the publishable key: fetch_log, collector_state, prune_log,
-- status_now (the site's status pill and the watchdog) and collector_health()
-- (a security definer). day_digest() and agency_alert_day_digest() run as
-- their caller, so they now answer only the secret key, which is all the
-- nightly job needs.

drop policy if exists "public read" on public.raw_response;
drop policy if exists "public read" on public.static_gtfs_fetch;
drop policy if exists "public read" on public.agency_alert_fetch;

revoke select on public.raw_response, public.static_gtfs_fetch, public.agency_alert_fetch
  from anon, authenticated;
revoke select on public.raw_export, public.static_export from anon, authenticated;

-- A helper of migration 0015 that needs no public access.
revoke all on function public.alarm_watchdog_note(timestamptz, timestamptz)
  from public, anon, authenticated;
