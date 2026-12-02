"""The collector's SQL prune rule for schedule zips (bug 10 of
docs/property-tests.md): ``prune_static`` clears a zip's body only once the
Pacific date it was logged on is at least 3 days before today, and only when
its hash is the one the archive confirmed (migration 0006).

Runs against a throwaway Postgres named by ``OITD_PG`` (libpq keywords for
psql, for example ``host=/tmp/pg port=5432 user=postgres``); skipped when it
is not set. The CI job ``sql`` starts one."""

from __future__ import annotations

import os
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

PG = os.environ.get("OITD_PG")
MIGRATION = (
    Path(__file__).resolve().parents[1] / "supabase" / "migrations" / "0006_prune_static_by_day.sql"
)
PACIFIC = ZoneInfo("America/Los_Angeles")

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")


def sql(text: str) -> str:
    out = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                         capture_output=True, text=True, check=True)  # fmt: skip
    return out.stdout.strip()


@pytest.fixture(scope="module", autouse=True)
def schema():
    sql("""
      drop table if exists public.static_gtfs_fetch;
      do $$ begin
        if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
        if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
      end $$;
      create table public.static_gtfs_fetch (
        static_fetch_id bigint primary key, sha256 text not null, body bytea, logged_at timestamptz not null);
    """)  # noqa: E501
    subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATION)], check=True,
                   capture_output=True)  # fmt: skip


@settings(max_examples=25)
@given(st.lists(st.tuples(st.integers(0, 24 * 8), st.booleans()), min_size=1, max_size=12))
def test_a_zip_is_cleared_only_three_pacific_days_on_and_only_with_its_hash(rows):
    now = datetime.fromisoformat(sql("select now()"))
    today = now.astimezone(PACIFIC).date()
    values, ids, shas, want = [], [], [], set()
    for i, (hours, same) in enumerate(rows, start=1):
        logged = now - timedelta(hours=hours)
        values.append(f"({i}, 'h{i}', 'x'::bytea, '{logged.isoformat()}')")
        ids.append(str(i))
        shas.append(f"'h{i}'" if same else f"'other{i}'")
        if same and logged.astimezone(PACIFIC).date() <= today - timedelta(days=3):
            want.add(i)
    sql(
        "truncate public.static_gtfs_fetch; insert into public.static_gtfs_fetch values "
        + ",".join(values)
    )
    id_list, sha_list = ",".join(ids), ",".join(shas)
    call = f"select public.prune_static(array[{id_list}]::bigint[], array[{sha_list}]::text[])"
    cleared = int(sql(call))
    got = {
        int(x)
        for x in sql(
            "select static_fetch_id from public.static_gtfs_fetch where body is null"
        ).split()
        if x
    }
    assert got == want and cleared == len(want)


def test_ids_and_hashes_of_different_lengths_are_refused():
    with pytest.raises(subprocess.CalledProcessError):
        sql("select public.prune_static(array[1,2]::bigint[], array['a']::text[])")
