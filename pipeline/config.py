"""Public configuration. Nothing here is secret.

The publishable key only allows reading the collector's public tables and
views; see docs/collector-setup.md.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://ekczqlmunyumtgtthppb.supabase.co")
SUPABASE_PUBLISHABLE_KEY = os.environ.get(
    "SUPABASE_PUBLISHABLE_KEY", "sb_publishable_AWlvBYVrlTz7dEaf7RwwzA_5zRN3af-"
)
# The raw bodies (raw_response, raw_export, the schedule zips and the rider
# alerts) are not open to the publishable key since migration 0016 (D2, plan
# of December 10, 2026): one reader could page through them and use up the
# free plan's monthly transfer. The nightly job reads them with a secret key
# from the repository secret SUPABASE_SECRET_KEY. Elsewhere (a local
# rehearsal, the watchdog) the publishable key is used, which still reads
# fetch_log, status_now and collector_health(); the digests (day_digest,
# agency_alert_day_digest) run as their caller and answer only the secret key.
SUPABASE_READ_KEY = os.environ.get("SUPABASE_SECRET_KEY") or SUPABASE_PUBLISHABLE_KEY

# The standby collector (plan of 2026-11-28, D3): a second free Supabase
# project in another region that polls the same two feeds once a minute.
# pipeline/archive/standby.py keeps its responses only for minutes the main
# collector missed. Its first tick was 2026-11-28 20:26:01 UTC.
STANDBY_URL = os.environ.get("STANDBY_URL", "https://nfcamqcdtblfwsnfzjje.supabase.co")
STANDBY_PUBLISHABLE_KEY = os.environ.get(
    "STANDBY_PUBLISHABLE_KEY", "sb_publishable_EyO0w7zAvdQibzwecPH3XA_b5Uvmpw_"
)
STANDBY_PROJECT = "nfcamqcdtblfwsnfzjje"
# DUE-43: the standby's raw bodies are to be closed to its publishable key,
# as D2 closed the main collector's. The nightly job then reads them with a
# secret key of the standby project, repository secret STANDBY_SECRET_KEY.
# Until that secret exists (Davin makes the key) the publishable key is used,
# which still reads them: supabase/standby/pending/0004_close_raw_reads.sql
# is applied only after the nightly job has read with the secret key.
STANDBY_READ_KEY = os.environ.get("STANDBY_SECRET_KEY") or STANDBY_PUBLISHABLE_KEY

REPO = "dfladagermccullugh-bot/Open-Island-Transit-Data"
# The archive's concept DOI on Zenodo: it always points to the newest version
# (pipeline/zenodo.py; first version published December 13, 2026).
CONCEPT_DOI = "10.5281/zenodo.25140926"
PACIFIC = ZoneInfo("America/Los_Angeles")
USER_AGENT = f"OpenIslandTransitData/0.1 (+https://github.com/{REPO})"

# First scheduler tick of the collector (docs/decisions.md). Uptime is
# measured from here on the first day.
COLLECTION_START = datetime(2026, 11, 19, 21, 24, 40, tzinfo=UTC)
