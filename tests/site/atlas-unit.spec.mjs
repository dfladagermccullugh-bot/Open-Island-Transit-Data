// The parts of the Replay page's 3D view that need no browser: the one clock
// both views read (site/replay-clock.js) and the story chart's model
// (site/atlas/timeline.js), checked on the frozen story file.
import {test, expect} from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {HOLD_S, INTERPOLATE_S, decodeDay, indexAt, lastTimed, locate, sample, sampleBus} from "../../site/replay-clock.js";
import {storyModel} from "../../site/atlas/timeline.js";
import {makeProjection, simplify} from "../../site/atlas/project.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = rel => JSON.parse(fs.readFileSync(path.resolve(here, "../../site", rel), "utf8"));
const story = read("atlas/stories/2026-12-14-1155179.json");

test.describe("the replay clock", () => {
  const start = {t: 1000, x: 10, trip: 1, state: "early"};
  const next = {t: 1120, x: 130, trip: 1, state: "late"};
  const old = {x: 10, trip: 1, state: "early"};
  // The ten cases of the Service Atlas handoff (checks/clock.mjs), which the
  // handoff's own script also runs on tests/site/atlas-clock-adapter.mjs.
  const cases = [
    ["before the first report", [start], 999, null],
    ["at the first report", [start], 1000, old],
    ["61 seconds into a 120-second gap", [start, next], 1061, {...old, x: 71}],
    ["a 121-second gap in one trip", [start, {...next, t: 1121}], 1061, old],
    ["another trip 20 seconds later", [start, {...next, t: 1020, trip: 2}], 1010, old],
    ["at the change of trip", [start, {...next, t: 1020, trip: 2, state: "untimed"}], 1020, {x: 130, trip: 2, state: "untimed"}],
    ["300 seconds after the last report", [start], 1300, old],
    ["301 seconds after the last report", [start], 1301, null],
    ["at the second report", [start, next], 1120, {x: 130, trip: 1, state: "late"}],
    ["past midnight", [{...start, t: 86600}], 86660, old],
  ];
  for (const [name, points, t, expected] of cases) {
    test(name, () => expect(sample(points, t)).toEqual(expected));
  }

  test("the limits are the published ones", () => {
    expect([INTERPOLATE_S, HOLD_S]).toEqual([120, 300]);
  });

  test("no reports: nothing is shown", () => {
    expect(sample([], 1000)).toBeNull();
    expect(indexAt([], 5)).toBe(-1);
    expect(locate([], () => true, 5)).toBeNull();
  });

  test("two reports at the same second: the later one counts, and nothing divides by zero", () => {
    const points = [start, {...start, x: 12}, {t: 1060, x: 72, trip: 1, state: "early"}];
    expect(sample(points, 1000)).toEqual({x: 12, trip: 1, state: "early"});
    expect(sample(points, 1030)).toEqual({x: 42, trip: 1, state: "early"});
    // The same second at the end of the list.
    expect(sample([start, {...start, x: 12}], 1000).x).toBe(12);
  });

  test("a gap in service: the bus holds 300 seconds, is hidden, and comes back at its next report", () => {
    const points = [start, {t: 9000, x: 500, trip: 1, state: "late"}];
    expect(sample(points, 1299)).toEqual(old);
    expect(sample(points, 1301)).toBeNull();
    expect(sample(points, 8999)).toBeNull();
    expect(sample(points, 9000).x).toBe(500);
  });

  test("a loop: the bus is where its reports put it, also when it passes a place twice", () => {
    const points = [0, 60, 120, 180, 240].map((t, i) => ({t, x: [0, 50, 100, 50, 0][i], trip: 7, state: "on time"}));
    expect(sample(points, 30).x).toBe(25);
    expect(sample(points, 150).x).toBe(75);
    expect(sample(points, 240).x).toBe(0);
  });

  test("a change of trip inside 120 seconds: the bus waits at its last report of the old trip", () => {
    const points = [start, {t: 1100, x: 110, trip: 2, state: "untimed"}, {t: 1160, x: 170, trip: 2, state: "untimed"}];
    expect(sample(points, 1099)).toEqual(old);
    expect(sample(points, 1130)).toEqual({x: 140, trip: 2, state: "untimed"});
  });

  test("a replay view is decoded once, and a malformed bus is left out", () => {
    const raw = {scale: 100000, trips: [{trip_id: "a", route_id: "r", timed: [[1000, 8, 0], ["x"], [1100, 60, 2]]}, {trip_id: "b", route_id: "r"}],
      buses: [
        {bus: "1", t: [1000, 60, 60], lat: [4820000, 100, 100], lon: [-12250000, 0, 0], trips: [[0, 0], [2, 1]]},
        {bus: "bad", t: [1000, 60], lat: [4820000], lon: [-12250000, 0], trips: [[0, 0]]},
        null,
      ]};
    const {trips, buses} = decodeDay(raw);
    expect(trips[0].timed).toEqual([[1000, 8, 0], [1100, 60, 2]]);
    expect(buses.map(b => b.bus)).toEqual(["1"]);
    expect(buses[0].t).toEqual([1000, 1060, 1120]);
    expect([...buses[0].tripAt]).toEqual([0, 0, 1]);
    // Inside trip a the bus moves; toward the report of trip b it waits.
    expect(sampleBus(buses[0], 1030)).toMatchObject({i: 0, trip: 0, held: false});
    expect(sampleBus(buses[0], 1030).lat).toBeCloseTo(48.2005, 6);
    expect(sampleBus(buses[0], 1090)).toMatchObject({i: 1, trip: 0, held: true});
    expect(sampleBus(buses[0], 1090).lat).toBeCloseTo(48.201, 6);
    expect(sampleBus(buses[0], 1421)).toBeNull();
    expect(decodeDay(null)).toEqual({trips: [], buses: []});
    expect(decodeDay({trips: [], buses: [{}]}).buses).toEqual([]);
  });

  test("the last timed stop at a time", () => {
    const timed = [[100, 1, 0], [200, 2, 0], [300, 60, 2]];
    expect(lastTimed(timed, 99)).toBeNull();
    expect(lastTimed(timed, 200)).toEqual([200, 2, 0]);
    expect(lastTimed(timed, 9999)).toEqual([300, 60, 2]);
  });
});

test.describe("the frozen trip story", () => {
  const model = storyModel(story);
  const byStop = id => story.trip.stops.find(s => s.stop_id === id);

  test("says what was published for the trip (Section 08 of the handoff)", () => {
    expect(story).toMatchObject({id: "2026-12-14-1155179", service_date: "2026-12-14", bus: "127", timezone: "America/Los_Angeles"});
    expect(story.trip.trip_id).toBe("1155179");
    // Coupeville: scheduled 9:18:00, estimated 9:22:49, 289 seconds, on time.
    expect(byStop("178316")).toMatchObject({stop_sequence: 44, scheduled_s: 33480, observed_s: 33769, deviation_s: 289, result: "on_time", measure: "departure"});
    // Arnold Road: 9:39:45, 465 seconds, the first late departure.
    expect(byStop("178197")).toMatchObject({scheduled_s: 34320, observed_s: 34785, deviation_s: 465, result: "late"});
    // Harbor Station: the last stop is timed by arrival, 9:53:47.
    expect(byStop("178398")).toMatchObject({scheduled_s: 35100, observed_s: 35627, deviation_s: 527, result: "late", measure: "arrival"});
    expect(byStop("178409")).toMatchObject({stop_sequence: 1, scheduled_s: 30900, observed_s: 30950, deviation_s: 50, result: "on_time"});
    const late = story.trip.stops.filter(s => s.timepoint && s.result === "late").map(s => s.stop_id);
    expect(late[0]).toBe("178197");
  });

  test("every stop record keeps its sequence, stop, times, result and source", () => {
    for (const s of [...story.trip.stops.filter(x => x.timepoint), ...story.nearby.flatMap(n => n.stops)]) {
      expect(Number.isInteger(s.stop_sequence), `sequence of ${s.stop_id}`).toBe(true);
      expect(typeof s.stop_id).toBe("string");
      expect(Number.isFinite(s.scheduled_s), `scheduled time of ${s.stop_id}`).toBe(true);
      expect(s.result, `result of ${s.stop_id}`).toBeTruthy();
      expect("source" in s && "observed_s" in s).toBe(true);
      // A timed record has a time and a difference that agree; an untimed one has neither.
      if (s.observed_s != null) expect(s.deviation_s).toBe(s.observed_s - s.scheduled_s);
      else expect(s.deviation_s).toBeNull();
    }
    expect(story.sources).toMatchObject({events_version: expect.stringMatching(/^events\//), ontime_version: expect.stringMatching(/^ontime\//)});
    expect(story.sources.files.every(f => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
    expect(story.shape).toMatchObject({route_path: 5});
    expect(story.shape.largest_stop_distance_m).toBeLessThan(60);
  });

  test("the chapters say what the records say", () => {
    const text = story.chapters.map(c => c.text.map(p => p.t ?? p.b).join(""));
    expect(story.chapters).toHaveLength(6);
    expect(text[0]).toContain("50 seconds");
    expect(text[2]).toContain("11 seconds");  // 300 - 289
    expect(text[3]).toContain("7 min 45 sec");  // 465 seconds
    expect(text[5]).toContain("8 min 47 sec");  // 527 seconds
    for (const c of story.chapters) expect(byStop(c.stop_id).observed_s, `chapter at ${c.stop_id}`).toBe(c.at_s);
    expect(story.shortcuts.map(s => s.stop_id)).toEqual(["178409", "178316", "178398"]);
  });

  test("case 1, the missing Clinton departure: the scheduled point stays and no estimated line starts there", () => {
    const trip = model.nearby.find(n => n.trip_id === "1155124");
    expect(trip, "trip 1155124 is one of the nearby trips").toBeTruthy();
    const clinton = trip.scheduled.find(s => s.stop_id === "178409");
    expect(clinton).toMatchObject({t: 29100, timed: false});  // 8:05, untimed
    expect(trip.points.some(p => p.stop_id === "178409")).toBe(false);
    // Its estimated line starts at its first timed stop: 8:06:00 scheduled, 8:06:49 estimated.
    expect(trip.points[0]).toMatchObject({stop_id: "197242", t: 29209, scheduled: 29160});
    expect(story.nearby.find(n => n.trip_id === "1155124").stops[0]).toMatchObject({stop_id: "178409", observed_s: null, result: "gap"});
  });

  test("case 1: each trip's point is at its own stop, never at the nth point of another trip", () => {
    const sequences = new Set(model.nearby.map(n => n.points.map(p => p.stop_id).join(" ")));
    expect(model.nearby).toHaveLength(6);
    expect(sequences.size, "the six nearby trips time three different lists of stops").toBe(3);
    for (const n of [model.trip, ...model.nearby]) {
      for (const p of [...n.points, ...n.scheduled]) {
        expect(p.axis, `trip ${n.trip_id}, stop ${p.stop_id}`).toBe(story.axis[p.stop_id].axis_m);
      }
    }
    // The two branches keep their own stops: Classic Road on one, Smugglers Cove Road on the other.
    const classic = model.nearby.filter(n => n.points.some(p => p.stop_id === "178369")).map(n => n.trip_id).sort();
    const cove = model.nearby.filter(n => n.points.some(p => p.stop_id === "178422")).map(n => n.trip_id).sort();
    expect(classic).toEqual(["1155169", "1155186", "1155190"]);
    expect(cove).toEqual(["1155124", "1155127", "1155237"]);
    expect(story.axis["178422"]).toMatchObject({branch: true});
    expect(cove.every(id => model.nearby.find(n => n.trip_id === id).points.find(p => p.stop_id === "178422").branch)).toBe(true);
    // A stop on the other branch sits between its neighbors on the shared road, not on top of one.
    const {axis_m} = story.axis["178422"];
    expect(axis_m).toBeGreaterThan(story.axis["178249"].axis_m);
    expect(axis_m).toBeLessThan(story.axis["178316"].axis_m);
  });

  test("the story's own bus positions are its GPS reports under this trip", () => {
    const {buses, trips} = decodeDay(story.replay);
    const k = trips.findIndex(t => t.trip_id === "1155179");
    const bus = buses.find(b => b.bus === "127");
    const mine = bus.t.filter((_, i) => bus.tripAt[i] === k);
    expect(mine.length).toBeGreaterThan(100);
    expect(mine[0]).toBeLessThanOrEqual(30950);
    expect(mine.at(-1)).toBeGreaterThanOrEqual(35600);
  });

  test("the story also carries the other buses of that hour, each report under its own trip", () => {
    const {buses, trips} = decodeDay(story.replay);
    expect(buses.length).toBeGreaterThan(12);
    // The story's trips come first: its own, then the six near it.
    expect(trips.slice(0, 7).map(t => t.trip_id)).toEqual(["1155179", ...story.nearby.map(n => n.trip_id)]);
    // Buses on other routes are there too, with their route.
    expect(new Set(trips.map(t => t.route_id)).size).toBeGreaterThan(3);
    // While the story runs, a bus that reports is shown; the clock rule is the same one.
    const at = t => buses.filter(b => sampleBus(b, t)).length;
    expect(at(33769)).toBeGreaterThan(10);
    for (const b of buses) expect(b.t.every((t, i) => i === 0 || t >= b.t[i - 1]), `bus ${b.bus} in time order`).toBe(true);
  });
});

test.describe("the scene's map projection", () => {
  const p = makeProjection({center: [-122.525, 48.206], zoom_units: 805, size: [840, 760]});

  test("goes both ways", () => {
    const [x, z] = p.project(-122.35, 47.975);
    const [lon, lat] = p.unproject(x, z);
    expect(lon).toBeCloseTo(-122.35, 9);
    expect(lat).toBeCloseTo(47.975, 9);
    expect(p.project(-122.525, 48.206)).toEqual([420, 380]);
    expect(p.metersPerUnit).toBeGreaterThan(85);
    expect(p.metersPerUnit).toBeLessThan(100);
  });

  test("a simplified line keeps its ends and stays within its tolerance", () => {
    const line = Array.from({length: 200}, (_, i) => [i, Math.sin(i / 9) * 3]);
    const out = simplify(line, 0.5);
    expect(out[0]).toEqual(line[0]);
    expect(out.at(-1)).toEqual(line.at(-1));
    expect(out.length).toBeLessThan(line.length / 2);
    for (const [x, y] of line) {
      const i = out.findIndex(q => q[0] >= x), a = out[Math.max(0, i - 1)], b = out[Math.max(1, i)];
      const u = (x - a[0]) / ((b[0] - a[0]) || 1);
      expect(Math.abs(a[1] + u * (b[1] - a[1]) - y)).toBeLessThan(0.75);
    }
  });
});
