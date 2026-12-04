// Run with: deno test --allow-read supabase/functions/collect/
import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { summariseFeed } from "./protobuf.ts";
import { scanZip } from "./zipscan.ts";
import {
  agencyAlertsFile,
  alertDaysToPrune,
  archivedAlertDays,
  daysToPrune,
  fetchLogDaysToPrune,
  type Manifest,
  pacificDate,
  sizeConfirmed,
  totalFromContentRange,
} from "./prune.ts";

const fixture = (name: string) =>
  Deno.readFileSync(new URL(`../../../tests/fixtures/${name}`, import.meta.url));

Deno.test("empty after-hours feed: header only", () => {
  const s = summariseFeed(fixture("empty_feed_20261118.pb"));
  assertEquals(s.entityCount, 0);
  assertEquals(s.headerTs, 1795071012);
  assertEquals(s.newestEntityTs, null);
});

Deno.test("synthetic feed: counts entities and finds the newest timestamp", () => {
  const s = summariseFeed(fixture("synthetic_feed.pb"));
  assertEquals(s.entityCount, 3);
  assertEquals(s.headerTs, 1795100000);
  // Two vehicles (…990, …996) and one trip update (…998).
  assertEquals(s.newestEntityTs, 1795099998);
});

Deno.test("an HTML error page is not a feed", () => {
  const html = new TextEncoder().encode("<html><body>502 Bad Gateway</body></html>");
  assertThrows(() => summariseFeed(html));
});

Deno.test("truncated message is rejected", () => {
  const full = fixture("synthetic_feed.pb");
  assertThrows(() => summariseFeed(full.subarray(0, full.length - 7)));
});

Deno.test("complete zip: directory present, all entries listed", () => {
  const z = scanZip(fixture("gtfs_complete.zip"));
  assertEquals(z.hasDirectory, true);
  assertEquals(z.files, [
    "agency.txt",
    "stops.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
    "calendar.txt",
  ]);
});

Deno.test("zip cut off before its directory: flagged, entries still listed", () => {
  const z = scanZip(fixture("gtfs_no_directory.zip"));
  assertEquals(z.hasDirectory, false);
  assertEquals(z.files, ["agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt"]);
});

Deno.test("real Island Transit vehicle positions (2026-11-19 07:35 PT)", () => {
  const s = summariseFeed(fixture("islandtransit_vehiclePositions_20261119T0731.pb"));
  assertEquals(s.entityCount, 20);
  // Newest vehicle timestamp is at or just before the header time.
  const lag = s.headerTs! - s.newestEntityTs!;
  assertEquals(lag >= 0 && lag < 60, true);
});

Deno.test("real Island Transit trip updates (2026-11-19 07:35 PT)", () => {
  const s = summariseFeed(fixture("islandtransit_tripUpdates_20261119T0731.pb"));
  assertEquals(s.entityCount > 20, true);
  assertEquals(s.newestEntityTs !== null, true);
});

const entry = (day: string, tag: string | null = "raw-2026-11") => ({
  service_date: day,
  raw_rows: 10,
  digest: "x",
  release_tag: tag ?? undefined,
  files: [{ name: `raw-${day}.parquet`, bytes: 1, sha256: "y" }],
});

Deno.test("pacificDate follows Pacific midnight, not UTC", () => {
  assertEquals(pacificDate(new Date("2026-11-20T07:59:59Z")), "2026-11-19");
  assertEquals(pacificDate(new Date("2026-11-20T08:00:00Z")), "2026-11-20");
  assertEquals(pacificDate(new Date("2027-07-01T06:59:59Z")), "2027-06-30"); // PDT
});

Deno.test("prune: only archived days at least 3 days old", () => {
  const manifest: Manifest = {
    days: {
      "2026-11-19": entry("2026-11-19"),
      "2026-11-20": entry("2026-11-20"),
      // 2026-11-21 was never archived
      "2026-11-22": entry("2026-11-22"),
      "2026-11-23": entry("2026-11-23"),
      "2026-11-24": entry("2026-11-24"),
    },
  };
  const now = new Date("2026-11-25T20:00:00Z"); // Nov 25, noon Pacific
  const stored = ["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"];
  assertEquals(daysToPrune(manifest, stored, now), ["2026-11-19", "2026-11-20", "2026-11-22"]);
  // Older days already pruned: only the days still stored are tried.
  assertEquals(daysToPrune(manifest, ["2026-11-22", "2026-11-23"], now), ["2026-11-22"]);
});

Deno.test("prune: nothing without stored data, a manifest entry, or a release tag", () => {
  const now = new Date("2026-11-25T20:00:00Z");
  assertEquals(daysToPrune({ days: {} }, ["2026-11-19"], now), []);
  assertEquals(daysToPrune({ days: { "2026-11-19": entry("2026-11-19") } }, null, now), []);
  assertEquals(daysToPrune({ days: { "2026-11-19": entry("2026-11-19") } }, [], now), []);
  assertEquals(
    daysToPrune({ days: { "2026-11-19": entry("2026-11-19", null) } }, ["2026-11-19"], now),
    [],
  );
});

Deno.test("prune: capped per run", () => {
  const days: Manifest["days"] = {};
  for (let d = 1; d <= 28; d++) {
    const day = `2026-10-${String(d).padStart(2, "0")}`;
    days[day] = entry(day, "raw-2026-10");
  }
  const stored = Object.keys(days).reverse(); // order does not matter
  const got = daysToPrune({ days }, stored, new Date("2026-11-25T20:00:00Z"));
  assertEquals(got.length, 14);
  assertEquals(got[0], "2026-10-01");
});

Deno.test("prune: a day that can never be pruned does not starve later days", () => {
  // collect/0.3.1. October 1 stays stored (its archive never matches), and
  // October 2 to 15 were pruned already. Before, the scan started at October 1
  // and the cap of 14 was filled by October 1 to 14, so October 16 on were
  // never tried again and the database would fill up.
  const days: Manifest["days"] = {};
  for (let d = 1; d <= 28; d++) {
    const day = `2026-10-${String(d).padStart(2, "0")}`;
    days[day] = entry(day, "raw-2026-10");
  }
  const stored = ["2026-10-01", "2026-10-16", "2026-10-17", "2026-10-16"];
  const got = daysToPrune({ days }, stored, new Date("2026-11-25T20:00:00Z"));
  assertEquals(got, ["2026-10-01", "2026-10-16", "2026-10-17"]);
});

Deno.test("content-range total is read; other forms give null", () => {
  assertEquals(totalFromContentRange("bytes 0-0/1158375"), 1158375);
  assertEquals(totalFromContentRange("bytes 0-0/*"), null);
  assertEquals(totalFromContentRange(null), null);
  assertEquals(totalFromContentRange("1158375"), null);
});

Deno.test("a file is confirmed only by a 206 stating the recorded size", () => {
  assertEquals(sizeConfirmed(206, "bytes 0-0/1158375", 1158375), true);
  assertEquals(sizeConfirmed(206, "bytes 0-0/1158374", 1158375), false);
  assertEquals(sizeConfirmed(200, null, 1158375), false); // no size stated
  assertEquals(sizeConfirmed(401, null, 1158375), false);
  assertEquals(sizeConfirmed(404, "bytes 0-0/1158375", 1158375), false);
});

// collect/0.5.0 (migration 0014): the fetch log and rider alerts after 7 days.
const logEntry = (day: string, alerts: string | null = "ok") => ({
  ...entry(day),
  fetch_rows: 3,
  first_fetch_id: 10,
  last_fetch_id: 12,
  files: [
    { name: `raw-${day}.parquet`, bytes: 1, sha256: "y" },
    { name: `fetch-log-${day}.csv`, bytes: 2, sha256: "z" },
    ...(alerts ? [{ name: `raw-agency-alerts-${day}.parquet`, bytes: 3, sha256: "w" }] : []),
  ],
  ...(alerts
    ? {
      agency_alerts: {
        status: alerts,
        fetch_rows: 4,
        digest: "d",
        files: [`raw-agency-alerts-${day}.parquet`],
      },
    }
    : {}),
});

Deno.test("fetch log: only archived days at least 7 days old", () => {
  const manifest: Manifest = { days: {} };
  for (const d of ["2026-11-19", "2026-11-20", "2026-11-22", "2026-11-25"]) {
    manifest.days[d] = logEntry(d);
  }
  const now = new Date("2026-11-28T20:00:00Z"); // Nov 28, noon Pacific: up to Nov 21
  const stored = [
    "2026-11-19",
    "2026-11-20",
    "2026-11-21",
    "2026-11-22",
    "2026-11-25",
  ];
  assertEquals(fetchLogDaysToPrune(manifest, stored, now), [
    "2026-11-19",
    "2026-11-20",
  ]);
  // Stored responses still go after 3 days.
  assertEquals(daysToPrune(manifest, stored, now), [
    "2026-11-19",
    "2026-11-20",
    "2026-11-22",
    "2026-11-25",
  ]);
});

Deno.test("fetch log: a day without its file or counts is not tried", () => {
  const now = new Date("2026-11-28T20:00:00Z");
  const noFile = {
    ...logEntry("2026-11-19"),
    files: [{ name: "raw-2026-11-19.parquet", bytes: 1, sha256: "y" }],
  };
  const noIds = { ...logEntry("2026-11-20"), first_fetch_id: null };
  const manifest: Manifest = {
    days: { "2026-11-19": noFile, "2026-11-20": noIds },
  };
  assertEquals(
    fetchLogDaysToPrune(manifest, ["2026-11-19", "2026-11-20"], now),
    [],
  );
});

Deno.test("rider alerts: only days whose block reads ok and whose file is listed", () => {
  const manifest: Manifest = {
    days: {
      "2026-12-03": logEntry("2026-12-03"),
      "2026-12-04": logEntry("2026-12-04", "unavailable"),
      "2026-12-05": logEntry("2026-12-05", null),
      "2026-12-06": logEntry("2026-12-06"),
      "2026-12-12": logEntry("2026-12-12"),
    },
  };
  const now = new Date("2026-12-13T20:00:00Z"); // up to Dec 6
  const stored = [
    "2026-12-03",
    "2026-12-04",
    "2026-12-05",
    "2026-12-06",
    "2026-12-12",
  ];
  assertEquals(alertDaysToPrune(manifest, stored, now), [
    "2026-12-03",
    "2026-12-06",
  ]);
  assertEquals(archivedAlertDays(manifest), [
    "2026-12-03",
    "2026-12-06",
    "2026-12-12",
  ]);
  assertEquals(
    agencyAlertsFile("2026-12-03", manifest.days["2026-12-03"])?.bytes,
    3,
  );
  assertEquals(
    agencyAlertsFile("2026-12-04", manifest.days["2026-12-04"]),
    undefined,
  );
});
