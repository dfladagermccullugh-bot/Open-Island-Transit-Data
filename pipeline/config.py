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

# The standby collector (plan of 2026-11-28, D3): a second free Supabase
# project in another region that polls the same two feeds once a minute.
# pipeline/archive/standby.py keeps its responses only for minutes the main
# collector missed. Its first tick was 2026-11-28 20:26:01 UTC.
STANDBY_URL = os.environ.get("STANDBY_URL", "https://nfcamqcdtblfwsnfzjje.supabase.co")
STANDBY_PUBLISHABLE_KEY = os.environ.get(
    "STANDBY_PUBLISHABLE_KEY", "sb_publishable_EyO0w7zAvdQibzwecPH3XA_b5Uvmpw_"
)
STANDBY_PROJECT = "nfcamqcdtblfwsnfzjje"

REPO = "dfladagermccullugh-bot/Open-Island-Transit-Data"
PACIFIC = ZoneInfo("America/Los_Angeles")
USER_AGENT = f"OpenIslandTransitData/0.1 (+https://github.com/{REPO})"

# First scheduler tick of the collector (docs/decisions.md). Uptime is
# measured from here on the first day.
COLLECTION_START = datetime(2026, 11, 19, 21, 24, 40, tzinfo=UTC)
