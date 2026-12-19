// The charts in the Service Atlas's dock.
//
// The story chart is a stop-and-time chart of one trip: time runs left to
// right and the route runs bottom to top, each timetable stop at its distance
// along the trip's own route shape. The dashed line is the timetable, the
// solid line the estimated times, and the pale lines are the trips before
// and after it on the same route.
//
// A stop is placed by its id (the story file's `axis`), never by its place
// in a trip's list: nearby trips do not all serve the same stops. A stop on
// another branch of the route is drawn as a diamond. A stop with no estimated
// time keeps its scheduled point, and the estimated line does not start or
// pass there.

const SVG = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, text = null) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
};

import {clockFace, isPM, wallTicks} from "../pacific.js";

// Labels are the Pacific wall clock of the chart's service date (`date`;
// pacific.js): on the two days a year that the clocks change, a tick is put
// where the wall clock reads a whole step, and named by that wall time. The
// seconds that place a point stay the real seconds of the replay.

// The story's trips as the chart draws them. Pure: tests/site/atlas-story.test.mjs
// checks it against the story file.
//   trip: {trip_id, points, scheduled}; points are the timed stops
//   [{stop_id, stop_sequence, name, t, scheduled, axis, branch}], scheduled
//   every timetable stop [{stop_id, t, axis, branch, timed}].
export function storyModel(story) {
  const axis = story.axis;
  const short = story.short_names ?? {};
  const rows = stops => stops.filter(s => s.timepoint !== false && axis[s.stop_id]).map(s => ({
    stop_id: s.stop_id, stop_sequence: s.stop_sequence, name: short[s.stop_id] ?? s.name, full: s.name,
    scheduled: s.scheduled_s, t: s.observed_s, deviation: s.deviation_s, result: s.result, source: s.source,
    measure: s.measure, axis: axis[s.stop_id].axis_m, branch: axis[s.stop_id].branch === true,
  }));
  const shape = stops => {
    const all = rows(stops);
    return {
      points: all.filter(r => r.t != null),
      scheduled: all.map(r => ({stop_id: r.stop_id, t: r.scheduled, axis: r.axis, branch: r.branch, timed: r.t != null, name: r.name})),
      all,
    };
  };
  const trip = {trip_id: story.trip.trip_id, ...shape(story.trip.stops)};
  const nearby = (story.nearby ?? []).map(n => ({trip_id: n.trip_id, bus: n.bus, sameStops: n.same_stops, ...shape(n.stops)}));
  const length = Math.max(...trip.all.map(r => r.axis));
  return {trip, nearby, length, start: trip.points[0].t, end: trip.points.at(-1).t};
}

// Stop names for the left edge, as many as fit without touching: the two
// ends first, then the story's shortcut stops, then the rest.
function axisLabels(model, y, prefer, gap = 13) {
  const order = [model.trip.all[0], model.trip.all.at(-1),
    ...model.trip.all.filter(r => prefer.includes(r.stop_id)), ...model.trip.all];
  const kept = [];
  for (const r of order) {
    if (kept.some(k => k.stop_id === r.stop_id || Math.abs(y(k.axis) - y(r.axis)) < gap)) continue;
    kept.push(r);
  }
  return kept;
}

// Draw the story chart into `host` (an element); returns how time maps to
// pixels, for the cursor: {left, width, y(t)}. `rail`: the taller chart of
// the story on the flat map, with a line across for each named stop.
export function drawStoryChart(host, model, {width, height = 101, narrow = false, prefer = [], rail = false, date = null} = {}) {
  const clock = (s, seconds = false) => clockFace(date, s, seconds);
  const left = narrow ? 48 : rail ? 124 : 118, right = width - 14, top = 12, bottom = height - 23;
  const {start, end, length} = model;
  const x = t => left + (right - left) * (t - start) / (end - start);
  const y = m => bottom - (bottom - top) * m / length;
  const svg = el("svg", {viewBox: `0 0 ${width} ${height}`, height, role: "img",
    "aria-label": `Time along the route for trip ${model.trip.trip_id}: scheduled and estimated times at ${model.trip.all.length} timetable stops, with ${model.nearby.length} nearby trips`});
  const line = (pts, cls, extra = {}) => el("polyline", {points: pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" "), class: cls, fill: "none", ...extra});
  const named = narrow ? [] : axisLabels(model, y, prefer, rail ? 21 : 13);
  if (rail) for (const r of named) svg.append(el("line", {x1: left, x2: right, y1: y(r.axis), y2: y(r.axis), class: "atlas-grid"}));
  else for (let i = 0; i < 4; i++) svg.append(el("line", {x1: left, x2: right, y1: top + i * (bottom - top) / 3, y2: top + i * (bottom - top) / 3, class: "atlas-grid"}));
  const step = narrow ? 1200 : rail && right - left < 430 ? 900 : 600;
  for (const u of wallTicks(date, start, end, step)) if (u < end) svg.append(el("text", {x: x(u), y: height - 5, "text-anchor": "middle", class: "atlas-tick"}, clock(u)));
  if (narrow) {
    svg.append(el("text", {x: 0, y: 15, class: "atlas-tick"}, "End"), el("text", {x: 0, y: bottom + 2, class: "atlas-tick"}, "Start"));
  } else {
    for (const r of named) svg.append(el("text", {x: 0, y: y(r.axis) + 4, class: `atlas-tick${rail ? " atlas-stop-name" : ""}`}, r.name));
  }
  // Nearby trips: pale, behind the story's own lines. Each is clipped to the
  // chart, and each point sits at its own stop.
  const clip = `atlas-clip-${Math.random().toString(36).slice(2, 8)}`;
  svg.appendChild(el("clipPath", {id: clip})).append(el("rect", {x: left, y: 0, width: right - left, height: bottom + 4}));
  const pale = el("g", {class: "atlas-nearby", "clip-path": `url(#${clip})`});
  for (const n of model.nearby) {
    if (n.points.length > 1) pale.append(line(n.points.map(p => [x(p.t), y(p.axis)]), "atlas-nearby-line", {"data-trip": n.trip_id}));
    for (const p of n.points.filter(p => p.branch)) {
      const [cx, cy] = [x(p.t), y(p.axis)];
      pale.appendChild(el("path", {d: `M${cx} ${cy - 3.2}L${cx + 3.2} ${cy}L${cx} ${cy + 3.2}L${cx - 3.2} ${cy}Z`, class: "atlas-branch", "data-trip": n.trip_id, "data-stop": p.stop_id}))
        .append(el("title", {}, `${p.name}: on another branch of the route (trip ${n.trip_id})`));
    }
    // A stop that has a timetable time and no estimate keeps its scheduled point.
    for (const s of n.scheduled.filter(s => !s.timed)) {
      pale.appendChild(el("circle", {cx: x(s.t), cy: y(s.axis), r: 2.6, class: "atlas-untimed", "data-trip": n.trip_id, "data-stop": s.stop_id}))
        .append(el("title", {}, `${s.name}: scheduled ${clock(s.t)}, untimed (trip ${n.trip_id})`));
    }
  }
  svg.append(pale);
  svg.append(line(model.trip.scheduled.map(s => [Math.max(left, x(s.t)), y(s.axis)]), "atlas-planned"));
  svg.append(line(model.trip.points.map(p => [x(p.t), y(p.axis)]), "atlas-estimated"));
  for (const s of model.trip.scheduled.filter(s => !s.timed)) svg.append(el("circle", {cx: Math.max(left, x(s.t)), cy: y(s.axis), r: 3, class: "atlas-untimed"}));
  for (const p of model.trip.points) {
    svg.appendChild(el("circle", {cx: x(p.t), cy: y(p.axis), r: 3.8, class: "atlas-point", "data-stop": p.stop_id}))
      .append(el("title", {}, `${p.name}: scheduled ${clock(p.scheduled)}, ${p.measure === "arrival" ? "arrived" : "left"} ${clock(p.t, true)}`));
  }
  host.replaceChildren(svg);
  // The cursor's height at a time: on the estimated line.
  const pts = model.trip.points;
  const at = t => {
    let i = pts.findLastIndex(p => p.t <= t);
    if (i < 0) i = 0;
    const a = pts[i], b = pts[i + 1] ?? a, u = Math.max(0, Math.min(1, (t - a.t) / ((b.t - a.t) || 1)));
    return y(a.axis + (b.axis - a.axis) * u);
  };
  return {left, width: right - left, y: at, min: start, max: end};
}

// The story's time as one line, for a phone: a tick for each timed stop, in
// the shape of its result (circle on time, triangle early, square late),
// and the first and last time at the ends. The slider lies across it.
export function drawStoryStrip(host, model, {width, height = 44, date = null} = {}) {
  const clock = (s, seconds = false) => clockFace(date, s, seconds);
  // The trip's first and last time stand at the two ends of the line itself,
  // as in the reference design's phone frame ("8:35 ---- 9:53").
  const left = 52, right = width - 52, y0 = 22;
  const {start, end} = model;
  const x = t => left + (right - left) * (t - start) / ((end - start) || 1);
  const svg = el("svg", {viewBox: `0 0 ${width} ${height}`, height, role: "img",
    "aria-label": `Time of trip ${model.trip.trip_id}, from ${clock(start)} to ${clock(end)}, with a tick at each of its ${model.trip.points.length} timed stops`});
  svg.append(el("line", {x1: left, x2: right, y1: y0, y2: y0, class: "atlas-strip"}));
  for (const p of model.trip.points) {
    const cx = x(p.t), cls = `atlas-strip-stop atlas-strip-${p.result === "late" ? "late" : p.result === "early" ? "early" : "ok"}`;
    const mark = p.result === "late" ? el("rect", {x: cx - 4, y: y0 - 4, width: 8, height: 8, class: cls, "data-stop": p.stop_id})
      : p.result === "early" ? el("path", {d: `M${cx} ${y0 - 5}L${cx + 5} ${y0 + 4}L${cx - 5} ${y0 + 4}Z`, class: cls, "data-stop": p.stop_id})
      : el("circle", {cx, cy: y0, r: 4, class: cls, "data-stop": p.stop_id});
    svg.appendChild(mark).append(el("title", {}, `${p.name}: ${p.measure === "arrival" ? "arrived" : "left"} ${clock(p.t, true)}`));
  }
  svg.append(el("text", {x: 0, y: y0 + 5, class: "atlas-tick"}, clock(start)), el("text", {x: width, y: y0 + 5, "text-anchor": "end", class: "atlas-tick"}, clock(end)));
  host.replaceChildren(svg);
  return {left, width: right - left, y: () => y0, min: start, max: end};
}

// The fleet chart: how many buses were reporting through the day.
// `series` is [[seconds, buses], ...].
export function drawFleetChart(host, series, {width, height = 101, narrow = false, min, max, date = null} = {}) {
  const left = 10, right = width - 14;
  const x = t => left + (right - left) * (t - min) / ((max - min) || 1);
  const peak = Math.max(1, ...series.map(r => r[1]));
  const svg = el("svg", {viewBox: `0 0 ${width} ${height}`, height, role: "img",
    "aria-label": `Buses reporting through the day, at most ${peak} at once`});
  for (let i = 0; i < 4; i++) svg.append(el("line", {x1: left, x2: right, y1: 12 + i * 22, y2: 12 + i * 22, class: "atlas-grid"}));
  const step = narrow ? 14400 : 7200;
  for (const u of wallTicks(date, min, max, step)) {
    if (u < max) svg.append(el("text", {x: x(u), y: 96, "text-anchor": "middle", class: "atlas-tick"}, `${clockFace(date, u)}${isPM(date, u) ? "pm" : "am"}`));
  }
  const pts = series.map(([u, n]) => [x(u), 78 - 63 * n / peak]);
  svg.append(el("polygon", {points: `${left},78 ${pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ")} ${right},78`, class: "atlas-area"}));
  svg.append(el("polyline", {points: pts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" "), class: "atlas-area-line", fill: "none"}));
  host.replaceChildren(svg);
  return {left, width: right - left, y: () => 47, min, max, peak};
}
