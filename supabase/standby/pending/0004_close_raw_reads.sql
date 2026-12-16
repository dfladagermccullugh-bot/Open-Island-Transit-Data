-- Open Island Transit Data: close the STANDBY collector's raw bodies to its
-- publishable key (DUE-43, sprint 9, December 16, 2026), as migration 0016
-- (D2) did on the main collector. Prepared, NOT YET APPLIED.
--
-- Apply only in this order, or the nightly job loses the standby:
--   1. Davin makes a secret key in the standby project
--      (open-island-transit-standby, ref nfcamqcdtblfwsnfzjje; Project
--      Settings, API Keys, "Create new secret key").
--   2. He saves it as the repository secret STANDBY_SECRET_KEY (GitHub,
--      Settings, Secrets and variables, Actions).
--   3. A nightly run logs "standby read key: secret; raw_export: HTTP 200,
--      1 row" (scripts/check_read_key.py --standby).
--   4. Then this file moves to supabase/standby/migrations/ and is applied to
--      the standby project; scripts/check_read_key.py --standby --closed must
--      then pass.
--
-- Since standby migration 0001 anyone with the standby's publishable key
-- (public by design, pipeline/config.py) could page through raw_response and
-- raw_export and use up the free plan's 5 GB of monthly transfer. The bodies
-- the nightly job keeps are published in the GitHub Releases anyway.
--
-- Still open to the publishable key: fetch_log, collector_state, prune_log,
-- status_now and collector_health() (the watchdog's standby check).
-- standby_day_digest() runs as its caller and reads raw_response, so it then
-- answers only the secret key, which is all the nightly job needs.

drop policy if exists "public read" on public.raw_response;
revoke select on public.raw_response from anon, authenticated;
revoke select on public.raw_export from anon, authenticated;
