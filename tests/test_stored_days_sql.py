"""The prune jobs list the days still stored (collect/0.3.1 and
standby-prune/0.1.1): ``stored_raw_days`` (main migration 0009) and
``standby_stored_days`` (standby migration 0002) return each Pacific date
that still has rows, once, in order. Before, both jobs scanned from the oldest
stored day, so one day that could never be pruned starved every later day.

Runs against a throwaway Postgres named by ``OITD_PG``, like
``tests/test_prune_sql.py``; skipped when it is not set."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

PG = os.environ.get("OITD_PG")
ROOT = Path(__file__).resolve().parents[1] / "supabase"
MAIN = ROOT / "migrations" / "0009_prune_stored_days.sql"
STANDBY = ROOT / "standby" / "migrations" / "0002_standby_stored_days.sql"
# DUE-45: standby migration 0003 drops the function 0002 replaced.
DROP_OLDEST = ROOT / "standby" / "migrations" / "0003_drop_standby_oldest_day.sql"

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")


def sql(text: str) -> str:
    out = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                         capture_output=True, text=True, check=True)  # fmt: skip
    return out.stdout.strip()


def apply(path: Path) -> None:
    subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(path)], check=True,
                   capture_output=True)  # fmt: skip


@pytest.fixture(scope="module", autouse=True)
def schema():
    sql("""
      drop table if exists public.raw_response;
      drop table if exists public.fetch_log;
      do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
      end $$;
      create table public.fetch_log (fetch_id bigint primary key, logged_at timestamptz not null);
      create table public.raw_response (fetch_id bigint primary key references public.fetch_log);
    """)  # noqa: E501
    # standby_oldest_day() as standby migration 0001 made it.
    sql("""
      create or replace function public.standby_oldest_day() returns date language sql stable
        set search_path = '' as $f$
        select (min(logged_at) at time zone 'America/Los_Angeles')::date from public.fetch_log $f$;
      grant execute on function public.standby_oldest_day() to anon, authenticated, service_role;
    """)
    apply(MAIN)
    apply(STANDBY)
    apply(DROP_OLDEST)


def test_days_still_stored_are_listed_once_by_pacific_date():
    # 07:30 UTC on December 2 is still December 1 in Pacific time (PST, UTC-8).
    sql("""
      truncate public.raw_response, public.fetch_log;
      insert into public.fetch_log values
        (1, '2026-11-20 18:00Z'), (2, '2026-11-20 19:00Z'), (3, '2026-11-25 18:00Z'),
        (4, '2026-12-02 07:30Z'), (5, '2026-12-02 08:30Z');
      insert into public.raw_response values (1), (2), (4), (5);
    """)
    # Day 2026-11-25 was pruned: its log row stays, its response is gone.
    assert sql("select public.stored_raw_days()") == "{2026-11-20,2026-12-01,2026-12-02}"
    # The standby deletes log rows too, so it lists every day with log rows.
    assert (
        sql("select public.standby_stored_days()")
        == "{2026-11-20,2026-11-25,2026-12-01,2026-12-02}"
    )


def test_nothing_stored_gives_an_empty_list():
    sql("truncate public.raw_response, public.fetch_log")
    assert sql("select public.stored_raw_days()") == "{}"
    assert sql("select public.standby_stored_days()") == "{}"


def test_the_replaced_standby_oldest_day_is_gone():
    """DUE-45: no caller is left, and the anon role could run it."""
    assert sql("select to_regprocedure('public.standby_oldest_day()') is null") == "t"
    assert sql("select to_regprocedure('public.standby_stored_days()') is not null") == "t"


def test_dropping_it_twice_is_harmless():
    apply(DROP_OLDEST)
