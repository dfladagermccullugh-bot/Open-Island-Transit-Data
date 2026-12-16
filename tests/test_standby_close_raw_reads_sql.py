"""Standby migration 0004 (DUE-43, prepared in supabase/standby/pending/):
the standby's publishable key (``anon``) can no longer read raw bodies, while
the watchdog's tables stay open and a secret key still reads everything.

Runs against a throwaway Postgres named by ``OITD_PG``; skipped when it is
not set. The tables are cut down to the columns the views use."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

PG = os.environ.get("OITD_PG")
STANDBY = Path(__file__).resolve().parents[1] / "supabase" / "standby"
PENDING = STANDBY / "pending" / "0004_close_raw_reads.sql"
APPLIED = STANDBY / "migrations" / "0004_close_raw_reads.sql"
MIGRATION = APPLIED if APPLIED.exists() else PENDING

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")


def sql(text: str, role: str | None = None) -> subprocess.CompletedProcess[str]:
    if role:
        text = f"set role {role}; {text}"
    return subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                          capture_output=True, text=True)  # fmt: skip


@pytest.fixture(autouse=True)
def schema():
    # As standby migration 0001 made them.
    setup = """
      drop view if exists public.raw_export, public.status_now;
      drop table if exists public.raw_response, public.fetch_log, public.collector_state cascade;
      do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
      end $$;
      alter role service_role bypassrls;
      create table public.fetch_log (fetch_id bigint primary key, feed text);
      create table public.raw_response (fetch_id bigint primary key references public.fetch_log,
                                        body_gz bytea);
      create table public.collector_state (id int primary key);
      insert into public.fetch_log values (1, 'vehiclePositions');
      insert into public.raw_response values (1, 'x');
      insert into public.collector_state values (1);
      alter table public.fetch_log enable row level security;
      alter table public.raw_response enable row level security;
      alter table public.collector_state enable row level security;
      create policy "public read" on public.fetch_log for select to anon, authenticated using (true);
      create policy "public read" on public.raw_response for select to anon, authenticated using (true);
      create policy "public read" on public.collector_state for select to anon, authenticated using (true);
      grant select on public.fetch_log, public.raw_response, public.collector_state
        to anon, authenticated, service_role;
      create view public.raw_export with (security_invoker = true) as
        select f.*, encode(r.body_gz, 'base64') as body_gz_b64
        from public.fetch_log f join public.raw_response r using (fetch_id);
      create view public.status_now with (security_invoker = true) as
        select feed, count(*) as attempts from public.fetch_log group by feed;
      grant select on public.raw_export, public.status_now to anon, authenticated, service_role;
    """  # noqa: E501
    assert sql(setup).returncode == 0
    done = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATION)],
                          capture_output=True, text=True)  # fmt: skip
    assert done.returncode == 0, done.stderr
    yield
    sql("""drop view public.raw_export, public.status_now;
           drop table public.raw_response, public.fetch_log, public.collector_state cascade;""")


@pytest.mark.parametrize("name", ["raw_response", "raw_export"])
@pytest.mark.parametrize("role", ["anon", "authenticated"])
def test_the_public_roles_cannot_read_standby_raw_bodies(name, role):
    done = sql(f"select * from public.{name}", role)
    assert done.returncode != 0 and "permission denied" in done.stderr


@pytest.mark.parametrize("name", ["fetch_log", "collector_state", "status_now"])
def test_the_watchdog_tables_stay_open(name):
    assert sql(f"select count(*) from public.{name}", "anon").stdout.strip() == "1"


@pytest.mark.parametrize("name", ["raw_response", "raw_export"])
def test_a_secret_key_still_reads_them(name):
    assert sql(f"select count(*) from public.{name}", "service_role").stdout.strip() == "1"


def test_it_can_be_applied_twice():
    done = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATION)],
                          capture_output=True, text=True)  # fmt: skip
    assert done.returncode == 0, done.stderr


def test_pending_until_applied():
    """The file sits in pending/ until the standby project has it; never both."""
    assert PENDING.exists() != APPLIED.exists()
