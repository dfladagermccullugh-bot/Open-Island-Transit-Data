-- Open Island Transit Data: drop the standby's unused standby_oldest_day()
-- (DUE-45, sprint 9, December 16, 2026). Applied to the STANDBY project only
-- (ref nfcamqcdtblfwsnfzjje), like 0001 and 0002.
--
-- Migration 0002 replaced it with standby_stored_days() (standby-prune/0.1.1).
-- Nothing has called it since, yet the publishable key could still run it.
-- Every function the anon role can run is one more thing to keep safe, so the
-- unused one goes.

drop function if exists public.standby_oldest_day();
