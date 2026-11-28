// Run with: deno test --allow-read supabase/functions/standby-prune/
import { assertEquals } from "jsr:@std/assert@1";
import { daysToPrune, type Manifest, sizeConfirmed } from "./logic.ts";

const file = (name: string) => ({ name, bytes: 10, sha256: "x" });
const now = new Date("2026-12-10T20:00:00Z"); // Pacific 2026-12-10; last day 2026-12-07

function manifest(): Manifest {
  return {
    days: {
      "2026-12-05": {
        release_tag: "raw-2026-12",
        files: [file("raw-2026-12-05.parquet"), file("standby-fetch-log-2026-12-05.csv")],
        standby: {
          status: "ok",
          fetch_rows: 2880,
          digest: "abc",
          files: ["standby-fetch-log-2026-12-05.csv"],
        },
      },
      "2026-12-06": {
        release_tag: "raw-2026-12",
        files: [file("raw-2026-12-06.parquet")],
        standby: { status: "unavailable" },
      },
      "2026-12-07": {
        release_tag: "raw-2026-12",
        files: [file("raw-2026-12-07.parquet")],
        standby: { status: "ok", fetch_rows: 1, digest: "d", files: ["standby-2026-12-07.parquet"] },
      },
      "2026-12-08": {
        release_tag: "raw-2026-12",
        files: [file("raw-2026-12-08.parquet"), file("standby-fetch-log-2026-12-08.csv")],
        standby: { status: "ok", fetch_rows: 1, digest: "d", files: ["standby-fetch-log-2026-12-08.csv"] },
      },
    },
  };
}

Deno.test("only archived, confirmed-in-the-list days older than 3 days are planned", () => {
  const { plans, kept } = daysToPrune(manifest(), "2026-12-04", now);
  assertEquals(plans.map((p) => p.day), ["2026-12-05"]);
  assertEquals(plans[0].files.map((f) => f.name), ["standby-fetch-log-2026-12-05.csv"]);
  assertEquals(plans[0].fetchRows, 2880);
  // 04: not in the manifest; 06: standby unavailable; 07: names a file the day lacks.
  assertEquals(kept, ["2026-12-04", "2026-12-06", "2026-12-07"]);
});

Deno.test("nothing stored, nothing planned", () => {
  assertEquals(daysToPrune(manifest(), null, now), { plans: [], kept: [] });
});

Deno.test("a size is confirmed only by a 206 with the right total", () => {
  assertEquals(sizeConfirmed(206, "bytes 0-0/10", 10), true);
  assertEquals(sizeConfirmed(200, "bytes 0-0/10", 10), false);
  assertEquals(sizeConfirmed(206, "bytes 0-0/11", 10), false);
  assertEquals(sizeConfirmed(206, null, 10), false);
});
