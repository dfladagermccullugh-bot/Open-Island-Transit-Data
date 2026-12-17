// The one clock of the Replay page: where each bus was at a time on the
// slider, for the 2D map and for the 3D view (site/atlas/). Both read a day
// through these functions, so they always show the same buses in the same
// places.
//
// The rule (the Replay page states it under its map): a bus is shown at its last report at
// or before the time. Between two reports at most INTERPOLATE_S apart, made
// under the same trip, it moves along a straight line. After a longer gap, or
// across a change of trip, it stays at the last report. A bus not heard from
// in HOLD_S is not shown.

export const INTERPOLATE_S = 120;
export const HOLD_S = 300;

// A playback time's whole second, rounded down. Results, labels, addresses
// and the time handed between the two views are read at it.
export const wholeSecond = t => Math.floor(Math.max(0, t));

// One read of a day's file for both views. The last `keep` days are kept; a
// read that gave nothing is not, so the next one asks again.
const days = new Map();
export function dayFile(day, load, keep = 3) {
  let p = days.get(day);
  days.delete(day);
  if (!p) {
    p = Promise.resolve().then(load);
    const drop = () => { if (days.get(day) === p) days.delete(day); };
    p.then(v => { if (v == null) drop(); }, drop);
  }
  days.set(day, p);
  for (const d of days.keys()) { if (days.size <= keep) break; days.delete(d); }
  return p;
}

// The index of the last time at or before `clock` in a sorted list, or -1.
export function indexAt(times, clock) {
  let lo = 0, hi = times.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= clock) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

// Where `clock` falls in a bus's reports: null when the bus is not shown,
// else {i, f}: the last report and how far (0 to 1) toward the next one.
// `sameTrip(i, j)` says whether reports i and j were made under one trip.
export function locate(times, sameTrip, clock) {
  const i = indexAt(times, clock);
  if (i < 0 || clock - times[i] > HOLD_S) return null;
  const j = i + 1;
  const moving = j < times.length && times[j] - times[i] <= INTERPOLATE_S && sameTrip(i, j);
  return {i, f: moving ? (clock - times[i]) / (times[j] - times[i]) : 0, moving};
}

// A replay view (scripts/site_views.py, replay_day) with its delta coding
// undone: {trips, buses}. Each trip is {trip_id, route_id, timed}; each bus
// {bus, t, lat, lon, tripAt, runs}. A malformed entry is left out rather
// than trusted.
export function decodeDay(raw) {
  const trips = (raw?.trips ?? []).map(x => ({trip_id: x?.trip_id ?? null, route_id: x?.route_id ?? null,
    timed: (Array.isArray(x?.timed) ? x.timed : []).filter(e => Array.isArray(e) && e.every(Number.isFinite))}));
  if (!Array.isArray(raw?.buses) || !Number.isFinite(raw.scale)) return {trips, buses: []};
  const sum = a => { let x = 0; return a.map(d => (x += d)); };
  const whole = a => Array.isArray(a) && a.length > 0 && a.every(Number.isFinite);
  const buses = raw.buses.filter(b => b && whole(b.t) && whole(b.lat) && whole(b.lon) && b.lat.length === b.t.length
    && b.lon.length === b.t.length && Array.isArray(b.trips) && b.trips.every(r => Array.isArray(r) && r.every(Number.isInteger)))
  .map(b => {
    const t = sum(b.t), lat = sum(b.lat).map(v => v / raw.scale), lon = sum(b.lon).map(v => v / raw.scale);
    const tripAt = new Int32Array(t.length).fill(-1);
    b.trips.forEach(([from, k], j) => tripAt.fill(k, from, b.trips[j + 1]?.[0] ?? t.length));
    // The routes this bus ran, in order, with the time it started each.
    const runs = [];
    for (const [from, k] of b.trips) {
      const route = trips[k]?.route_id ?? null;
      if (route != null && runs.at(-1)?.route !== route) runs.push({route, from: t[from]});
    }
    return {bus: b.bus, t, lat, lon, tripAt, runs};
  });
  return {trips, buses};
}

// One bus at a time: null when it is not shown, else its place, the index of
// its last report, the trip it then showed (an index into the day's trips,
// -1 for none) and whether the place is a report held in place.
export function sampleBus(b, clock) {
  const at = locate(b.t, (i, j) => b.tripAt[j] === b.tripAt[i], clock);
  if (!at) return null;
  const {i, f} = at;
  let lat = b.lat[i], lon = b.lon[i];
  if (at.moving) {
    lat += f * (b.lat[i + 1] - lat);
    lon += f * (b.lon[i + 1] - lon);
  }
  return {i, lat, lon, trip: b.tripAt[i], held: !at.moving};
}

// The trip's last timed stop at or before a time: the list is in time order
// (scripts/site_views.py), so a binary search finds it.
export function lastTimed(timed, at) {
  let lo = 0, hi = timed.length - 1, found = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (timed[mid][0] <= at) { found = timed[mid]; lo = mid + 1; } else hi = mid - 1; }
  return found;
}

// The same rule on plain points [{t, x, trip, state}], for checks that feed
// it made-up reports (tests/site/atlas-clock-adapter.mjs): null, or the
// place, trip and state at `clock`.
export function sample(points, clock) {
  const at = locate(points.map(p => p.t), (i, j) => points[j].trip === points[i].trip, clock);
  if (!at) return null;
  const a = points[at.i];
  return {x: at.moving ? a.x + at.f * (points[at.i + 1].x - a.x) : a.x, trip: a.trip, state: a.state};
}
