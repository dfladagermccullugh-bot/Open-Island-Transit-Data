"""The outside alarm (migration 0015): each check pings Healthchecks.io only
while things are healthy, and never without its address in Vault.

Runs against a throwaway Postgres named by ``OITD_PG``; skipped when it is
not set. ``net``, ``vault`` and ``cron`` are stand-ins that record what the
functions would send."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

PG = os.environ.get("OITD_PG")
MIGRATIONS = Path(__file__).resolve().parents[1] / "supabase" / "migrations"
MIGRATION = MIGRATIONS / "0015_outside_alarm.sql"

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")


def sql(text: str) -> str:
    out = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                         capture_output=True, text=True, check=True)  # fmt: skip
    return out.stdout.strip()


@pytest.fixture(autouse=True)
def schema():
    sql("""
      drop schema if exists net cascade; drop schema if exists vault cascade;
      drop schema if exists cron cascade;
      drop table if exists public.fetch_log, public.collector_state cascade;
      do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      end $$;
      create schema net; create schema vault; create schema cron;
      create table net.sent (id bigserial primary key, method text, url text, body jsonb, headers jsonb);
      create table net._http_response (id bigint, status_code int, content text, headers jsonb);
      create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
          headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint
        language sql as $f$ insert into net.sent (method, url, body, headers)
                            values ('POST', url, body, headers) returning id $f$;
      create function net.http_get(url text, params jsonb default '{}', headers jsonb default '{}',
          timeout_milliseconds int default 5000) returns bigint
        language sql as $f$ insert into net.sent (method, url, headers)
                            values ('GET', url, headers) returning id $f$;
      create table vault.decrypted_secrets (name text, decrypted_secret text);
      create table cron.jobs (name text, schedule text, command text);
      create function cron.schedule(name text, schedule text, command text) returns bigint
        language sql as $f$ insert into cron.jobs values (name, schedule, command); select 1::bigint $f$;
      create table public.fetch_log (fetch_id bigserial, feed text, requested_at timestamptz,
          logged_at timestamptz, http_status int, error_class text);
      create table public.collector_state (id int primary key, site_data_through date);
      insert into public.collector_state (id) values (1);
      insert into vault.decrypted_secrets values
        ('hc_collector_url', 'https://hc.test/collector'), ('hc_nightly_url', 'https://hc.test/nightly'),
        ('hc_watchdog_url', 'https://hc.test/watchdog'), ('github_dispatch_token', 'tok');
    """)  # noqa: E501
    subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATION)], check=True,
                   capture_output=True)  # fmt: skip
    yield
    # The other SQL tests share the database: leave nothing behind.
    sql("""
      drop schema net cascade; drop schema vault cascade; drop schema cron cascade;
      drop table public.fetch_log, public.collector_state cascade;
    """)


def sent(url: str) -> int:
    return int(sql(f"select count(*) from net.sent where url = '{url}'"))


def fetch(age_s: int, status: int = 200, error: str | None = None, feed: str = "vehiclePositions"):
    err = "null" if error is None else f"'{error}'"
    at = f"now() - interval '{age_s} seconds'"
    sql(f"insert into public.fetch_log (feed, requested_at, logged_at, http_status, error_class) "
        f"values ('{feed}', {at}, {at}, {status}, {err})")  # fmt: skip


def test_the_collector_check_pings_only_after_a_recent_good_fetch():
    assert sql("select public.ping_collector()") == ""
    fetch(30, status=500)
    fetch(40, error="timeout")
    fetch(10, feed="tripUpdates")
    fetch(300)
    assert sql("select public.ping_collector()") == ""
    assert sent("https://hc.test/collector") == 0
    fetch(25)
    assert sql("select public.ping_collector()") == "last good vehiclePositions fetch 25 s ago"
    assert sent("https://hc.test/collector") == 1
    body = json.loads(sql("select body from net.sent order by id desc limit 1"))
    assert body == {"check": "collector", "note": "last good vehiclePositions fetch 25 s ago"}


@pytest.mark.parametrize(
    ("now", "through", "pings"),
    [
        # 2026-12-10 06:00 UTC is still December 9 in Pacific time.
        ("2026-12-10 06:00+00", "2026-12-08", True),
        ("2026-12-10 06:00+00", "2026-12-07", True),
        ("2026-12-10 06:00+00", "2026-12-06", False),
        # From 08:00 UTC it is December 10 in Pacific time; the nightly job
        # has until 18:00 UTC to bring the site to December 9.
        ("2026-12-10 09:00+00", "2026-12-08", True),
        ("2026-12-10 17:59+00", "2026-12-08", True),
        ("2026-12-10 18:00+00", "2026-12-08", False),
        ("2026-12-10 18:00+00", "2026-12-09", True),
        ("2026-12-10 18:00+00", None, False),
    ],
)
def test_the_nightly_check_allows_the_morning_for_the_nightly_job(now, through, pings):
    value = "null" if through is None else f"'{through}'"
    sql(f"update public.collector_state set site_data_through = {value}")
    note = sql(f"select public.alarm_nightly_note('{now}')")
    assert bool(note) == pings


def test_the_watchdog_check_reads_githubs_reply_and_pings_while_the_last_run_is_recent():
    assert sql("select public.ping_watchdog()") == ""  # nothing asked yet
    rid = sql("select public.request_watchdog_runs()")
    get = sql(f"select url, headers ->> 'Authorization' from net.sent where id = {rid}")
    assert "actions/workflows/watchdog.yml/runs?status=completed" in get
    assert get.endswith("Bearer tok")
    assert sql("select public.ping_watchdog()") == ""  # no reply yet: nothing changes
    reply = json.dumps({"workflow_runs": [{"updated_at": "{t}"}]})
    sql(f"insert into net._http_response values ({rid}, 200, "
        f"replace('{reply}', '{{t}}', (now() - interval '20 minutes')::text), null)")  # fmt: skip
    assert sql("select public.ping_watchdog()") == "last completed watchdog run 20 min ago"
    assert sent("https://hc.test/watchdog") == 1
    # A refused request keeps the time it had; an old run stops the pings.
    rid = sql("select public.request_watchdog_runs()")
    sql(f"insert into net._http_response values ({rid}, 401, 'no', null)")
    assert sql("select public.ping_watchdog()") == "last completed watchdog run 20 min ago"
    sql("update public.collector_state set watchdog_last_run_at = now() - interval '91 minutes'")
    assert sql("select public.ping_watchdog()") == ""
    assert sent("https://hc.test/watchdog") == 2


def test_without_an_address_nothing_is_sent():
    sql("delete from vault.decrypted_secrets where name = 'hc_collector_url'")
    fetch(5)
    assert sql("select public.ping_collector()") != ""
    assert int(sql("select count(*) from net.sent")) == 0


def test_the_jobs_are_scheduled_and_the_functions_are_closed_to_the_public():
    jobs = dict(x.split("|") for x in sql("select name, schedule from cron.jobs").splitlines())
    assert jobs == {
        "alarm-collector": "*/5 * * * *",
        "alarm-nightly": "45 * * * *",
        "alarm-watchdog-ask": "5,35 * * * *",
        "alarm-watchdog": "8,38 * * * *",
    }
    for fn in ("hc_ping(text, text)", "ping_collector()", "ping_nightly()", "ping_watchdog()",
               "request_watchdog_runs()"):  # fmt: skip
        assert sql(f"select has_function_privilege('anon', 'public.{fn}', 'execute')") == "f"
