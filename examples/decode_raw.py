# Decode one day of raw feed responses: every bus position, exactly as
# Island Transit's feed sent it.
# Needs: pip install pandas pyarrow gtfs-realtime-bindings
import hashlib
import urllib.request

import pandas as pd
from google.transit import gtfs_realtime_pb2

BASE = "https://raw.githubusercontent.com/dfladagermccullugh-bot/Open-Island-Transit-Data/data"

# files.csv lists every larger file with its address and SHA-256.
# The raw file of a day holds one row for each time the collector asked the
# feed for data, with the response body exactly as received.
files = pd.read_csv(f"{BASE}/files.csv")
raw = files[files["table"] == "raw"].iloc[-1]
urllib.request.urlretrieve(raw["url"], raw["name"])
with open(raw["name"], "rb") as f:
    assert hashlib.sha256(f.read()).hexdigest() == raw["sha256"], "download is damaged"

responses = pd.read_parquet(raw["name"])
positions = responses[(responses["feed"] == "vehiclePositions") & responses["error_class"].isna()]
print(raw["service_date"], f"{len(responses):,} requests, {len(positions):,} vehicle answers")

# Each body is a GTFS-Realtime message. Decode the last answer of the day
# that had buses in it, and print each bus.
last = positions[positions["entity_count"] > 0].iloc[-1]
message = gtfs_realtime_pb2.FeedMessage()
message.ParseFromString(last["body"])
print("answer received at", last["responded_at"])
for entity in message.entity:
    v = entity.vehicle
    print(
        f"bus {v.vehicle.id}: route {v.trip.route_id}, trip {v.trip.trip_id}, "
        f"at {v.position.latitude:.5f}, {v.position.longitude:.5f}, "
        f"reported {pd.Timestamp(v.timestamp, unit='s', tz='UTC')}"
    )
