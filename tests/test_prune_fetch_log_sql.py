"""The collector deletes old fetch-log and rider-alert rows (collect/0.5.0,
migration 0014; plan of December 4, 2026, session 2, decision D1).

``prune_fetch_log`` deletes a Pacific day's ``fetch_log`` rows only when the
day is 7 days old, no stored response remains, and the count and first and
last fetch ids equal the manifest's. ``prune_agency_alerts`` deletes a day's
``agency_alert_fetch`` rows only when the day is 7 days old, its count and
digest equal the manifest's, and every other day that names one of its rows
(``same_as``) is archived. ``status_now.collecting_since`` stays the first
fetch after old rows are gone.

Runs against a throwaway Postgres named by ``OITD_PG``, like
``tests/test_prune_sql.py``; skipped when it is not set."""

from __future__ import annotations

import os
import subprocess
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

PG = os.environ.get("OITD_PG")
MIGRATIONS = Path(__file__).resolve().parents[1] / "supabase" / "migrations"
PACIFIC = ZoneInfo("America/Los_Angeles")

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")


def sql(text: str) -> str:
    out = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                         capture_output=True, text=True, check=True)  # fmt: skip
    return out.stdout.strip()


def refused(text: str) -> str:
    """The error message of a statement the database refuses."""
    out = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                         capture_output=True, text=True)  # fmt: skip
    assert out.returncode != 0, out.stdout
    return out.stderr


def apply(name: str) -> None:
    subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATIONS / name)],
                   check=True, capture_output=True)  # fmt: skip


def today() -> date:
    return datetime.fromisoformat(sql("select now()")).astimezone(PACIFIC).date()


def at(day: date, hour: int) -> str:
    """An instant on a Pacific day, as SQL text."""
    return f"'{datetime.combine(day, time(hour), PACIFIC).isoformat()}'"


FIRST = "2026-11-19 21:24:41.645996+00"


@pytest.fixture(scope="module", autouse=True)
def schema():
    sql("""
      drop view if exists public.status_now;
      drop table if exists public.raw_response, public.fetch_log, public.collector_state,
        public.prune_log, public.agency_alert_fetch cascade;
      do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
      end $$;
      create schema if not exists cron;
      create table if not exists cron.jobs (name text, schedule text, command text);
      create or replace function cron.schedule(p_name text, p_schedule text, p_command text)
        returns bigint language sql as
        $f$ insert into cron.jobs values (p_name, p_schedule, p_command); select 1::bigint $f$;
      create or replace function public.pacific_day_start(p_date date) returns timestamptz
        language sql immutable set search_path = '' as
        $f$ select (p_date::timestamp at time zone 'America/Los_Angeles') $f$;
      create table public.fetch_log (
        fetch_id bigint primary key, feed text, requested_at timestamptz, entity_count integer,
        newest_entity_ts timestamptz, latency_ms integer, http_status integer, error_class text,
        logged_at timestamptz not null);
      create table public.raw_response (fetch_id bigint primary key references public.fetch_log);
      create table public.collector_state (
        id integer primary key, dispatch_token_expires_at timestamptz, site_data_through date,
        site_built_at timestamptz, dispatch_token_status integer);
      insert into public.collector_state (id) values (1);
      create table public.prune_log (
        prune_id bigint generated always as identity primary key,
        ran_at timestamptz not null default clock_timestamp(), service_date date,
        files_confirmed integer, deleted bigint, static_cleared bigint, error text, note text,
        collector_version text not null);
    """)  # noqa: E501
    sql(f"insert into public.fetch_log (fetch_id, logged_at) values (1, '{FIRST}')")
    apply("0012_agency_alerts.sql")
    apply("0013_agency_alerts_archive.sql")
    apply("0014_prune_fetch_log.sql")
    yield
    # Other modules recreate fetch_log with fewer columns; the view would block them.
    sql("drop view if exists public.status_now")


def fill_fetch_log() -> tuple[date, date, date]:
    """Three days: ``old`` (10 days back, responses pruned), ``held`` (8 days
    back, one response still stored) and ``new`` (2 days back)."""
    t = today()
    old, held, new = t - timedelta(days=10), t - timedelta(days=8), t - timedelta(days=2)
    sql(f"""
      truncate public.raw_response, public.fetch_log;
      insert into public.fetch_log (fetch_id, logged_at) values
        (10, {at(old, 1)}), (11, {at(old, 12)}), (12, {at(old, 23)}),
        (20, {at(held, 6)}), (21, {at(held, 7)}),
        (30, {at(new, 6)});
      insert into public.raw_response values (21), (30);
    """)
    return old, held, new


def test_the_fetch_log_of_an_archived_week_old_day_is_deleted():
    old, held, new = fill_fetch_log()
    assert sql("select public.stored_fetch_log_days()") == f"{{{old},{held},{new}}}"
    assert sql(f"select public.prune_fetch_log('{old}', 3, 10, 12)") == "3"
    assert sql("select array_agg(fetch_id order by fetch_id) from public.fetch_log") == "{20,21,30}"
    # A second run finds nothing left and deletes nothing.
    assert sql(f"select public.prune_fetch_log('{old}', 3, 10, 12)") == "0"
    assert sql("select public.stored_fetch_log_days()") == f"{{{held},{new}}}"


def test_a_day_newer_than_seven_days_is_refused():
    _, _, new = fill_fetch_log()
    week = today() - timedelta(days=6)
    assert "newer than 7 days" in refused(f"select public.prune_fetch_log('{new}', 1, 30, 30)")
    assert "newer than 7 days" in refused(f"select public.prune_fetch_log('{week}', 0, 0, 0)")
    assert sql("select count(*) from public.fetch_log") == "6"


def test_a_day_with_stored_responses_is_refused():
    _, held, _ = fill_fetch_log()
    assert "stored responses remain" in refused(
        f"select public.prune_fetch_log('{held}', 2, 20, 21)"
    )
    assert sql("select count(*) from public.fetch_log") == "6"


@pytest.mark.parametrize("args", ["2, 10, 12", "3, 9, 12", "3, 10, 13", "4, 10, 12"])
def test_a_day_that_does_not_match_the_manifest_is_refused(args):
    old, _, _ = fill_fetch_log()
    assert "does not match" in refused(f"select public.prune_fetch_log('{old}', {args})")
    assert sql("select count(*) from public.fetch_log") == "6"


def test_collecting_since_stays_the_first_fetch():
    assert sql("select collecting_since from public.collector_state") == FIRST
    fill_fetch_log()  # the first fetch row is gone now
    assert sql("select distinct collecting_since from public.status_now") == FIRST


def test_a_prune_entry_records_its_kind():
    sql("truncate public.prune_log")
    sql("""select public.record_prune('[
      {"service_date": "2026-11-19", "deleted": 3935, "kind": "fetch_log", "collector_version": "collect/0.5.0"},
      {"service_date": "2026-11-30", "deleted": 2880, "collector_version": "collect/0.5.0"}]')""")  # noqa: E501
    assert sql("select kind || ':' || deleted from public.prune_log order by prune_id") == (
        "fetch_log:3935\nraw:2880"
    )
    assert "violates check constraint" in refused(
        """select public.record_prune('[{"kind": "other", "collector_version": "x"}]')"""
    )


def fill_alerts() -> tuple[date, date, date]:
    """Rider alerts on three days. ``old``: two fetches with bodies.
    ``mid``: one fetch with the same bytes as old's second (same_as), one
    with its own body. ``new``: one fetch with mid's bytes."""
    t = today()
    old, mid, new = t - timedelta(days=10), t - timedelta(days=9), t - timedelta(days=1)
    sql(f"""
      truncate public.agency_alert_fetch;
      insert into public.agency_alert_fetch
        (alert_fetch_id, source, url, sha256, collector_version, body_gz, same_as, logged_at)
      overriding system value values
        (1, 'simplifytransit', 'u', 'a', 'v', '\\x01', null, {at(old, 5)}),
        (2, 'simplifytransit', 'u', 'b', 'v', '\\x02', null, {at(old, 6)}),
        (3, 'simplifytransit', 'u', 'b', 'v', null, 2, {at(mid, 5)}),
        (4, 'simplifytransit', 'u', 'c', 'v', '\\x03', null, {at(mid, 6)}),
        (5, 'simplifytransit', 'u', 'c', 'v', null, 4, {at(new, 5)});
    """)
    return old, mid, new


def digest(day: date) -> tuple[str, str]:
    rows, dig = sql(
        f"select fetch_rows || '|' || digest from public.agency_alert_day_digest('{day}')"
    ).split("|")
    return rows, dig


def test_rider_alerts_of_an_archived_week_old_day_are_deleted():
    old, mid, new = fill_alerts()
    assert sql("select public.stored_agency_alert_days()") == f"{{{old},{mid},{new}}}"
    rows, dig = digest(old)
    deleted = sql(f"select public.prune_agency_alerts('{old}', {rows}, '{dig}', '{{{mid}}}')")
    assert deleted == "2"
    # The archived row that named a deleted one no longer points at it.
    assert sql("select coalesce(same_as::text, '-') from public.agency_alert_fetch "
               "where alert_fetch_id = 3") == "-"  # fmt: skip
    # Its own digest is unchanged: same_as is not part of it.
    assert sql(f"select digest from public.agency_alert_day_digest('{mid}')") == digest(mid)[1]
    assert sql(f"select public.prune_agency_alerts('{old}', {rows}, '{dig}', '{{}}')") == "0"


def test_rider_alerts_named_by_a_day_not_archived_yet_are_kept():
    old, mid, _ = fill_alerts()
    rows, dig = digest(old)
    message = refused(f"select public.prune_agency_alerts('{old}', {rows}, '{dig}', '{{}}')")
    assert f"{mid} names one of its rows" in message
    assert sql("select count(*) from public.agency_alert_fetch") == "5"


def test_rider_alerts_refused_when_new_or_not_matching():
    _, mid, new = fill_alerts()
    rows, dig = digest(new)
    assert "newer than 7 days" in refused(
        f"select public.prune_agency_alerts('{new}', {rows}, '{dig}', '{{}}')"
    )
    rows, dig = digest(mid)
    assert "does not match" in refused(
        f"select public.prune_agency_alerts('{mid}', {rows}, 'x{dig}', '{{{new}}}')"
    )
    assert "does not match" in refused(
        f"select public.prune_agency_alerts('{mid}', {int(rows) + 1}, '{dig}', '{{{new}}}')"
    )
    assert sql("select count(*) from public.agency_alert_fetch") == "5"
