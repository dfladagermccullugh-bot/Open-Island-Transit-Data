-- Open Island Transit Data: start the Compare workflow from Supabase
-- (December 2, 2026). The collector jobs (collect-*) are untouched.
--
-- Compare samples the two peers' live feeds for two hours on Tuesdays and
-- Thursdays around midday. GitHub's own schedule started the run of Tuesday,
-- December 1 about 20 hours late (Wednesday, 7:37 AM Pacific), so the sample
-- fell on the wrong day and hours. Like dispatch-nightly and
-- dispatch-watchdog (migration 0004), this job asks GitHub to start the
-- workflow at the right minute; compare.yml no longer has a schedule of its
-- own, so a late GitHub run cannot add a second sample.

select cron.schedule(
  'dispatch-compare',
  '17 19 * * 2,4',
  $$select public.dispatch_workflow('compare.yml')$$
);
