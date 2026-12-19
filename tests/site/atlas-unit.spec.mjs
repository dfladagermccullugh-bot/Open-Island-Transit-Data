// The parts of the Replay page's 3D view that need no browser: the one clock
// both views read (site/replay-clock.js) and the story chart's model
// (site/atlas/timeline.js), checked on the frozen story file.
import {test, expect} from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {HOLD_S, INTERPOLATE_S, dayFile, decodeDay, indexAt, lastTimed, locate, sample, sampleBus, wholeSecond} from "../../site/replay-clock.js";
import {clockExact, report, without} from "../../site/atlas/host.js";
import {storyModel} from "../../site/atlas/timeline.js";
import {makeProjection, simplify} from "../../site/atlas/project.js";
import {MAX_K, PX_PER_MIN, SPAN, scaleLength, spread} from "../../site/atlas/relief.js";
import {chartSpan, heading, nextPlace, windowIn} from "../../site/atlas/summary.js";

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

// Corrections after the second independent review (handoff, section 10).
test.describe("one whole second", () => {
  test("a playback time is read at its whole second, rounded down, and never below zero", () => {
    expect([34784, 34784.04, 34784.5, 34784.96, 34784.999999, 34785].map(wholeSecond)).toEqual([34784, 34784, 34784, 34784, 34784, 34785]);
    expect([0, 0.9, -0.5, -3].map(wholeSecond)).toEqual([0, 0, 0, 0]);
  });

  test("a stop timed at 9:39:45 is not counted at 9:39:44.96", () => {
    const day = decodeDay(story.replay), k = day.trips.findIndex(t => t.trip_id === story.trip.trip_id);
    const timed = day.trips[k].timed, arnold = story.trip.stops.find(s => s.timepoint && /Arnold/.test(s.name)).observed_s;
    expect(arnold).toBe(34785);
    const before = lastTimed(timed, wholeSecond(arnold - 0.04)), at = lastTimed(timed, wholeSecond(arnold)), after = lastTimed(timed, wholeSecond(arnold + 0.96));
    expect(before[0]).toBeLessThan(arnold);
    expect(before[2], "on time one frame before").toBe(0);
    expect(at[0]).toBe(arnold);
    expect(at[2], "late at the second").toBe(2);
    expect(after).toEqual(at);
  });

  test("the clock's words name the second that has come", () => {
    // (F2: the words are the Pacific wall clock of a date. On an ordinary day, as before.)
    expect([34784, 34784.96, 34785, 33769, 28800, 43200, 46800].map(s => clockExact("2026-12-14", s))).toEqual(["9:39:44 AM", "9:39:44 AM", "9:39:45 AM", "9:22:49 AM", "8:00 AM", "12:00 PM", "1:00 PM"]);
  });
});

test.describe("one read of a day's file for both views", () => {
  test("the second asker gets the first one's answer; a read that gave nothing is asked again", async () => {
    let calls = 0;
    const load = v => () => { calls += 1; return Promise.resolve(v); };
    const a = dayFile("unit-a", load({buses: []})), b = dayFile("unit-a", load("never"));
    expect(await a).toEqual({buses: []});
    expect(await b).toEqual({buses: []});
    expect(calls).toBe(1);
    // A failed read is not kept.
    expect(await dayFile("unit-b", load(null))).toBeNull();
    await new Promise(r => setTimeout(r));
    expect(await dayFile("unit-b", load("again"))).toBe("again");
    expect(calls).toBe(3);
  });

  test("the last three days are kept, the least lately used one goes", async () => {
    let calls = 0;
    const load = v => () => { calls += 1; return v; };
    for (const d of ["k1", "k2", "k3"]) await dayFile(d, load(d));
    await dayFile("k1", load("k1"));  // used again: k2 is now the oldest
    await dayFile("k4", load("k4"));
    expect(calls).toBe(4);
    expect(await dayFile("k1", load("x"))).toBe("k1");
    expect(await dayFile("k3", load("x"))).toBe("k3");
    expect(calls).toBe(4);
    expect(await dayFile("k2", load("k2 again"))).toBe("k2 again");
    expect(calls).toBe(5);
  });
});

test.describe("the line under the 3D button, after the view has gone", () => {
  const days = ["2026-11-19", "2026-11-20"], shown = {day: "2026-11-20", t: 28800};
  const text = r => (r == null ? null : [r.fixed, r.now, r.after].filter(Boolean).join(" "));

  test("closed by its own button at the same day and second: nothing to say", () => {
    expect(report({day: "2026-11-20", t: 32400, restored: true, opened: true, days, shown})).toBeNull();
    expect(report({days, shown})).toBeNull();
  });

  test("a day the replay does not have: both days, with their years and times, and no word of the same moment", () => {
    const r = report({failure: "lost", opened: true, day: "2026-12-14", t: 33769, days, shown});
    expect(r.fixed).toBe("The 3D view stopped working. You were viewing December 14, 2026 at 9:22:49 AM. That day is not in the 2D replay.");
    expect(r.now).toBe("The replay now shows November 20, 2026 at 8:00 AM.");
    expect(r.after).toBe("You can open the 3D view again.");
    expect(text(r)).not.toMatch(/same/);
    // A day older than the days kept says so.
    // (F2: November 1, 2026 is the day the clocks go back, so 33,769 seconds after midnight is 8:22:49 AM. Before F2 this read 9:22:49.)
    expect(report({opened: true, day: "2026-11-01", t: 33769, days, shown}).fixed).toBe("You were viewing November 1, 2026 at 8:22:49 AM. The 2D replay keeps the last 2 days and no longer has that day.");
    expect(without(["2026-12-16"], "2026-12-14")).toBe("The 2D replay keeps only the newest day and no longer has that day.");
  });

  test('"the same day and time" only when the page is there, and only after a failure', () => {
    expect(text(report({failure: "lost", opened: true, day: "2026-11-20", t: 34785, restored: true, days, shown: {day: "2026-11-20", t: 34785}})))
      .toBe("The 3D view stopped working. The 2D replay below is at the same day and time: November 20, 2026 at 9:39:45 AM. You can open the 3D view again.");
    // The day is in the replay, but the page is not at that second: both moments, and no "same".
    const r = report({opened: true, day: "2026-11-20", t: 34785, restored: false, days, shown});
    expect(text(r)).toBe("You were viewing November 20, 2026 at 9:39:45 AM. The replay now shows November 20, 2026 at 8:00 AM.");
  });

  test("before the view had opened, the address is what is named; a page with no day says so", () => {
    expect(report({failure: "no-webgl", day: "2026-12-14", t: 33769, days, shown}).fixed).toContain("The address asks for December 14, 2026 at 9:22:49 AM.");
    expect(text(report({failure: "failed", days: [], shown: {day: null, t: null}}))).toBe("The 3D view could not be loaded. Check your connection, then try again. The 2D replay has no day to show.");
    // A day with no clock is named without a time.
    expect(report({failure: "lost", opened: true, day: "2026-12-14", t: 33769, days, shown: {day: "2026-11-20", t: null}}).now).toBe("The replay now shows November 20, 2026.");
  });
});

test.describe("the flat map's pure parts", () => {
  const relief = read("vendor/atlas-relief-1/relief.json");

  test("its numbers are the 3D scene's own, so a place is the same place in both", () => {
    const scene = read("vendor/atlas-geo-1/scene.json");
    expect(relief.projection).toEqual(scene.projection);
    const a = makeProjection(relief.projection), b = makeProjection(scene.projection);
    for (const [lon, lat] of [[-122.68599, 48.20994], [-122.3513, 47.9748], [-122.6431, 48.2893]]) expect(a.project(lon, lat)).toEqual(b.project(lon, lat));
    // The same measure of distance as the 3D camera, and the published sizes.
    expect(SPAN).toBeCloseTo(2 * Math.tan(17.5 * Math.PI / 180), 12);
    expect([MAX_K, PX_PER_MIN]).toEqual([3.2, 9]);
  });

  const clear = (at, size) => at.every((a, i) => at.every((b, j) => i >= j || Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) >= size - 1e-9));
  test("targets with room stay on their points", () => {
    const points = [[10, 10], [60, 10], [10, 70], [200, 200]];
    expect(spread(points, 28)).toEqual(points);
  });

  test("two stops 7.8 pixels apart get targets that do not overlap, along the line between them, and the points are not changed", () => {
    const points = [[560, 660], [554.2, 654.8]], before = JSON.stringify(points);
    const at = spread(points, 28);
    expect(JSON.stringify(points)).toBe(before);
    expect(clear(at, 28)).toBe(true);
    // Each moved the same way from the middle, on the line through the two stops.
    const mid = [(at[0][0] + at[1][0]) / 2, (at[0][1] + at[1][1]) / 2];
    expect(mid[0]).toBeCloseTo((points[0][0] + points[1][0]) / 2, 6);
    expect(mid[1]).toBeCloseTo((points[0][1] + points[1][1]) / 2, 6);
    const cross = (at[0][0] - at[1][0]) * (points[0][1] - points[1][1]) - (at[0][1] - at[1][1]) * (points[0][0] - points[1][0]);
    expect(Math.abs(cross)).toBeLessThan(1e-6);
    // No farther than needed: within a pixel of touching.
    expect(Math.max(Math.abs(at[0][0] - at[1][0]), Math.abs(at[0][1] - at[1][1]))).toBeLessThan(29);
  });

  test("a chain of close stops, two at one place, and a phone's larger targets all come clear", () => {
    const chain = [[100, 100], [104, 103], [109, 105], [109, 105], [140, 120], [143, 160]];
    for (const size of [28, 46]) {
      const at = spread(chain, size);
      expect(at).toHaveLength(chain.length);
      expect(clear(at, size), `size ${size}`).toBe(true);
      for (const p of at) expect(p.every(Number.isFinite)).toBe(true);
    }
  });

  test("the story's own ten stops at the reference size: every target clear, none more than 30 pixels from its stop", () => {
    const {project} = makeProjection(relief.projection);
    const stops = story.trip.stops.filter(s => s.timepoint && s.observed_s != null).map(s => project(story.axis[s.stop_id].lon, story.axis[s.stop_id].lat));
    const at = spread(stops, 28);
    expect(clear(at, 28)).toBe(true);
    const moved = at.map((p, i) => Math.hypot(p[0] - stops[i][0], p[1] - stops[i][1]));
    expect(Math.max(...moved)).toBeLessThan(30);
    expect(moved.filter(d => d > 2.5).length, "only the crowded ones move").toBeLessThanOrEqual(6);
    // The two pairs that are closer than a pointer can tell apart.
    expect(Math.hypot(stops[0][0] - stops[1][0], stops[0][1] - stops[1][1])).toBeCloseTo(7.81, 1);
    expect(Math.hypot(stops[8][0] - stops[9][0], stops[8][1] - stops[9][1])).toBeCloseTo(11.25, 1);
  });

  test("the scale bar has a round length that fits, in kilometers or meters", () => {
    const {metersPerUnit} = makeProjection(relief.projection);
    expect(metersPerUnit).toBeGreaterThan(90);
    expect(metersPerUnit).toBeLessThan(95);
    const whole = scaleLength(metersPerUnit, 120);
    expect(whole.label).toBe("10 km");
    expect(whole.px).toBeCloseTo(10_000 / metersPerUnit, 9);
    expect(whole.px).toBeLessThanOrEqual(120);
    expect(scaleLength(metersPerUnit / MAX_K, 120).label).toBe("2 km");
    expect(scaleLength(1.7, 120)).toMatchObject({meters: 200, label: "200 m"});
    expect(scaleLength(0.9, 80)).toMatchObject({meters: 50, label: "50 m"});
    for (const m of [0.3, 1, 7.5, 29, 92, 310]) { const s = scaleLength(m, 100); expect(s.px).toBeLessThanOrEqual(100); expect(s.px).toBeGreaterThan(19); expect([1, 2, 5]).toContain(+String(s.meters)[0]); }
  });
});

test.describe("the line under the button, with the flat map on", () => {
  const days = ["2026-11-19", "2026-11-20"];
  test("a view that could not be loaded is not called the 3D view: it may have been the flat map", () => {
    const off = report({failure: "failed", day: "2026-11-20", t: 28800, restored: true, days, shown: {day: "2026-11-20", t: 28800}});
    const on = report({failure: "failed", day: "2026-11-20", t: 28800, restored: true, days, shown: {day: "2026-11-20", t: 28800}, flat: true});
    expect(off.fixed).toBe("The 3D view could not be loaded. Check your connection, then try again.");
    expect(on.fixed).toBe("The map view could not be loaded. Check your connection, then try again.");
    expect(on.now).toBe(off.now);
  });
  test("a browser without WebGL is told so in the same words, with or without the flat map", () => {
    const a = {failure: "no-webgl", day: "2026-11-20", t: 28800, restored: true, days, shown: {day: "2026-11-20", t: 28800}};
    expect(report({...a, flat: true})).toEqual(report(a));
  });
});

// A trip story's opening screen (site/atlas/summary.js): the rules that need no page.
test.describe("the story's opening screen: its pure parts", () => {
  const story = read("atlas/stories/2026-12-14-1155179.json");
  const timed = story.trip.stops.filter(s => s.timepoint && s.observed_s != null);
  test("the way a trip runs is the compass from its first timed stop to its last, and nothing the feed sends", () => {
    const a = story.axis[timed[0].stop_id], b = story.axis[timed.at(-1).stop_id];
    expect(heading(a, b)).toBe("Northbound");
    expect(heading(b, a)).toBe("Southbound");
    expect(heading({lat: 48, lon: -122.7}, {lat: 48.01, lon: -122.3})).toBe("Eastbound");
    expect(heading({lat: 48, lon: -122.3}, {lat: 47.99, lon: -122.7})).toBe("Westbound");
    // No place, no word.
    expect(heading(null, b)).toBe("");
    // One degree of longitude is shorter than one of latitude this far north: 0.31 north is more than 0.30 west.
    expect(heading({lat: 48, lon: -122}, {lat: 48.31, lon: -122.4})).toBe("Northbound");
  });
  test("the chart shows whole hours around the trip, with five times to name", () => {
    const first = timed[0].observed_s, last = timed.at(-1).observed_s;
    expect(chartSpan(first, last)).toEqual({lo: 8 * 3600, hi: 10 * 3600, ticks: [28800, 30600, 32400, 34200, 36000]});
    // A trip that ends on the hour does not get an empty hour after it; one inside a single hour still gets that hour.
    expect(chartSpan(8 * 3600 + 5, 9 * 3600)).toMatchObject({lo: 28800, hi: 32400});
    expect(chartSpan(8 * 3600 + 5, 8 * 3600 + 50)).toMatchObject({lo: 28800, hi: 32400});
  });
  test("Next chapter: the next of the story's named places after a second, and none after the last", () => {
    const marks = story.shortcuts.map(c => ({t: timed.find(s => s.stop_id === c.stop_id).observed_s, id: c.stop_id}));
    expect(marks.map(m => m.id)).toEqual(["178409", "178316", "178398"]);
    expect(nextPlace(marks, marks[0].t).id).toBe("178316");
    expect(nextPlace(marks, marks[1].t - 1).id).toBe("178316");
    expect(nextPlace(marks, marks[1].t).id).toBe("178398");
    expect(nextPlace(marks, marks[2].t)).toBeNull();
  });
  test("the design's window in the map's box: where the frames have it at the two design sizes, and always over the whole box", () => {
    // Figma 4:5: the window is the map's box.
    expect(windowIn(840, 760, false)).toEqual({k: 1, x: 0, y: 0});
    // A wider window at a desk keeps the proportion.
    const big = windowIn(840 * 1.22, 760 * 1.22, false);
    expect(big.k).toBeCloseTo(1.22, 9);
    // Figma 4:19: the picture is 571.2 by 516.8 at left -90.6, top 155.8, under a map from 302 to 673.
    const phone = windowIn(390, 371, true);
    expect(phone.k).toBeCloseTo(.68, 9);
    expect(phone.x).toBeCloseTo(-90.6, 6);
    expect(Math.abs(phone.y + 302 - 155.8)).toBeLessThan(.5);
    // In a small box the picture covers the box, and the route's two ends (z 281 and 658) are inside it with room for a name.
    for (const [w, h] of [[320, 206], [390, 268], [390, 371], [360, 244], [384, 486.4], [512, 608], [720, 417], [760, 438]]) {
      const v = windowIn(w, h, true);
      expect(v.x, `${w} by ${h}: left`).toBeLessThanOrEqual(1e-9);
      expect(v.y, `${w} by ${h}: top`).toBeLessThanOrEqual(1e-9);
      expect(v.x + 840 * v.k, `${w} by ${h}: right`).toBeGreaterThanOrEqual(w - 1e-9);
      expect(v.y + 760 * v.k, `${w} by ${h}: foot`).toBeGreaterThanOrEqual(h - 1e-9);
      expect(v.y + 281.4 * v.k, `${w} by ${h}: Harbor Station`).toBeGreaterThanOrEqual(15);
      expect(v.y + 658.3 * v.k, `${w} by ${h}: Clinton`).toBeLessThanOrEqual(h - 15);
    }
  });
});
