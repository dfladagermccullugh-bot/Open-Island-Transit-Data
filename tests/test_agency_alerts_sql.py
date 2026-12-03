"""Island Transit's own rider alerts (collect/0.4.0, migration 0012):
``record_agency_alert`` logs every fetch and keeps the response bytes only
when they differ from the last bytes kept for the same source; a fetch whose
bytes were not kept names the fetch that holds them (``same_as``).

Runs against a throwaway Postgres named by ``OITD_PG``, like
``tests/test_prune_sql.py``; skipped when it is not set."""

from __future__ import annotations

import base64
import gzip
import hashlib
import json
import os
import subprocess
from pathlib import Path

import pytest

PG = os.environ.get("OITD_PG")
MIGRATIONS = Path(__file__).resolve().parents[1] / "supabase" / "migrations"
MIGRATION = MIGRATIONS / "0012_agency_alerts.sql"

pytestmark = pytest.mark.skipif(not PG, reason="no Postgres (set OITD_PG)")


def sql(text: str) -> str:
    out = subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", text],
                         capture_output=True, text=True, check=True)  # fmt: skip
    return out.stdout.strip()


@pytest.fixture(scope="module", autouse=True)
def schema():
    # cron.schedule is a stub here: the job itself is not under test.
    sql("""
      drop table if exists public.agency_alert_fetch;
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
    """)  # noqa: E501
    subprocess.run(["psql", PG, "-v", "ON_ERROR_STOP=1", "-q", "-f", str(MIGRATION)], check=True,
                   capture_output=True)  # fmt: skip


def record(body: bytes | None, source: str = "simplifytransit", status: int | None = 200) -> int:
    row: dict[str, object] = {
        "source": source,
        "url": "https://cdn.simplifytransit.com/islandtransit/alerts/service-alerts.pb",
        "requested_at": "2026-12-03T23:00:00Z",
        "http_status": status,
        "collector_version": "collect/0.4.0",
        "error_class": None if body is not None else "timeout",
    }
    if body is not None:
        row["bytes"] = len(body)
        row["sha256"] = hashlib.sha256(body).hexdigest()
        row["body_gz_b64"] = base64.b64encode(gzip.compress(body)).decode()
    text = json.dumps(row).replace("'", "''")
    return int(sql(f"select public.record_agency_alert('{text}'::jsonb)"))


def stored(fetch_id: int) -> tuple[bool, str]:
    out = sql(
        "select body_gz is not null, coalesce(same_as::text, '') "
        f"from public.agency_alert_fetch where alert_fetch_id = {fetch_id}"
    )
    kept, same = out.split("|")
    return kept == "t", same


def test_body_kept_only_when_it_changes():
    sql("truncate public.agency_alert_fetch restart identity")
    a1 = record(b"alerts A")
    a2 = record(b"alerts A")
    b1 = record(b"alerts B")
    a3 = record(b"alerts A")
    assert stored(a1) == (True, "")
    assert stored(a2) == (False, str(a1))
    assert stored(b1) == (True, "")
    # Back to A after B: the last body kept is B's, so A is kept again.
    assert stored(a3) == (True, "")


def test_a_failed_fetch_is_logged_without_a_body():
    sql("truncate public.agency_alert_fetch restart identity")
    first = record(b"alerts A")
    failed = record(None, status=None)
    after = record(b"alerts A")
    assert stored(failed) == (False, "")
    # A failure in between does not break the chain to the last body kept.
    assert stored(after) == (False, str(first))
    assert sql("select count(*) from public.agency_alert_fetch") == "3"


def test_the_kept_bytes_are_the_response():
    sql("truncate public.agency_alert_fetch restart identity")
    body = b"\x0a\x03\x32\x2e\x30 any bytes"
    fetch_id = record(body)
    out = sql(
        "select encode(body_gz, 'base64') from public.agency_alert_fetch "
        f"where alert_fetch_id = {fetch_id}"
    )
    assert gzip.decompress(base64.b64decode(out.replace("\n", ""))) == body


def test_only_the_collector_may_write():
    out = sql(
        "select has_function_privilege('anon', 'public.record_agency_alert(jsonb)', 'execute'),"
        " has_function_privilege('service_role', 'public.record_agency_alert(jsonb)', 'execute')"
    )
    assert out == "f|t"


def test_scheduled_every_five_minutes():
    out = sql("select schedule, command from cron.jobs where name = 'collect-agency-alerts'")
    assert out.startswith("*/5 * * * *|")
    assert "collector_tick('agency_alerts', array['simplifytransit'])" in out
