"""Migration 0016 (D2): the publishable key's role (``anon``) can no longer
read raw bodies, schedule zips or rider-alert bodies, while the tables the
site and the watchdog read stay open and a secret key still reads
everything.

Runs against a throwaway Postgres named by ``OITD_PG``; skipped when it is
not set. The tables are cut down to the columns the views use."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

PG = os.environ.get("OITD_PG")
MIGRATION = (
    Path(__file__).resolve().parents[1] / "supabase" / "migrations" / "0016_close_raw_reads.sql"
)

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")

TABLES = ("raw_response", "static_gtfs_fetch", "agency_alert_fetch", "fetch_log")
STATIC_COLUMNS = (
    "static_fetch_id bigint, source text, url text, requested_at timestamptz, "
    "responded_at timestamptz, latency_ms int, http_status int, bytes int, sha256 text, "
    "zip_has_directory boolean, files jsonb, error_class text, error_msg text, "
    "collector_version text, body bytea, logged_at timestamptz"
)


def sql(text: str, role: str | None = None) -> subprocess.CompletedProcess[str]:
    if role:
        text = f"set role {role}; {text}"
    return subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                          capture_output=True, text=True)  # fmt: skip


@pytest.fixture(autouse=True)
def schema():
    setup = """
      drop view if exists public.raw_export, public.static_export;
      drop table if exists public.raw_response, public.static_gtfs_fetch,
        public.agency_alert_fetch, public.fetch_log cascade;
      drop function if exists public.alarm_watchdog_note(timestamptz, timestamptz);
      do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
      end $$;
      alter role service_role bypassrls;  -- as in Supabase: the secret key's role
      create function public.alarm_watchdog_note(p_last timestamptz, p_now timestamptz default now())
        returns text language sql immutable as $f$ select null::text $f$;
    """  # noqa: E501
    for t in TABLES:
        columns = STATIC_COLUMNS if t == "static_gtfs_fetch" else "id bigint, body bytea"
        setup += f"""
          create table public.{t} ({columns});
          insert into public.{t} (body) values ('x');
          alter table public.{t} enable row level security;
          create policy "public read" on public.{t} for select to anon, authenticated using (true);
          grant select on public.{t} to anon, authenticated, service_role;
        """
    setup += """
      create view public.raw_export with (security_invoker = true) as
        select id, body from public.raw_response;
      create view public.static_export with (security_invoker = true) as
        select static_fetch_id, body from public.static_gtfs_fetch;
      grant select on public.raw_export, public.static_export to anon, authenticated, service_role;
    """
    assert sql(setup).returncode == 0
    done = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATION)],
                          capture_output=True, text=True)  # fmt: skip
    assert done.returncode == 0, done.stderr
    yield
    sql("""drop view public.raw_export, public.static_export;
           drop table public.raw_response, public.static_gtfs_fetch, public.agency_alert_fetch,
             public.fetch_log cascade;
           drop function public.alarm_watchdog_note(timestamptz, timestamptz);""")


@pytest.mark.parametrize(
    "name",
    ["raw_response", "raw_export", "static_gtfs_fetch", "static_export", "agency_alert_fetch"],
)
@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_the_public_roles_cannot_read_raw_bodies(name, role):
    done = sql(f"select body from public.{name}", role)
    assert done.returncode != 0 and "permission denied" in done.stderr


def test_the_fetch_log_stays_open():
    assert sql("select count(*) from public.fetch_log", "anon").stdout.strip() == "1"


def test_the_watchdog_still_reads_the_schedule_downloads_without_their_zips():
    assert sql("select source, http_status from public.static_gtfs_fetch", "anon").returncode == 0
    done = sql("select body from public.static_gtfs_fetch", "anon")
    assert done.returncode != 0 and "permission denied" in done.stderr


@pytest.mark.parametrize("name", ["raw_response", "raw_export", "agency_alert_fetch"])
def test_a_secret_key_still_reads_them(name):
    assert sql(f"select count(*) from public.{name}", "service_role").stdout.strip() == "1"


def test_the_alarm_helper_is_closed():
    done = sql("select public.alarm_watchdog_note(now())", "anon")
    assert done.returncode != 0 and "permission denied" in done.stderr
