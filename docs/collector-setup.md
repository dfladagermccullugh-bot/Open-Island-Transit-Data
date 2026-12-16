# Collector setup

The collector is one Supabase project: Postgres with `pg_cron` and `pg_net`,
plus one edge function. These are the steps to deploy it from this
repository.

1. Create a Supabase project (the free plan is enough). Note its project
   reference (`<ref>`).

2. Apply `supabase/migrations/0001_collector.sql`.

3. Create two Vault secrets in the SQL editor. They are not stored in
   this repository.

   ```sql
   select vault.create_secret(
     'https://<ref>.supabase.co/functions/v1/collect', 'collector_function_url');
   select vault.create_secret(
     encode(extensions.gen_random_bytes(32), 'hex'), 'collector_secret');
   ```

4. Deploy the function in `supabase/functions/collect/` with JWT
   verification off. The function checks the shared secret itself, by asking
   the database, so there is no function secret to set.

   ```bash
   supabase functions deploy collect --no-verify-jwt
   ```

5. Apply `supabase/migrations/0002_schedule.sql` (and `0002a_pg_net_schema.sql`
   if `pg_net` was installed in another schema). Collection starts within 20
   seconds. Then apply `0003_archive_support.sql`, which adds what the
   nightly archive reads, and `0005_prune_log.sql`, which adds the log of the
   daily prune.

6. Optionally apply `0004_dispatch_workflows.sql` and store a GitHub token,
   as described under "Starting the workflows" below. Without it, only
   GitHub's own schedules start the nightly job and the watchdog.

7. Check that it is collecting:

   ```sql
   select feed, last_ok_at, last_ok_age_s, last_entity_count, attempts_today, failed_today
   from status_now;
   ```

   Each feed should show a successful fetch in the last minute (five minutes
   for alerts).

## Archive, prune and watchdog

- The nightly archive (`.github/workflows/nightly.yml`, `python -m pipeline.archive`)
  runs after midnight Pacific: each complete service day is pulled from the
  collector, written to files, uploaded to the month's GitHub Release, checked,
  and then listed in `manifest/raw.json` on the `data` branch. The later
  stages (parsed tables, schedule versions, stop events, field check, quality,
  monthly reports, the file index and data dictionary) follow in the same job. The `data-staging` branch is committed and
  pushed after every stage (`scripts/publish_data.sh`), so a stage that fails
  or runs out of time does not hold back the ones before it; `data`, which
  the prune reads, moves to it only when the publishing gate passes
  (`scripts/promote_data.sh`).
- The prune (`prune-archived` cron job, `supabase/functions/collect/prune.ts`)
  runs once a day: the collector reads that manifest and deletes its own copy of a
  day only if the day is at least 3 days old, every listed file can be
  downloaded at its recorded size, and the database's row count and digest for
  the day equal the manifest's. The day's schedule zips are cleared by the
  same rule, once the Pacific date they were downloaded on is at least 3 days
  past. Since `collect/0.5.0` (migration `0014`, December 4, 2026) the same
  run deletes a day's `fetch_log` rows once the day is at least 7 days old,
  no stored response of the day remains, its `fetch-log-<date>.csv` downloads
  at its recorded size, and the row count and first and last fetch ids equal
  the manifest's (`prune_fetch_log`); and a day's rider alerts
  (`agency_alert_fetch`) once its `raw-agency-alerts-<date>.parquet` is
  confirmed and the count and digest equal its `agency_alerts` block
  (`prune_agency_alerts`, which also keeps a row that a later day not yet
  archived still names). `status_now.collecting_since` stays the first fetch
  (`collector_state.collecting_since`). Every run is recorded in `prune_log`
  (`kind`: `raw`, `fetch_log` or `agency_alerts`):
  `select * from prune_log order by prune_id desc limit 5;`
- The watchdog (`.github/workflows/watchdog.yml`, `scripts/watchdog.py`) runs
  every 30 minutes. It fails and opens an issue if a feed has no recent successful
  fetch, the positions feed is empty for nine fetches in a row in service
  hours (holidays in `reference/no-service-days.csv` excepted), its vehicle
  timestamps have stopped moving, the collector is backing off, the last two
  Passio schedule downloads failed, the database is filling up, the prune job
  failed or stopped running, or the service day before yesterday is still
  not processed. It comments on the issue only when the list of problems
  changes, and closes it when the collector is healthy again.
- Starting the workflows (`supabase/migrations/0004_dispatch_workflows.sql`):
  GitHub's own schedule skipped runs for this repository, so pg_cron also
  starts the nightly archive (`dispatch-nightly`, 08:40 and 14:40 UTC) and the
  watchdog (`dispatch-watchdog`, every 30 minutes) through GitHub's
  workflow-dispatch API. It needs a fine-grained GitHub token for this
  repository only, with "Actions: Read and write", stored once in Vault:
  `select vault.create_secret('<token>', 'github_dispatch_token');`. Without
  it the jobs do nothing and only the GitHub schedules run. Recent responses:
  `select id, status_code, created from net._http_response order by id desc limit 5;`
  (204 means GitHub accepted the request).

## To pause or stop

```sql
select cron.alter_job(jobid, active := false) from cron.job where jobname like 'collect-%';
```

## The running collector

- Project reference: `ekczqlmunyumtgtthppb` (region us-west-1)
- Started: November 19, 2026 at 21:24:41 UTC
- Public configuration: see `.env.example`

## The standby collector

A second free Supabase project, `open-island-transit-standby` (reference
`nfcamqcdtblfwsnfzjje`, region us-east-2, same organization), runs the same
`collect` function (`collect/0.3.0`, the same four files) once a minute for
`vehiclePositions` and `tripUpdates` only. It started on November 28, 2026 at
20:26:01 UTC. Nothing on the main project changed for it.

- Setup, once: `supabase/standby/migrations/0001_standby_collector.sql` (its
  own folder: applied to the main project it would start a second collector
  there), three Vault secrets (`collector_function_url`, `standby_prune_url`,
  `collector_secret`, as described at the top of that file), and two
  functions: `collect` (copied unchanged from `supabase/functions/collect/`)
  and `standby-prune` (`supabase/functions/standby-prune/`), both with JWT
  verification off. Later standby migrations (`0002`, `0003`) go in the same
  folder once applied there.
- Closing the raw bodies (DUE-43, prepared): `supabase/standby/pending/0004_close_raw_reads.sql`
  lists its steps. A secret key of the standby project goes into the
  repository secret `STANDBY_SECRET_KEY`; the nightly job then reads with it
  (`pipeline/config.py` `STANDBY_READ_KEY`, `scripts/check_read_key.py
  --standby`), and only then is the migration moved to `migrations/` and
  applied.
- Cron jobs there: `standby-realtime` (every minute), `standby-prune` (12:10
  UTC) and `prune-cron-history`.
- Each night `python -m pipeline.archive.standby` reads the standby's day,
  checks its count and digest (`standby_day_digest`), uploads
  `standby-fetch-log-D.csv` (every standby attempt) and, when the main
  collector missed a minute, `standby-D.parquet` (the standby's good answers
  in those minutes only) to the day's `raw-YYYY-MM` release, and writes the
  `standby` block of `manifest/raw.json`.
- `standby-prune` deletes a standby day, log and bodies, only when that block
  reads `ok`, its files download at their recorded sizes, the standby's own
  count and digest still match, and the day is at least 3 days old. Days the
  archive does not have yet are kept. Runs are logged in its `prune_log`.
- The watchdog reads its `status_now` and `collector_health()` and reports a
  standby that stopped fetching, backs off, fills up, or keeps days long
  after the archive has them.
- Its publishable key is in `.env.example` and `pipeline/config.py`
  (`STANDBY_URL`, `STANDBY_PUBLISHABLE_KEY`); like the main one it only reads.
- To pause it: `select cron.alter_job(jobid, active := false) from cron.job
  where jobname = 'standby-realtime';` on the standby project.
- Free plan: two active free projects per account (paused ones do not count);
  egress (5 GB) and edge function invocations (500,000) are shared across the
  organization, database size (500 MB) is per project. A free project with
  little activity can be paused after 7 days; the standby writes every minute
  and the nightly job reads it, and the watchdog would report a pause as a
  standby with no recent fetch.

## What is public

The project's publishable key can read the tables `fetch_log`,
`collector_state` and `prune_log`, the view `status_now`, and the functions
`pacific_day_start(date)` and `collector_health()`. Nothing is writable
except by the function.

Since migration 0016 (D2, December 10, 2026) the response bodies are closed
to it: `raw_response`, `static_gtfs_fetch` and `agency_alert_fetch`, the
views `raw_export` and `static_export`, and so the caller-run digests
`day_digest(date)` and `agency_alert_day_digest(date)`. The nightly job reads
them with a secret key, the repository secret `SUPABASE_SECRET_KEY`
(`pipeline/config.py` `SUPABASE_READ_KEY`); its first step,
`scripts/check_read_key.py`, says which key it read with and whether it saw
a raw row. A new secret key is made in Supabase (Project Settings, API Keys,
Secret keys) and stored under the same repository secret name.

## Outside alarm

Since migration 0015 (December 10, 2026) three checks on Healthchecks.io
(a free account kept for this project) email Davin when they stop hearing
from the database. The database pings each one only while it is healthy:

| Check | Job | Pings when | Set in Healthchecks.io |
|---|---|---|---|
| collector | `alarm-collector`, every 5 minutes | the last good vehiclePositions fetch is under 2 minutes old | period 5 minutes, grace 10 minutes |
| nightly | `alarm-nightly`, every hour at :45 | the live site's figures run through yesterday, Pacific (before 18:00 UTC, the day before is fine) | period 1 hour, grace 1 hour |
| watchdog | `alarm-watchdog-ask` (:05, :35) and `alarm-watchdog` (:08, :38) | GitHub lists a completed watchdog run under 90 minutes old | period 30 minutes, grace 1 hour |

The ping addresses are in Vault (`hc_collector_url`, `hc_nightly_url`,
`hc_watchdog_url`), not in the repository. Each ping posts a note that names
its check. The alarm also goes off when the database or its scheduler stops,
since then nothing pings.
