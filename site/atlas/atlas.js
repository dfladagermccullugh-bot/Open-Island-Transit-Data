// The Service Atlas on the Replay page: the islands with the day's buses on
// them, and a trip story told along one route.
//
// It opens over the Replay page when a reader asks for it (the "3D view"
// button, a story link, or an address with ?view=3d, ?view=flat or
// ?story=<id>) and loads nothing before that. The replay page stays
// underneath, unchanged, and "Street map" goes back to it at the same moment.
//
// Two ways to draw, one view. The islands are drawn either as a flat relief
// map (relief.js: one picture and a 2D canvas, no WebGL) or as a 3D model
// (scene.js with three.js, about 3.3 MB, loaded only when asked for). Both
// give the view the same handles, so the clock, the panel, the chart, the
// evidence and the address do not know which one draws. A trip story opens
// on the flat map; the 3D model is one press away and says what it loads.
// An address that names a way to draw (view=3d, view=flat) is taken as
// asked. With the page's switch window.OITD_ATLAS_FLAT off, there is only
// the 3D model, as before the flat map was added.
//
// A trip story opens on a short screen, the summary (summary.js): which trip
// this is, the time, where the bus was and how far behind it was, on a quiet
// map. Everything else here is the expanded view, one press away, at the
// same second. An address names the expanded view by its way to draw
// (view=flat, view=3d); a plain story address is the summary. The summary
// is a third thing a canvas can be made for ("summary" beside "flat" and
// "3d", setKind below), so expanding, collapsing, Back and Forward go
// through the one tested change of the way to draw. With the page's switch
// window.OITD_ATLAS_SUMMARY off, a story opens on the expanded flat map.
//
// Two views share one clock, one scene and one panel:
//
//   story   one trip of one day, from a file that does not expire
//           (site/atlas/stories/<id>.json, scripts/atlas_story.py): its
//           chapters, its timetable stops, the trips near it, and the
//           records behind every figure ("Trip evidence")
//   fleet   every bus of one of the replay days (data/views/replay/)
//
// Where a bus is drawn follows the Replay page's rule (replay-clock.js). The
// story's own bus moves along its route shape between its reports; it never
// runs past the next report, and stands still across a gap.
//
// The address holds the view: ?story=<id> or ?view=3d, t (real seconds since
// Pacific midnight of the day: a label is the wall clock of that day, see
// pacific.js), bus, cam and evidence; or, with the page's switch
// window.OITD_ATLAS_LINKS on, a stop record (?rec=, record-view.js), which
// comes before a story or a bus. The part after # stays the replay day.
//
// One whole second. Play moves the clock in fractions of a second, so that
// the buses move smoothly. Everything that is read off the clock (a stop's
// result, the chapter, the words for a screen reader, the address, the time
// handed to the 2D page) is read at its whole second, rounded down
// (replay-clock.js, wholeSecond): a departure at 9:39:45 is not counted at
// 9:39:44.96, in either view.
//
// The address and the view. A change the reader makes is written to the
// address after the view has changed, never before, and Back or Forward
// only reads the address: showing what an entry asks for does not rewrite
// that entry with what was on screen before. Reading is one piece of work
// (restore below): it may wait for a file or for the 3D model, and until it
// has ended nothing is written, by any part of the view. The view takes one
// history step of its own (closing the evidence it opened is one step
// back); until the browser has taken it, nothing is written (stepBack below).
//
// The day under a story. The part after # names the 2D page's day. A story
// leaves it as its entry has it; the fleet names its own day there. While
// the view is open it changes the page's day without a write to the address
// (ctx.setDay), so an entry never gets the day of the entry beside it.
//
// One way to draw on its way at a time. A request for the other way to draw
// (the 3D model may take a while) is given up by any later request and by
// any navigation, also one that asks for the way to draw now on screen: its
// hidden canvas goes at once, and what arrives for it later is thrown away.

import {HOLD_S, INTERPOLATE_S, dayFile, decodeDay, indexAt, lastTimed, sampleBus, wholeSecond} from "../replay-clock.js";
import {RESULT_WORDS, h, json, longDate, plotLabel, routeSlug, routeTitle, shortDate, sourceName} from "../lib.js";
import {fill, icon, makeLabels} from "./labels.js";
import {makeProjection, simplify} from "./project.js";
import {drawFleetChart, drawStoryChart, drawStoryStrip, storyModel} from "./timeline.js";
import {clockFace, elapsedAt, isPM, zoneMark} from "../pacific.js";

const VENDOR = new URL("../vendor/", import.meta.url);
const THREE = new URL("three-0.187.0/three.js", VENDOR).href;
const GEO = new URL("atlas-geo-1/", VENDOR).href;
const RELIEF = new URL("atlas-relief-1/", VENDOR).href;
const STORIES = new URL("stories/", import.meta.url).href;
const CSS = new URL("atlas.css", import.meta.url).href, SUMMARY_CSS = new URL("summary.css", import.meta.url).href, RECORD_CSS = new URL("record.css", import.meta.url).href, ABOUT_CSS = new URL("about.css", import.meta.url).href, LOST_CSS = new URL("lost.css", import.meta.url).href;
export const DEFAULT_STORY = "2026-12-14-1155179";

const clamp = (a, lo, hi) => Math.max(lo, Math.min(a, hi));
const mix = (a, b, t) => a + (b - a) * t;
const bearing = (a, b) => Math.atan2(a[1] - b[1], b[0] - a[0]);
const pad = n => String(Math.floor(n)).padStart(2, "0");
// Clock labels are the Pacific wall clock of a service date (pacific.js, F2):
// "9:22", "9:22:49", "AM". The seconds of the view are real seconds from
// Pacific midnight, so on the two days a year that the clocks change, a label
// is not the elapsed seconds read as hours. `date` null: no day is known, and
// the seconds are read as hours, as before F2. A precise label (with its
// seconds) in the hour that happens twice adds its zone: "1:30:00 AM PDT".
const timeOn = (date, t, sec = false) => clockFace(date, t, sec);
const periodOn = (date, t) => (isPM(date, t) ? "PM" : "AM");
const fmtOn = (date, t, sec = false) => `${timeOn(date, t, sec)} ${periodOn(date, t)}${sec ? zoneMark(date, t) : ""}`;
// "7 min 45 sec", "50 seconds".
const duration = s => (Math.abs(s) < 60 ? `${Math.abs(Math.round(s))} seconds` : `${Math.floor(Math.abs(s) / 60)} min ${Math.round(Math.abs(s)) % 60} sec`);
const signedMinutes = s => `${s >= 0 ? "+" : "−"}${(Math.abs(s) / 60).toFixed(1)}`;

// Whether this browser can draw the 3D model at all. Asked once: each
// question makes a graphics context, and a browser gives out only a few.
let drawable = null;
export function canDraw() {
  if (drawable == null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      drawable = gl != null;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch (e) {
      drawable = false;
    }
  }
  return drawable;
}
// What a reader chose for this device: "3d" when they asked to start trip
// stories in the 3D model. Nothing else is kept.
const PREF = "oitd-atlas-map";
const pref = () => { try { return localStorage.getItem(PREF) === "3d" ? "3d" : null; } catch (e) { return null; } };
const setPref = v => { try { if (v) localStorage.setItem(PREF, v); else localStorage.removeItem(PREF); } catch (e) { /* no storage: nothing is remembered */ } };

const ICONS = {
  info: "M12 10v7m0-11v.5", close: "M6 6l12 12m0-12L6 18", plus: "M4 12h16M12 4v16", minus: "M4 12h16",
  fit: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6", tilt: "M2 18 8 7l3 4 4-7 7 14ZM8 18l3-7", tree: "M12 2 5 12h3l-5 6h18l-5-6h3ZM12 18v4",
  expand: "M4 4l6 6M4 10V4h6m4 16h6v-6m-6 0 6 6", chart: "M4 19h16M6 15v-5m6 5V4m6 11V8",
  follow: "M12 2v4m0 12v4M2 12h4m12 0h4M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  film: "M2 6h13v12H2z M15 10l7-4v12l-7-4", map: "M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2ZM9 3v15m6-12v15",
  back: "M5 5v14M19 5 8 12l11 7Z", forward: "M19 5v14M5 5l11 7-11 7Z", play: "M6 4 19 12 6 20Z", pause: "M6 4h4v16H6zm8 0h4v16h-4z",
  next: "M4 12h16m-7-7 7 7-7 7", down: "M5 9l7 7 7-7", up: "M5 15l7-7 7 7", flat: "M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2Z",
  dots: "M5 17a1 1 0 1 0 .01 0M10 12a1 1 0 1 0 .01 0M14 14a1 1 0 1 0 .01 0M19 7a1 1 0 1 0 .01 0", cube: "M12 3 4 7.5v9L12 21l8-4.5v-9ZM4 7.5l8 4.5 8-4.5M12 12v9",
};
const FILLED = new Set(["play", "pause", "back", "forward"]);
const ic = k => icon(ICONS[k], {filled: FILLED.has(k)});

// What a timed stop said, with a shape as well as a color (as the 2D page's
// bus markers): 0 on time, 1 early, 2 late, 3 not timed.
const STATES = [
  {key: "on-time", word: "On time", shape: '<circle cx="8" cy="8" r="6"/>'},
  {key: "early", word: "Early", shape: '<path d="M8 1.6 14.9 13.6H1.1z"/>'},
  {key: "late", word: "Late", shape: '<rect x="2.4" y="2.4" width="11.2" height="11.2" rx="1.6"/>'},
  {key: "untimed", word: "Not timed", shape: '<circle cx="8" cy="8" r="4.75" fill="none" stroke="currentColor" stroke-width="2.5"/>'},
];
const STATE_OF = {on_time: 0, early: 1, late: 2};
function stateMark(s) {
  const span = h("span", {class: `atlas-mark atlas-${s.key}`, "aria-hidden": "true"});
  span.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" focusable="false">${s.shape}</svg>`;
  return span;
}
const statePill = s => h("span", {class: `atlas-status atlas-${s.key}`}, stateMark(s), s.word);

// Places named on the model, in scene coordinates (the terrain's own, see
// site/vendor/atlas-geo-1/): towns and waters of the reference design.
const TOWNS = [["Oak Harbor", 317, 273], ["Coupeville", 286, 360], ["Freeland", 415, 610], ["Clinton", 554, 657], ["Langley", 490, 576],
  ["Stanwood", 578, 343], ["Everett", 685, 653], ["Mount Vernon", 572, 123], ["Greenbank", 364, 473]];
const WATERS = [["Penn Cove", 305, 354], ["Admiralty Inlet", 228, 396], ["Holmes Harbor", 416, 552], ["Saratoga Passage", 399, 426],
  ["Possession Sound", 583, 630], ["Utsalady Bay", 477, 304], ["Skagit Bay", 387, 254], ["Port Townsend Bay", 158, 499]];

const SPEEDS = [1, 10, 30, 60, 120, 300, 600];
const CAVEAT = "Times are estimates from GPS reports. The map shows when the delay changed, not why.";
const MODEL_SIZE = "about 3.3 MB";
// The phone layout of a trip story on the flat map: one page, with the map
// under the title and a bar with the slider and Play that stays in reach.
// Off: on a phone the story keeps the panel over the map, as in the 3D model.
const PHONE_STORY = true;
const NO_GL = "This browser cannot draw the 3D model (it needs WebGL 2).";
const ISLANDS = [["Whidbey", 150, 258, false], ["Camano", 462, 318, true]];
const EST = "Estimated from GPS";
const NAV = [["Overview", "index.html"], ["Routes", "routes.html"], ["Stops", "stops.html"], ["Trends", "ontime.html"],
  ["Compare", "compare.html"], ["Replay", "replay.html"], ["Data & docs", "docs.html"]];

// The 3D scene's code, loaded with the 3D model and never for the flat map;
// and the flat map's code, loaded with the flat map and never for the 3D
// model. A retry asks under a new address.
let sceneTries = 0, reliefTries = 0;
function loadScene() {
  return import(sceneTries ? `./scene.js?retry=${sceneTries}` : "./scene.js").catch(e => { sceneTries += 1; throw e; });
}
function loadRelief() {
  return import(reliefTries ? `./relief.js?retry=${reliefTries}` : "./relief.js").catch(e => { reliefTries += 1; throw e; });
}
// A stylesheet is loaded once. A load that fails is forgotten, with its
// <link>, so that the next opening asks the server again.
const sheets = new Map();
function loadSheet(href) {
  if (!sheets.has(href)) sheets.set(href, new Promise((done, fail) => {
    const link = h("link", {rel: "stylesheet", href, "data-atlas": ""});
    link.addEventListener("load", done);
    link.addEventListener("error", () => {
      link.remove();
      sheets.delete(href);
      fail(new Error("the view's styles could not be loaded"));
    });
    document.head.append(link);
  }));
  return sheets.get(href);
}
const loadCss = () => loadSheet(CSS);
// The story's opening screen: its code and its styles, loaded with it only.
let summaryTries = 0;
function loadSummary() {
  return Promise.all([import(summaryTries ? `./summary.js?retry=${summaryTries}` : "./summary.js"), loadSheet(SUMMARY_CSS)]).then(v => v[0], e => { summaryTries += 1; throw e; });
}
// A stop record (F2, behind window.OITD_ATLAS_LINKS): the reader, its
// requests, the navigation owner, the record's own column and its styles,
// loaded with a record only. The reader is one module for the view and the
// navigator (no retry address for it: a second copy would keep a second memory).
// It is therefore fetched before anything imports it: a browser may remember
// an import that failed, and Try again could then never succeed in place. It
// was a second step before, under the files that import it, so nothing waits longer.
let recordTries = 0;
function loadRecordCode() {
  const q = recordTries ? `?retry=${recordTries}` : "";
  return fetch(new URL("record-reader.js", import.meta.url)).then(r => { if (!r.ok) throw new Error("the record reader could not be loaded"); })
    .then(() => Promise.all([import(`./record-view.js${q}`), import(`./record-nav.js${q}`), import(`./record-io.js${q}`), import("./record-reader.js"), loadSheet(RECORD_CSS)]))
    .then(([view, nav, io, reader]) => ({view, nav, io, reader}), e => { recordTries += 1; throw e; });
}
// The four keys of a stop record's address (record-reader.js), in any letters:
// an address with one of them asks for a record, also when it is damaged.
const RECORD_KEYS = ["rec", "stop", "fp", "rv"];
const linksOn = () => window.OITD_ATLAS_LINKS === true;
// What a stop record's address names, read without the record's own code (it
// may be what did not load): {date, trip, seq, stop}, or null when `rec` is not
// date~trip~stop position. Shown as the request, never as a checked record.
export function requestedRecord(href) {
  const q = new URL(href).searchParams, [, date, trip, seq] = /^([^~]+)~([\w.:-]{1,64})~(\d{1,4})$/.exec(q.get("rec")) ?? [];
  return realDay(date) ? {date, trip, seq: +seq, stop: /^[\w.:-]{1,64}$/.exec(q.get("stop") ?? "")?.[0] ?? null} : null;
}
// The map that is not there: a stop record stays readable when no map could be
// loaded, so the view goes on with this in the map's place. It draws nothing,
// and every place falls on one point. "Try the map again" puts a map here.
const NOWHERE = {project: () => [0, 0], metersPerUnit: 1};
function noWorld() {
  const each = (names, f) => Object.fromEntries(names.split(" ").map(k => [k, f]));
  return {kind: "none", maxK: 1, unitPerMinute: 1, ...each("render resize setLook dispose setNetwork setFeatured setPick setStops setPillars setReports details loseContext info", () => {}),
    ...each("k kOf distOf", () => 1), ...each("frame fit", () => ({x: 0, z: 0, dist: 1})), screen: () => [0, 0, false], spread: at => at, scaleLength: () => ({px: 0, meters: 0, label: ""})};
}
// The drawing library. A browser may remember a module that failed to load
// under its address, so a retry asks under a new one.
let threeTries = 0;
function loadThree() {
  return import(threeTries ? `${THREE}?retry=${threeTries}` : THREE).catch(e => { threeTries += 1; throw e; });
}
// Whether a text is a date of the calendar: "2026-12-14".
const realDay = text => {
  const d = new Date(`${text}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(+d) && d.toISOString().slice(0, 10) === text;
};
// The day an address names after "#", or null: "2026-12-14".
// A part after "#" that cannot be decoded ("#%") names no day.
const hashDay = () => {
  let text = "";
  try { text = decodeURIComponent(location.hash.slice(1)); } catch (e) { return null; }
  return realDay(text) ? text : null;
};

// What the address asks for: {story, view, kind, t, bus, cam, evidence, etrip, gps}.
//   kind  what the address names: "3d" or "flat" (a way to draw the expanded
//         view), "summary" (a story's opening screen), or null
//   view  true when it asks for the view without a story (the fleet)
//   gps   true when it asks for the GPS reports of the story's bus
//   rec   true when the address asks for a stop record (F2, with the page's
//         switch window.OITD_ATLAS_LINKS on): a record beats a story and a
//         bus, which are then not read; `kind` is its way to draw when it names one
export function readAddress(url = location.href) {
  const q = new URL(url).searchParams;
  if (linksOn() && [...q.keys()].some(k => RECORD_KEYS.includes(k.toLowerCase()))) {
    const view = q.get("view"), t = q.get("t") != null && /^\d+(\.\d+)?$/.test(q.get("t")) ? wholeSecond(+q.get("t")) : null;
    return {story: null, view: false, kind: ["3d", "flat"].includes(view) ? view : null, t, bus: "", cam: null, evidence: null, etrip: null, gps: false, rec: true};
  }
  const num = k => (q.get(k) != null && q.get(k) !== "" && Number.isFinite(+q.get(k)) ? +q.get(k) : null);
  const id = q.get("story"), story = id && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id) ? id : null, t = num("t");
  // Only a story has a summary: "view=summary" with no story names nothing.
  const kind = ["3d", "flat"].includes(q.get("view")) ? q.get("view") : q.get("view") === "summary" && story ? "summary" : null;
  return {
    story,
    // A time is a whole second of the day: "34784.96" asks for 34784.
    view: kind != null, kind, t: t != null && t >= 0 ? wholeSecond(t) : null, bus: q.get("bus") ?? "",
    cam: ["follow", "ride", "overview", "columns"].includes(q.get("cam")) ? q.get("cam") : null,
    evidence: num("evidence"), etrip: q.get("etrip"), gps: q.get("gps") === "1",
  };
}
// The story's bus along its route shape. `reports` are [{t, x, z}] made under
// the story's trip; `path` the shape in scene coordinates. Each report is
// matched to the nearest point of the shape at or after the one before it, so
// the bus never runs backwards; between two reports at most INTERPOLATE_S
// apart it moves along the shape, and across a longer gap it stays put.
export function alongShape(path, reports) {
  const dist = [0];
  for (let i = 1; i < path.length; i++) dist.push(dist[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  let prev = 0;
  const snap = reports.map(({t, x, z}) => {
    let best = Infinity, pos = 0;
    for (let i = 1; i < path.length; i++) {
      const [a, b] = path[i - 1], dx = path[i][0] - a, dz = path[i][1] - b;
      const u = clamp(((x - a) * dx + (z - b) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const d = mix(dist[i - 1], dist[i], u);
      const err = Math.hypot(a + u * dx - x, b + u * dz - z) + Math.max(0, Math.abs(d - prev) - 8) * .32;
      if (err < best) { best = err; pos = d; }
    }
    prev = Math.max(prev, pos);
    return [t, prev];
  });
  const times = snap.map(s => s[0]);
  const point = d => {
    const i = clamp(indexAt(dist, d), 0, path.length - 2), u = clamp((d - dist[i]) / (dist[i + 1] - dist[i] || 1), 0, 1);
    return [mix(path[i][0], path[i + 1][0], u), mix(path[i][1], path[i + 1][1], u)];
  };
  // {p: [x, z], ang, d, held} at a time, or null outside the reports.
  function at(t) {
    const i = indexAt(times, t);
    if (i < 0 || t - times[i] > HOLD_S) return null;
    const next = snap[i + 1];
    const moving = next != null && next[0] - snap[i][0] <= INTERPOLATE_S;
    const d = moving ? mix(snap[i][1], next[1], (t - snap[i][0]) / (next[0] - snap[i][0])) : snap[i][1];
    return {p: point(d), ang: bearing(point(d - 1.4), point(d + 1.4)), wide: bearing(point(d - 6), point(d + 7)), d, held: !moving};
  }
  return {at, length: dist.at(-1), snap};
}

// openAtlas(ctx): build the Atlas over the page and return its controller.
//   ctx.mapData     the route map (routes with paths, as the 2D page reads it)
//   ctx.days        the replay days, oldest first
//   ctx.day()       the day the 2D page shows
//   ctx.setDay(d, {quiet})
//                   change the 2D page's day (the fleet's day follows it).
//                   quiet: the page writes nothing to the address for it;
//                   the open view always asks so, because it owns the address
//   ctx.flat        false: the flat map is switched off (only the 3D model)
//   ctx.signal      aborted when the opening is given up (Back while it
//                   loads, or Cancel): the view then takes away all it made
//                   and writes nothing to the address or the page
//   ctx.cancel()    the loading screen's Cancel button
//   ctx.onLeave()   called when the Atlas has gone from the screen and the
//                   address is written; returns a number for handBack
//   ctx.handBack(n, {failure, opened, day, t, held})
//                   the 2D page takes over at that day and whole second
//                   (when its replay holds the day) and says what it shows
export async function openAtlas(ctx) {
  if (ctx.signal?.aborted) return null;
  const opener = document.activeElement;
  // "atlas-starting": the frame is laid out out of sight until it is ready,
  // so that nothing is seen to move while it fills. The loading screen has
  // the one control that works meanwhile: Cancel (also the Escape key).
  const flatOn = ctx.flat !== false;
  // The story's opening screen (the summary) is switched on with the flat map, whose canvas it uses.
  const summaryOn = flatOn && window.OITD_ATLAS_SUMMARY !== false;
  const root = h("div", {class: "atlas-root atlas-starting", role: "region", "aria-label": flatOn ? "Replay on the island map" : "3D replay"});
  const loadingText = h("span", {class: "atlas-micro", role: "status"}, flatOn ? "Loading the map…" : "Loading the 3D view…");
  const cancelBtn = h("button", {type: "button", class: "atlas-cancel"}, "Cancel");
  const loading = h("div", {class: "atlas-loading"}, h("strong", {}, "Island Transit Data"), loadingText, ctx.cancel ? cancelBtn : null);
  cancelBtn.addEventListener("click", () => ctx.cancel());
  loading.addEventListener("keydown", e => { if (e.key === "Escape" && ctx.cancel) { e.preventDefault(); ctx.cancel(); } });
  root.append(loading);
  const sayLoading = text => { loadingText.textContent = text; };
  // Everything else on the page is out of reach while the Atlas covers it.
  let hidden = [];
  function mount() {
    hidden = [...document.body.children].filter(n => n !== root && !n.inert && n.tagName !== "SCRIPT");
    document.body.append(root);
    for (const n of hidden) n.inert = true;
    document.documentElement.classList.add("atlas-open");
    if (ctx.cancel) cancelBtn.focus({preventScroll: true});
  }

  let closed = false, opened = false, world = null, raf = 0, cleanups = [];
  // What the address asked for, worked out when the view fails before it has anything to show.
  let pre = null;
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); };
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const mobile = () => innerWidth <= 760;
  // A phone screen too short for a row of controls over a route that runs
  // north to south: the controls stand at the two sides of the small map
  // instead (atlas.css, data-tools="side"), and the route has its height.
  const shortScreen = matchMedia("(max-height: 640px)");
  const sideTools = () => placed === "rail-phone" && shortScreen.matches;
  const isDark = () => document.body.classList.contains("quarto-dark");

  // The Atlas goes: by its "2D view" button, by Back, because it failed, or
  // (abandoned) because its opening was given up before it showed anything.
  async function close({failure = null, fromHistory = false, abandoned = false} = {}) {
    if (closed) return;
    // The entry being left keeps the latest moment, so Back returns to it.
    if (!fromHistory && !failure && !abandoned) saveAddress();
    closed = true;
    swap?.ctl.abort();
    swap = null;
    // A stop record still being read is given up (V3).
    recNav?.leave();
    cancelAnimationFrame(raf);
    for (const undo of cleanups) undo();
    world?.dispose();
    world = null;
    root.remove();
    for (const n of hidden) n.inert = false;
    document.documentElement.classList.remove("atlas-open");
    // An opening that was given up leaves nothing behind: no step in the
    // history, no change to the 2D page, no line under its button.
    if (abandoned) return;
    // A step back of the view's own lands first, so that what is written
    // next is written to the right entry.
    if (step) await step.done;
    // The 2D page takes over at the same day and whole second, when its
    // replay still holds that day. If it does not, the page keeps its own day
    // and says which day and time the view had and which it shows
    // (ctx.handBack): no other day is shown as this one, and "the same day
    // and time" is said only when the page is in fact there.
    const day = S.day ?? S.wantedDay ?? pre?.day ?? null;
    const [lo, hi] = bounds();
    const t = hi > lo && Number.isFinite(S.t) ? sec() : S.askedT ?? pre?.t ?? null;
    const held = day != null && ctx.days.includes(day);
    // A stop record that did not open is offered again under the 3D button.
    const again = failure && readAddress().rec ? location.href : null;
    if (!fromHistory) {
      const url = new URL(location.href);
      for (const k of ["view", "story", "t", "bus", "cam", "evidence", "etrip", "gps"]) url.searchParams.delete(k);
      // The parts of a stop record's address go too, in any letters (F2, with the switch on).
      if (linksOn()) for (const k of [...url.searchParams.keys()]) if (RECORD_KEYS.includes(k.toLowerCase())) url.searchParams.delete(k);
      // The address names the day the page shows: the view's day when the
      // replay holds it (the page takes it over, ctx.handBack), else the
      // page's own, not a day it does not have.
      if (day != null) url.hash = held ? `#${day}` : ctx.day() ? `#${ctx.day()}` : "";
      // Leaving is a step of its own, so Back returns to the 3D view. A view
      // that failed leaves no step to come back to.
      if (failure) history.replaceState(null, "", url); else history.pushState(null, "", url);
    }
    const leave = ctx.onLeave?.();
    // The focus goes back to what opened the view, or to its button, at once:
    // the page's clock may still wait for its day's file.
    const back = opener instanceof HTMLElement && opener.isConnected && opener !== document.body && !opener.disabled ? opener : document.getElementById("atlas-open");
    if (back) { back.disabled = false; back.focus({preventScroll: true}); }
    await ctx.handBack?.(leave, {failure, opened, day, t, held, again});
  }
  ctx.signal?.addEventListener("abort", () => close({abandoned: true}), {once: true});

  // --- the frame ---------------------------------------------------------------

  const mark = (() => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 44 39");
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("class", "atlas-logo");
    s.innerHTML = '<path d="M3 31 17 7Q20 2 24 7L28 14" class="a"/><path d="M11 35 23 15" class="b"/><path d="M21 35 31 19Q37 12 41 21M31 35 40 22" class="a"/>';
    return s;
  })();
  const navLinks = () => NAV.map(([text, href]) => h("a", {href, "aria-current": href === "replay.html" ? "page" : null}, text));
  const status = h("span", {class: "atlas-collector"});
  const aboutBtn = h("button", {type: "button", class: "atlas-circle", "aria-label": "About this map"}, ic("info"));
  const exitBtn = flatOn
    ? h("button", {type: "button", class: "atlas-exit", "aria-label": "Street map: back to the replay page"}, ic("flat"), h("span", {}, "Street map"))
    : h("button", {type: "button", class: "atlas-exit", "aria-label": "2D view: back to the flat replay"}, ic("flat"), h("span", {}, "2D", h("span", {class: "atlas-full-word"}, " view")));
  const header = h("header", {class: "atlas-header"},
    h("a", {class: "atlas-brand", href: "index.html", "aria-label": "Island Transit Data, home"}, mark, h("span", {}, "Island Transit ", h("em", {}, "Data"))),
    h("nav", {class: "atlas-nav", "aria-label": "Sections"}, ...navLinks()),
    h("div", {class: "atlas-actions"},
      h("details", {class: "atlas-menu"}, h("summary", {}, "Menu"), h("nav", {"aria-label": "Sections"}, ...navLinks())),
      status, aboutBtn, exitBtn));

  // The canvas of the way of drawing in use: a new one for each (a canvas
  // that gave its 3D context back cannot draw in 2D, or the other way).
  const CANVAS_WORDS = {
    "3d": "3D model of Whidbey and Camano Islands with the buses. Drag to turn it and scroll to zoom. The panel and the lists beside it give the same buses and stops as text.",
    flat: "Relief map of Whidbey and Camano Islands with the buses, north up and to scale. Drag to move it and scroll to zoom. The panel and the lists beside it give the same buses and stops as text.",
    summary: "Relief map of Whidbey and Camano Islands, north up, with the route of this trip and the place of its bus at this time. The trip evidence lists every timed stop as text.",
  };
  // The summary's map does not move and takes no keys: it is a picture, not a stop of the Tab key.
  const newCanvas = kind => h("canvas", {class: `atlas-canvas${kind === "3d" ? "" : " atlas-flat"}`, role: "img", tabindex: kind === "summary" ? "-1" : "0", "aria-label": CANVAS_WORDS[kind]});
  let canvas = null;
  const labelLayer = h("div", {class: "atlas-labels"});
  // The story's stops on the flat map: one target for each, also where two
  // stops are closer together than a pointer can tell apart.
  const handleLayer = h("div", {class: "atlas-handles"});
  const tool = (key, label, extra = {}) => h("button", {type: "button", "aria-label": label, title: label, ...extra}, ic(key));
  const needle = (() => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 20 20");
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("class", "atlas-needle");
    s.innerHTML = '<path d="M10 0 17 19 10 14 3 19Z"/>';
    return s;
  })();
  const T = {
    compass: h("button", {type: "button", class: "atlas-compass atlas-paper", "aria-label": "Point north", title: "Point north"}, "N", needle),
    zin: tool("plus", "Zoom in"), zout: tool("minus", "Zoom out"), fit: tool("fit", "Frame the whole route", {class: "atlas-desk-only atlas-fit"}),
    towers: tool("chart", "Show delay columns at stops", {"aria-pressed": "false"}), tilt: tool("tilt", "Toggle overhead view"),
    detail: tool("tree", "Toggle miniature scenery", {"aria-pressed": "true", class: "active"}), full: tool("expand", "Full screen", {class: "atlas-desk-only"}),
    reports: tool("dots", "Show the GPS reports of this bus", {"aria-pressed": "false"}),
    follow: tool("follow", "Follow the bus", {"aria-pressed": "false", class: "atlas-rail-phone-only"}),
  };
  // The way to draw: the flat map or the 3D model.
  const K = {
    flat: h("button", {type: "button", "aria-pressed": "false", "data-kind": "flat"}, ic("flat"), h("span", {}, "Flat", h("span", {class: "atlas-full-word"}, " map"))),
    model: h("button", {type: "button", "aria-pressed": "false", "data-kind": "3d", "aria-describedby": "atlas-kind-help"}, ic("cube"), h("span", {}, "3D", h("span", {class: "atlas-full-word"}, " model"))),
  };
  const kindHelp = h("span", {class: "atlas-visually-hidden", id: "atlas-kind-help"});
  const kinds = h("div", {class: "atlas-kinds atlas-paper", role: "group", "aria-label": "Map type", hidden: !flatOn}, K.flat, K.model, kindHelp);
  // On the flat map north is always up: a mark, not a control.
  const north = h("div", {class: "atlas-north atlas-paper", hidden: true}, h("span", {"aria-hidden": "true"}, "N ↑"), h("span", {class: "atlas-visually-hidden"}, "North is up"));
  const tools = h("div", {class: "atlas-tools"}, kinds, T.compass, north,
    h("div", {class: "atlas-tray atlas-paper"}, T.zin, T.zout, T.fit),
    h("div", {class: "atlas-tray atlas-paper"}, T.follow, T.towers, T.reports, T.tilt, T.detail, T.full));
  const C = {
    follow: h("button", {type: "button", "aria-pressed": "false"}, ic("follow"), "Follow bus"),
    ride: h("button", {type: "button", "aria-pressed": "false"}, ic("film"), "Ride along"),
    overview: h("button", {type: "button", "aria-pressed": "false"}, ic("map"), "Overview"),
  };
  const cams = h("div", {class: "atlas-cams atlas-paper", role: "group", "aria-label": "Camera"}, C.follow, C.ride, C.overview);
  const modes = h("div", {class: "atlas-modes atlas-paper", role: "group", "aria-label": "What to replay"});
  // A div with a role, not <aside> or <main>: the site's theme places and colors
  // those tags by name, some of it marked !important.
  const panel = h("div", {class: "atlas-panel atlas-paper", role: "complementary", "aria-label": "This moment"});
  const note = h("p", {class: "atlas-note atlas-paper", role: "status", hidden: true});
  // For a screen reader: the stop, its time and its result, said once after
  // a step the reader takes in a story. Nothing is said while Play runs.
  const spoken = h("p", {class: "atlas-visually-hidden atlas-spoken", "aria-live": "polite"});
  let speak = false;
  // The limit of what the picture says, always in view in the story.
  const caveat = h("p", {class: "atlas-caveat atlas-paper", hidden: true}, CAVEAT);
  // On the flat map: what the line and the marks mean, and a scale bar.
  const legend = h("div", {class: "atlas-legend atlas-paper", hidden: true});
  const scaleBar = h("div", {class: "atlas-scale", hidden: true, role: "img"}, h("i", {}), h("span", {}));
  // Where several stops share one target (a phone): the list to choose from.
  const chooser = h("div", {class: "atlas-chooser atlas-paper", role: "group", "aria-label": "Stops here", hidden: true});
  // A stop record whose map did not load (Figma 70:6434 to 70:6701): what stands in the map's place.
  const maplessText = h("p", {role: "status"}), mapAgain = h("button", {type: "button", class: "atlas-text-btn", "data-key": "map-retry"});
  const mapless = h("div", {class: "atlas-mapless", hidden: true}, h("div", {class: "atlas-mapless-say"}, h("h2", {}, "Map unavailable"), maplessText, mapAgain));
  const stage = h("div", {class: "atlas-stage", role: "main", "aria-label": "Map"}, labelLayer, handleLayer, tools, cams, modes, panel, note, caveat, legend, scaleBar, chooser, mapless);
  // A stop record whose code did not load (Figma 71:4204 to 71:4318): what the
  // link asks for, and the same request once more. Made here, with this file's
  // styles of its own (lost.css), because the record's column is part of what is missing.
  const lostTitle = h("h2", {tabindex: "-1"}), lostText = h("p", {}), lostAgain = h("button", {type: "button", class: "atlas-lost-again atlas-dark", "data-key": "record-retry"}, "Try again");
  const lostAsked = h("div", {class: "atlas-lost-asked"}), lostDay = h("a", {class: "atlas-lost-day", "data-key": "record-day"});
  const lostBox = h("div", {class: "atlas-lost", role: "main", "aria-label": "Stop record"}, lostAsked, h("div", {class: "atlas-lost-say"}, h("div", {role: "status"}, lostTitle, lostText), lostAgain, lostDay));

  // The clock shows the whole second: hours and minutes large, seconds beside them.
  const clockMain = document.createTextNode(""), clockSec = h("span", {class: "atlas-clock-sec"});
  const clockEl = h("span", {class: "atlas-clock-time"}, clockMain, clockSec), ampm = h("small", {});
  const B = {
    back: h("button", {type: "button", "aria-label": "Previous stop", title: "Previous stop"}, ic("back")),
    play: h("button", {type: "button", class: "atlas-play", "aria-label": "Play", title: "Play"}, ic("play")),
    forward: h("button", {type: "button", "aria-label": "Next stop", title: "Next stop"}, ic("forward")),
  };
  const speed = h("select", {"aria-label": "Playback speed", class: "atlas-speed"}, ...SPEEDS.map(v => h("option", {value: v, selected: v === 60 ? "" : null}, `${v}×`)));
  const chartTitle = h("div", {class: "atlas-micro", id: "atlas-chart-title"}), key = h("div", {class: "atlas-key"});
  const graph = h("div", {class: "atlas-graph"}), tip = h("div", {class: "atlas-tip", hidden: true});
  const spot = h("div", {class: "atlas-spot"}), scrub = h("div", {class: "atlas-scrub"}, spot);
  const range = h("input", {type: "range", class: "atlas-range", step: "1", "aria-labelledby": "atlas-chart-title"});
  const plot = h("div", {class: "atlas-plot"}, graph, tip, scrub, range);
  // The clock, the transport buttons and the chart are made once. Where they
  // sit depends on the layout (place below): in the dock under the map, or,
  // for a trip story on the flat map, in the rail beside it.
  const clockMicro = h("div", {class: "atlas-micro"}, "Replay / Pacific time");
  const clockBox = h("div", {class: "atlas-clock"}, clockEl, " ", ampm);
  const transport = h("div", {class: "atlas-transport", role: "group", "aria-label": "Playback"}, B.back, B.play, B.forward, speed);
  const timebox = h("div", {class: "atlas-timebox"}, clockMicro, clockBox, transport);
  // In the rail at a desk the clock and the transport share a line.
  const clockRow = h("div", {class: "atlas-clock-row"});
  // On a phone the transport and the chapter's name share the bar's one row.
  const barRow = h("div", {class: "atlas-bar-row"});
  const chartBox = h("div", {class: "atlas-chart"}, h("div", {class: "atlas-row"}, chartTitle, key), plot);
  const dock = h("section", {class: "atlas-dock", "aria-label": "Time"}, timebox, chartBox);
  // The rail's parts that are drawn again when what they say changes.
  const slot = name => h("div", {class: `atlas-slot atlas-slot-${name}`});
  const slots = {head: slot("head"), now: slot("now"), body: slot("body"), acts: slot("acts"), peek: slot("peek"), more: slot("more")};
  // On a phone: the bar that stays in reach (slider, Play) and the story under the map.
  const bar = h("div", {class: "atlas-bar", role: "group", "aria-label": "Time"});
  const storyBox = h("div", {class: "atlas-storybox", role: "region", "aria-label": "The story"});
  const foot = h("div", {class: "atlas-foot"});
  const about = h("dialog", {class: "atlas-dialog atlas-paper", "aria-labelledby": "atlas-about-title"});
  const evidence = h("dialog", {class: "atlas-dialog atlas-evidence atlas-paper", "aria-labelledby": "atlas-evidence-title"});
  root.append(header, stage, dock, about, evidence, spoken);

  // --- what is shown -------------------------------------------------------------

  const want = readAddress();
  // The service date that every clock label of the view is read on: the story's, the fleet's or the record's day.
  const today = () => S.day ?? S.wantedDay ?? null;
  const time = (t, sec = false) => timeOn(today(), t, sec);
  const period = t => periodOn(today(), t);
  const fmt = (t, sec = false) => fmtOn(today(), t, sec);
  const S = {
    mode: want.story ? "story" : "fleet", storyId: want.story, story: null, day: null, t: want.t ?? 0,
    playing: false, focus: want.bus, list: false, evidence: null,
    tracking: false, ride: false, towers: false, zoomed: false,
    // flat: the flat map's canvas draws (not the 3D model); summary: it shows
    // a story's opening screen; reports: the GPS layer is on.
    flat: false, summary: false, reports: want.gps,
  };
  let cam = {x: 430, z: 400, az: .18, el: 1.13, dist: 925}, goal = {...cam};
  // The camera's move from the last map to a new one (takeOff); null: none.
  let flight;
  let dirty = true, all = [], last = 0, lastDraw = 0, lastPanel = "", map = null, fleetSeries = null, nudge = false;
  let projection = null, routeById = {}, routePaths = {}, labels = null;
  // The story, once loaded: its chart model, its timed stops, its bus's path.
  let model = null, journey = [], hero = null, storyDay = null, stopXZ = {}, tagOrder = [], storyReports = [];
  // Where the clock, the transport and the chart sit: "float" (the panel
  // over the map and the dock under it), "rail-desk" or "rail-phone" (a trip
  // story on the flat map). Set by place().
  let placed = "";
  // The story's opening screen, once its code is there (summary.js).
  let front = null;
  // A stop record (F2): its code once loaded (loadRecordCode), the navigation
  // owner (record-nav.js), the record's column (record-view.js), and whether
  // a read is on its way. S.record is the record on screen:
  // {id, href, key, result, version}, as the navigation owner gave it.
  let recCode = null, recNav = null, recView = null, recBusy = false;
  // The fleet day, once loaded.
  let fleet = {day: null, trips: [], buses: [], bounds: [0, 0], failed: false};
  // S.wantedDay is the day the fleet was asked for, also when the replay
  // does not have it; S.askedT the time asked for with a day that has no clock.

  function say(text, {action = null} = {}) {
    // The focus was on the line's own button (Cancel, Try again): it stays on the line, on the button that takes its place.
    const had = note.contains(document.activeElement);
    note.hidden = !text;
    note.replaceChildren(...(text ? [h("span", {class: "atlas-note-text"}, text), ...(action ? [" ", action] : [])] : []));
    placeNote();
    if (had && text && action) action.focus({preventScroll: true});
  }

  // On a phone a trip story is a page that scrolls, and the map scrolls away
  // with it. What the view has to say is therefore kept at the bar that stays
  // in reach, wherever the reader is on the page: over the bar while it is
  // at the foot of the screen, under it once it is at the top. Nothing on
  // the page moves to make room for it, and nothing scrolls.
  function placeNote() {
    // At a desk the 3D model has the caveat at the foot of the map, where the
    // line also stands: the line stands over the caveat, so that nothing lies
    // over the line or its button (atlas.css, --a-caveat).
    if (placed === "float") root.style.setProperty("--a-caveat", `${caveat.hidden ? 0 : caveat.offsetHeight + 10}px`);
    if (placed !== "rail-phone" || note.hidden) return;
    bar.dataset.note = bar.getBoundingClientRect().top >= note.offsetHeight + 12 ? "above" : "below";
  }

  // --- data ----------------------------------------------------------------------

  // A view change (a story, a day) may wait for a file. Each change takes a
  // ticket; when its file arrives, it is shown only if no later change, and
  // no closing, has come in between. Files are read into values of their
  // own first, so a late answer changes nothing by arriving.
  let ticket = 0;
  // An address being shown (restore, below): how many are at work, the number
  // of the latest, and whether the reader chose a way to draw meanwhile.
  let reading = 0, asked = 0, byHand = false;
  const pending = new Set();
  const loads = {started: 0, shown: 0, dropped: 0};
  // (The promise that `finally` makes fails when `p` fails: that failure is the
  // caller's to handle on `p` itself, and must not go unhandled here.)
  const track = p => { pending.add(p); p.finally(() => pending.delete(p)).catch(() => {}); return p; };
  const EMPTY = {day: null, trips: [], buses: [], bounds: [0, 0], failed: false};

  // Everything the view derives from a story file, or null when the file
  // cannot be read or is not a story.
  const storyFiles = new Map();
  function fetchStory(id) {
    let p = storyFiles.get(id);
    if (!p) {
      p = track(json(`${STORIES}${id}.json`).then(story => {
        if (!story?.trip?.stops || !story.shape?.lonlat || !story.axis) return null;
        const m = storyModel(story), points = m.trip.points;
        const places = Object.fromEntries(Object.entries(story.axis).filter(([, a]) => a.lon != null).map(([k, a]) => [k, projection.project(a.lon, a.lat)]));
        const day = decodeDay(story.replay);
        const path = story.shape.lonlat.map(q => projection.project(q[0], q[1]));
        const bus = day.buses.find(v => v.bus === story.bus);
        const k = day.trips.findIndex(t => t.trip_id === story.trip.trip_id);
        const reports = [];
        if (bus) for (let i = 0; i < bus.t.length; i++) {
          if (bus.tripAt[i] !== k) continue;
          const [x, z] = projection.project(bus.lon[i], bus.lat[i]);
          reports.push({t: bus.t[i], x, z});
        }
        const along = alongShape(path, reports);
        along.path = path;
        // Which stop names get a tag first when they would overlap: the two
        // ends, the story's shortcut stops, then the rest.
        const first = new Set([points[0].stop_id, points.at(-1).stop_id]), named = new Set(story.shortcuts.map(c => c.stop_id));
        const rank = q => (first.has(q.stop_id) ? 0 : named.has(q.stop_id) ? 1 : 2);
        return {story, model: m, journey: points, stopXZ: places, storyDay: day, hero: along, reports, tagOrder: [...points].sort((x, y) => rank(x) - rank(y))};
      }));
      storyFiles.set(id, p);
      // A read that failed is not kept: the next request asks again.
      p.then(v => { if (!v) storyFiles.delete(id); });
    }
    return p;
  }
  function useStory(v) {
    S.story = v.story;
    ({model, journey, stopXZ, storyDay, hero, tagOrder} = v);
    storyReports = v.reports;
  }

  // One replay day, decoded and placed in the scene: {day, trips, buses,
  // bounds, failed}. `failed` says the file could not be read.
  const dayFiles = new Map();
  function placeDay(day, raw) {
    const d = decodeDay(raw);
    if (!raw || !d.buses.length) return {...EMPTY, day, failed: !raw};
    for (const b of d.buses) b.xz = b.lat.map((lat, i) => projection.project(b.lon[i], lat));
    return {day, ...d, bounds: [Math.min(...d.buses.map(b => b.t[0])), Math.max(...d.buses.map(b => b.t.at(-1)))], failed: false};
  }
  function fetchFleet(day) {
    let p = dayFiles.get(day);
    if (!p) {
      // One read of the day's file for this view and the 2D page (replay-clock.js).
      p = track(dayFile(day, () => json(`data/views/replay/${day}.json`)).then(raw => placeDay(day, raw)));
      dayFiles.set(day, p);
      p.then(v => { if (v.failed) dayFiles.delete(day); });
      // The last three days stay in memory, and the day on screen with them.
      for (const d of [...dayFiles.keys()]) { if (dayFiles.size <= 3) break; if (d !== day && d !== fleet.day) dayFiles.delete(d); }
    }
    return p;
  }
  // A line that says what is being loaded, while the view waits for it.
  function busy(text) {
    sayLoading(text);
    stage.setAttribute("aria-busy", "true");
    say(text);
  }

  // Every bus of a decoded day at a time, in scene coordinates.
  function busesAt(dayData, t) {
    const out = [];
    for (const b of dayData.buses) {
      const at = sampleBus(b, t);
      if (!at) continue;
      const p = projection.project(at.lon, at.lat), i = at.i;
      const here = b.xz ? b.xz[i] : projection.project(b.lon[i], b.lat[i]);
      const before = i > 0 ? (b.xz ? b.xz[i - 1] : projection.project(b.lon[i - 1], b.lat[i - 1])) : here;
      const next = !at.held && i + 1 < b.t.length ? (b.xz ? b.xz[i + 1] : projection.project(b.lon[i + 1], b.lat[i + 1])) : p;
      // The place follows the playback time; the result is read at its whole second.
      const trip = dayData.trips[at.trip] ?? null, lastStop = lastTimed(trip?.timed ?? [], wholeSecond(t));
      const route = trip?.route_id != null ? routeById[trip.route_id] : null;
      out.push({id: b.bus, p, ang: bearing(before, next), trip: trip?.trip_id ?? null, routeId: trip?.route_id ?? null,
        r: route ? plotLabel(route) : trip ? String(trip.route_id ?? "–") : "–", last: lastStop, held: at.held, age: Math.max(0, t - b.t[i]), state: STATES[lastStop ? lastStop[2] : 3]});
    }
    return out;
  }

  function busesNow() {
    if (S.mode === "story") {
      if (!S.story) return [];
      const others = busesAt(storyDay, S.t).filter(b => b.id !== S.story.bus).map(b => ({...b, faint: true}));
      const me = hero?.at(S.t);
      return me ? [{id: S.story.bus, p: me.p, ang: me.ang, r: S.story.route.short_name ?? "", held: me.held, hero: true, state: STATES[STATE_OF[journey[current()]?.result] ?? 3]}, ...others] : others;
    }
    // A stop record: every bus of its day, faint; the record's bus in plain ink, with no status of its own: its color
    // would be the result of whatever trip it was reporting, which may not be the record's (handoff section 12).
    if (S.mode === "record") return fleet.day ? busesAt(fleet, S.t).map(b => (b.id === S.focus ? {...b, plain: true} : {...b, faint: true})) : [];
    return fleet.day ? busesAt(fleet, S.t) : [];
  }

  // --- time ------------------------------------------------------------------------

  // A stop record: half an hour either side of its own second (its time, or
  // its scheduled time when it has none), so that the slider reads to the second.
  const recordRef = () => (S.record ? S.record.result.selected.timed_s ?? S.record.result.selected.scheduled_s : null);
  const RECORD_SPAN = 1800;
  const bounds = () => (S.mode === "story" ? [model?.start ?? 0, model?.end ?? 0]
    : S.mode === "record" ? (S.record ? [Math.max(0, recordRef() - RECORD_SPAN), recordRef() + RECORD_SPAN] : [0, 0]) : fleet.bounds);
  // The clock's whole second: what every result, label and address is read at.
  const sec = () => wholeSecond(S.t);
  const current = () => Math.max(0, journey.findLastIndex(q => q.t <= sec()));
  const chapterNow = () => (S.story ? Math.max(0, S.story.chapters.findLastIndex(a => a.at_s <= sec())) : null);
  // Start or stop the clock. It writes nothing to the address: a caller that
  // acts for the reader does that itself, after the view has changed.
  function toggle(play) {
    const [lo, hi] = bounds();
    S.playing = play && hi > lo;
    if (S.playing && S.t >= hi) S.t = lo;
    if (S.playing) spoken.textContent = "";
    B.play.replaceChildren(ic(S.playing ? "pause" : "play"));
    B.play.setAttribute("aria-label", S.playing ? "Pause" : "Play");
    B.play.title = S.playing ? "Pause" : "Play";
    dirty = true;
  }
  // The reader's own Play and Pause: a pause leaves the moment in the address.
  function playPause(play) {
    toggle(play);
    if (!S.playing) saveAddress();
  }
  function jump(t, {frame = true, save = true} = {}) {
    toggle(false);
    const [lo, hi] = bounds();
    S.t = clamp(t, lo, hi);
    dirty = true;
    if (frame && S.mode === "story" && !S.towers && !S.flat) { S.tracking = true; S.zoomed = false; if (goal.dist > 165) goal.dist = 85; }
    // On the flat map the framing stays as it is; a bus outside it is brought in (render).
    nudge = true;
    speak = S.mode === "story";
    cameraUI();
    if (save) saveAddress();
  }
  // The next or the previous timed stop, by the whole second: from one second
  // before a stop, "next" is that stop.
  function stopStep(n) {
    if (S.mode === "fleet") return jump(S.t + n * 300, {frame: false});
    // A stop record: a minute at a time.
    if (S.mode === "record") return jump(S.t + n * 60, {frame: false});
    const q = n > 0 ? journey.find(r => r.t > sec()) : journey.findLast(r => r.t < sec());
    jump(q?.t ?? (n > 0 ? model.end : model.start));
  }

  // --- camera ----------------------------------------------------------------------

  const press = (b, v) => { b.setAttribute("aria-pressed", v ? "true" : "false"); b.classList.toggle("active", !!v); };
  const label = (b, text) => { b.setAttribute("aria-label", text); b.title = text; };
  function cameraUI() {
    const story = S.mode === "story";
    C.ride.hidden = !story;
    T.towers.hidden = !story;
    press(C.ride, S.ride);
    press(C.follow, S.tracking && !S.ride);
    press(C.overview, !S.tracking && S.zoomed);
    press(T.towers, S.towers);
    press(T.reports, S.reports);
    press(T.follow, S.tracking);
    C.follow.disabled = S.mode === "fleet" && !all.find(b => b.id === S.focus);
    // What only one way of drawing has. The flat map has no ride camera: its
    // button stays, says so, and offers the 3D model.
    for (const b of [T.compass, T.tilt, T.detail, T.full]) b.hidden = S.flat;
    north.hidden = !S.flat;
    T.reports.hidden = !(S.flat && story);
    C.ride.setAttribute("aria-disabled", S.flat ? "true" : "false");
    C.ride.classList.toggle("atlas-off", S.flat);
    label(T.towers, S.flat ? "Show delay marks at stops" : "Show delay columns at stops");
    label(T.fit, S.mode === "record" ? "Frame the record" : !S.flat ? "Frame the whole route" : placed === "rail-phone" ? "Show the whole route" : "Show the whole map");
  }
  function kindUI() {
    const able = canDraw();
    press(K.flat, S.flat);
    press(K.model, !S.flat);
    K.model.setAttribute("aria-disabled", able ? "false" : "true");
    K.model.classList.toggle("atlas-off", !able);
    kindHelp.textContent = !able ? NO_GL : S.flat ? `The 3D model loads ${MODEL_SIZE}.` : "";
    K.model.title = !able ? NO_GL : `3D model (${MODEL_SIZE})`;
    K.flat.title = "Flat relief map";
    root.dataset.kind = S.flat ? "flat" : "3d";
    scaleBar.hidden = !S.flat || S.summary;
  }
  const camName = () => (S.towers ? "columns" : S.ride ? "ride" : S.tracking ? "follow" : "overview");
  // On the flat map the fleet's panel covers the left of the map at a desk:
  // the whole map is framed in what is left.
  const flatInset = () => (placed === "float" && !mobile() ? [0, 0, 0, panel.offsetWidth + 40] : [0, 0, 0, 0]);
  function overview() {
    if (S.mode === "record") return frameRecord();
    S.ride = false;
    if (S.towers && !S.flat) elevation(false, false);
    S.tracking = false;
    S.zoomed = true;
    const story = S.mode === "story";
    if (S.flat) Object.assign(goal, wholeFlat());
    else Object.assign(goal, {x: story ? 406 : 442, z: story ? 476 : 391, el: 1.43, az: 0, dist: Math.min(1850, (story ? 795 : 1095) * (mobile() ? 1.26 : 1))});
    cameraUI();
    dirty = true;
  }
  // The whole of what the flat map is about. At a desk: the reference
  // design's window. On a phone, where the map is small, a story shows its
  // own route from end to end, under the row of map controls.
  function wholeFlat() {
    if (placed !== "rail-phone" || !journey.length) return world.fit({inset: flatInset()});
    const pts = journey.map(q => stopXZ[q.stop_id]).filter(Boolean), xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    // Room above for the row of controls, and for the delay marks when they are
    // on. On a short screen the bar that stays in reach lies over the foot of
    // the map: the route is framed in the part that shows, between the
    // controls at its two sides.
    const side = sideTools();
    return world.frame([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
      {inset: side ? [S.towers ? 92 : 12, 58, 16 + barCover(), 58] : [S.towers ? 136 : 58, 0, 14 + barCover(), 0], pad: side ? 16 : 26});
  }
  // The map's box changed: a flat map that shows the whole is framed again, at once.
  // A move on its way is worked out again for the new box, before the browser
  // shows it, and goes on from as far as it had come.
  function reframe() {
    const whole = !S.tracking && S.zoomed;
    if (world?.kind !== "flat" || !whole && !flight) return;
    if (whole) Object.assign(goal, wholeFlat());
    if (!flight) cam = {...goal};
    else { takeOff(); cancelAnimationFrame(raf); render(last); }
  }
  // Where the camera is asked to go. (Following the bus, a bus that moves is no other place.)
  const aim = () => [goal.dist, goal.az, goal.el, S.tracking || [goal.x, goal.z]].join();
  // A reader who opens the full replay, or the 3D model, looks at a map with
  // the bus on it. The new map starts as that one was: the bus at the same
  // place of the window, at the same scale, seen from above. The camera then
  // moves to its own view, so that the bus is never lost (Figma 40:114, "Fly
  // down only on request"). Only the camera moves: the second, the pause, the
  // stop and the address do not. With reduced motion there is no move.
  //   k, p, x, y   the last map's scale, the bus, and its place in the window
  //   from, to, u  its first camera, where it goes, and how much of it is done
  function takeOff() {
    world.resize();
    const {k, p, x, y} = flight, r = canvas.getBoundingClientRect(), [ox, oy] = shift(), px = x - r.left - r.width / 2, py = y - r.top - r.height / 2;
    cam = {...goal, dist: world.distOf(k), az: 0, el: 1.5};
    // A bus that was not in sight (a phone's page scrolled down to the button) has no place to keep.
    if (Math.abs(px) < r.width / 2 && Math.abs(py) < r.height / 2) {
      cam.x = p[0] - (px - ox) / k;
      cam.z = p[1] - (py - oy) / k;
    }
    flight.from = cam;
    flight.to = aim();
  }
  // How much of the foot of a phone's map the bar that stays in reach lies over.
  const barCover = () => (placed === "rail-phone" ? Math.max(0, stage.offsetTop + stage.offsetHeight + bar.offsetHeight - root.clientHeight) : 0);
  function follow() {
    S.ride = false;
    if (S.towers && !S.flat) return elevation(false);
    S.tracking = true;
    S.zoomed = false;
    // On the flat map: a little more than twice as close as the whole map.
    if (S.flat) goal.dist = world.distOf(Math.min(world.maxK, Math.max(1.9, world.kOf(world.fit().dist) * 2.3)));
    else Object.assign(goal, S.mode === "story" ? {dist: mobile() ? 97 : 83, az: .47, el: .59} : {dist: 106, el: .7, az: .18});
    cameraUI();
    dirty = true;
  }
  // How far the picture is shifted from the middle of the canvas, in pixels right and down (the 3D model's: scene.js).
  const shift = () => world.shift?.(mobile(), panel, modes, S.ride) ?? [0, 0];
  // The flat map has no ride camera. The reader is told so, with one press to the 3D model.
  function rideNeedsModel() {
    const go = h("button", {type: "button", class: "atlas-text-btn"}, canDraw() ? `Open the 3D model (${MODEL_SIZE})` : "");
    go.addEventListener("click", async () => { if (await setKind("3d")) { rideAlong(); saveAddress(); } });
    say(canDraw() ? "Ride along needs the 3D model." : `Ride along needs the 3D model. ${NO_GL}`, {action: canDraw() ? go : null});
  }
  function rideAlong() {
    if (S.flat) return rideNeedsModel();
    if (S.ride) return follow();
    if (S.towers) elevation(false, false);
    S.ride = S.tracking = true;
    S.zoomed = false;
    goal.dist = mobile() ? 44 : 35;
    goal.el = .405;
    if (+speed.value > 30) speed.value = "30";
    cameraUI();
    // A camera changes the view only: a paused story stays at its second, and
    // Play moves the time (the design's interaction study, Figma 40:114).
    dirty = true;
  }
  function elevation(v, thenFollow = true) {
    S.ride = false;
    S.towers = v;
    if (S.flat) {
      // Delay marks on the flat map: the whole route, so that every mark shows.
      if (v || thenFollow) { S.tracking = false; S.zoomed = true; Object.assign(goal, wholeFlat()); }
    } else if (v) {
      S.tracking = S.zoomed = false;
      Object.assign(goal, world.columns(mobile()));
    } else if (S.mode === "story" && thenFollow) follow();
    cameraUI();
    drawLegend();
    lastPanel = "";
    railSig = {};
    dirty = true;
  }
  function applyCam(name) {
    if (name === "columns" && S.mode === "story") elevation(true);
    else if (name === "ride" && S.mode === "story" && !S.flat) { S.ride = S.tracking = true; S.zoomed = false; goal.dist = mobile() ? 44 : 35; goal.el = .405; cameraUI(); }
    else if (name === "ride" && S.mode === "story") { follow(); rideNeedsModel(); }
    else if (name === "overview") overview();
    else follow();
  }
  function zoom(k) {
    // The flat map goes from a little wider than the whole map to the closest the picture allows.
    if (S.flat) goal.dist = clamp(goal.dist * k, world.distOf(world.maxK), world.fit().dist * 1.35);
    else goal.dist = clamp(goal.dist * k, 18, 1700);
    S.zoomed = false;
    dirty = true;
  }
  // The part of the flat map that a chapter tells of: the stops from the
  // chapter before to the chapter after, with room around them.
  function frameChapter(j) {
    const ch = S.story.chapters, ids = [ch[j - 1] ?? ch[j], ch[j], ch[j + 1] ?? ch[j]].map(a => a.stop_id);
    const pts = ids.map(id => stopXZ[id]).filter(Boolean);
    if (!pts.length) return;
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    Object.assign(goal, world.frame([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], {pad: mobile() ? 64 : 120}));
    S.zoomed = false;
  }

  // --- the panel -------------------------------------------------------------------

  // The panel is drawn again when what it says changes. The control that had
  // the focus keeps it: each carries a key, and the same key is focused again.
  function redraw(build) {
    const active = document.activeElement, keep = panel.contains(active) ? active.dataset.key : null, top = panel.scrollTop;
    panel.replaceChildren(...build().flat().filter(Boolean));
    panel.scrollTop = top;
    if (keep) [...panel.querySelectorAll("[data-key]")].find(n => n.dataset.key === keep)?.focus({preventScroll: true});
  }
  const wideBtn = (text, k, onClick, cls = "atlas-dark") => {
    const b = h("button", {type: "button", class: `atlas-wide ${cls}`, "data-key": k}, text, ic("next"));
    b.addEventListener("click", onClick);
    return b;
  };
  // "Estimated from GPS", beside every estimated time. At a desk it is a
  // button that shows or hides the full sentence under the time (the sentence
  // is also on the map there). On a phone it is the words alone: the folded
  // panel has no room for more, and the open panel always shows the sentence.
  const roomForChip = matchMedia("(min-width: 1161px) and (min-height: 701px)");
  const caveatOpen = () => S.caveat ?? !roomForChip.matches;
  const estimate = plain => {
    if (plain) return h("span", {class: "atlas-est"}, EST);
    const b = h("button", {type: "button", class: "atlas-est", "data-key": "estimate", "aria-expanded": caveatOpen() ? "true" : "false", "aria-controls": "atlas-est-full"}, EST, ic(caveatOpen() ? "up" : "down"));
    b.addEventListener("click", () => { S.caveat = !caveatOpen(); lastPanel = ""; dirty = true; });
    return b;
  };
  const fold = () => {
    const b = h("button", {type: "button", class: "atlas-round atlas-fold", "data-key": "fold", "aria-label": panel.classList.contains("atlas-folded") ? "Show details" : "Hide details",
      "aria-expanded": panel.classList.contains("atlas-folded") ? "false" : "true"}, ic(panel.classList.contains("atlas-folded") ? "up" : "down"));
    b.addEventListener("click", () => { panel.classList.toggle("atlas-folded"); lastPanel = ""; dirty = true; });
    return b;
  };

  // "Left 4.8 min behind schedule", "Arrived 8.8 min behind schedule".
  function storyPanel() {
    const story = S.story, i = current(), p = journey[i], st = STATES[STATE_OF[p.result] ?? 3];
    const folded = panel.classList.contains("atlas-folded");
    const chapters = story.chapters, c = chapterNow();
    const ch = chapters[c], lastCh = c === chapters.length - 1;
    const places = story.places ?? [story.short_names?.[journey[0].stop_id] ?? journey[0].name, story.short_names?.[journey.at(-1).stop_id] ?? journey.at(-1).name];
    const head = [
      h("div", {class: "atlas-row"}, h("div", {class: "atlas-route"}, h("span", {class: "atlas-badge"}, story.route.short_name ?? ""),
        h("span", {class: "atlas-micro"}, `Route ${story.route.short_name ?? ""} / ${shortDate(story.service_date)}, ${story.service_date.slice(0, 4)}`)), fold()),
      h("div", {class: "atlas-compact"}, h("h1", {}, `${places[0]} → ${places[1]}`), h("small", {class: "atlas-more"}, `${fmt(journey[0].scheduled)} departure · Bus ${story.bus}`)),
      h("div", {class: "atlas-rule"}),
      h("div", {class: "atlas-micro atlas-more"}, p.measure === "arrival" ? "Final arrival" : "Last timed departure"),
      h("div", {class: "atlas-compact atlas-row"}, h("div", {class: "atlas-big"}, signedMinutes(p.deviation), " ", h("i", {}, "min")), statePill(st)),
      h("div", {class: "atlas-last"}, h("span", {class: "atlas-last-name"}, p.name), " ",
        h("span", {class: "atlas-last-time"}, h("span", {class: "atlas-dot"}, "· "), fmt(p.t, true), h("span", {class: "atlas-dot"}, " · "), estimate(folded || mobile())),
      ),
      // On a phone the open panel always has the sentence under the time, so
      // the label needs no button there, and both fit above the fold.
      !folded && (mobile() || caveatOpen()) ? h("p", {class: "atlas-fine atlas-est-full", id: "atlas-est-full"}, CAVEAT) : null,
    ];
    const body = [h("div", {class: "atlas-rule"})];
    if (S.towers) {
      body.push(h("div", {class: "atlas-chapter-title"}, "Minutes above the map"),
        h("p", {class: "atlas-story"}, "Each column shows the delay at one stop. ", h("b", {}, "Orange marks the time beyond five minutes."), " Heights are not to scale with the land. Pick a value to go to that stop."),
        wideBtn("Back to bus", "chapter", () => elevation(false)));
    } else if (S.list) {
      body.push(h("div", {class: "atlas-micro"}, `Timetable stops / ${period(journey[0].t)}`),
        h("div", {class: "atlas-list"}, ...journey.map((q, k) => {
          const b = h("button", {type: "button", class: `atlas-line${k === i ? " on" : ""}`, "data-key": `stop-${q.stop_sequence}`, "aria-current": k === i ? "true" : null},
            q.name, h("span", {}, time(q.t)), h("strong", {class: q.result === "late" ? "atlas-red" : ""}, `${signedMinutes(q.deviation)}${q.result === "late" ? " late" : ""}`));
          b.addEventListener("click", () => jump(q.t));
          return b;
        })));
    } else {
      const dots = h("div", {class: "atlas-dots", role: "group", "aria-label": "Chapters"}, ...chapters.map((a, j) => {
        const b = h("button", {type: "button", class: j === c ? "on" : "", "data-key": `chapter-${j}`, "aria-label": `Chapter ${j + 1}: ${a.title}`, "aria-current": j === c ? "true" : null});
        b.addEventListener("click", () => showChapter(j));
        return b;
      }));
      body.push(h("div", {class: "atlas-row"}, h("span", {class: "atlas-micro"}, `Chapter ${pad(c + 1)} / ${pad(chapters.length)}`), dots),
        h("div", {class: "atlas-chapter-title"}, ch.title),
        fill(h("p", {class: "atlas-story"}), ch.text.map(part => (part.b ? {b: part.b} : part.t))),
        wideBtn(lastCh ? "Start again" : "Next chapter", "chapter", () => showChapter((c + 1) % chapters.length)),
        h("div", {class: "atlas-shortcuts", role: "group", "aria-label": "Go to"}, ...story.shortcuts.map(s => {
          const target = journey.find(q => q.stop_id === s.stop_id), here = target && journey[i].stop_id === s.stop_id;
          const b = h("button", {type: "button", "data-key": `go-${s.stop_id}`, "aria-current": here ? "true" : null}, s.label);
          b.addEventListener("click", () => { const j = chapters.findIndex(a => a.stop_id === s.stop_id); if (j >= 0) showChapter(j); else if (target) jump(target.t); });
          return b;
        })));
    }
    const listBtn = h("button", {type: "button", class: "atlas-wide atlas-inline", "data-key": "list", "aria-expanded": S.list ? "true" : "false"},
      S.list ? "Back to chapters" : `All ${journey.length} stops`, ic(S.list ? "up" : "down"));
    listBtn.addEventListener("click", () => { S.list = !S.list; lastPanel = ""; dirty = true; });
    const evidenceBtn = h("button", {type: "button", class: "atlas-wide atlas-inline", "data-key": "evidence"}, "Trip evidence");
    evidenceBtn.addEventListener("click", () => openEvidence(p.stop_sequence, {push: true}));
    body.push(h("div", {class: "atlas-pair"}, listBtn, evidenceBtn));
    return [...head, h("div", {class: "atlas-more"}, ...body)];
  }

  function showChapter(j) {
    const ch = S.story.chapters[j];
    jump(ch.at_s);
    if (S.towers || S.ride) return;
    if (S.flat) {
      // A camera that follows the bus keeps following; any other frames the chapter's
      // stretch. On a phone the small map keeps the whole route, with its three named
      // places where they are (the bus is brought into view when it leaves it).
      if (!S.tracking && placed !== "rail-phone") { frameChapter(j); cameraUI(); }
      return;
    }
    const view = [[-.8, .57, 63], [.48, .69, 91], [.47, .59, 78], [-.63, .57, 83], [.74, .52, 59], [-.63, .69, 63]][j % 6];
    Object.assign(goal, {az: view[0], el: view[1], dist: view[2]});
  }

  function fleetPanel() {
    if (!fleet.buses.length) {
      // No buses to show. The panel names the day that was asked for and says
      // why it has none; another day comes only when the reader asks for it.
      const wanted = S.wantedDay ?? fleet.day, newest = ctx.days.at(-1), n = ctx.days.length;
      const kept = n === 1 ? "only the newest day" : `the last ${n} days`;
      const why = fleet.failed ? `The buses of ${longDate(fleet.day)} could not be loaded. Check your connection, then try again.`
        : wanted && !ctx.days.includes(wanted)
          ? (n && wanted < ctx.days[0] ? `The fleet replay keeps ${kept}. It no longer has ${longDate(wanted)}.` : `The fleet replay does not have ${longDate(wanted)}.`)
        : fleet.day ? `No bus positions were recorded on ${longDate(fleet.day)}.` : "No replay day is available right now.";
      return [h("div", {class: "atlas-row"}, h("span", {class: "atlas-micro"}, "Fleet"), fold()),
        h("h1", {}, wanted ? `No fleet replay for ${longDate(wanted)}` : "No fleet replay to show"),
        h("p", {class: "atlas-story"}, why),
        fleet.failed ? wideBtn("Try again", "fleet-retry", () => showFleet(fleet.day, {t: S.askedT, focus: S.askedBus ?? ""})) : null,
        newest && newest !== wanted ? wideBtn(`Show the fleet on ${longDate(newest)}`, "fleet-newest", () => showFleet(newest, {push: true}), fleet.failed ? "atlas-inline" : "atlas-dark") : null,
        S.story ? wideBtn("Back to the story", "to-story", () => toStory({push: true}), "atlas-inline") : null];
    }
    const b = all.find(x => x.id === S.focus), delta = b?.last ? b.last[1] * 6 : null;
    const stats = [0, 2, 1, 3].map(k => all.filter(v => (v.last?.[2] ?? 3) === k).length);
    const select = h("select", {"aria-label": "Select a bus", "data-key": "bus-pick"}, h("option", {value: ""}, "Choose a bus"),
      ...all.map(v => h("option", {value: v.id, selected: v.id === S.focus ? "" : null}, `Bus ${v.id} · ${v.r === "–" ? "no trip" : `Route ${v.r}`}`)));
    select.addEventListener("change", () => select.value && selectBus(select.value));
    const route = b?.routeId != null ? routeById[b.routeId] : null;
    return [
      h("div", {class: "atlas-row"}, h("span", {class: "atlas-micro"}, `Fleet / ${shortDate(fleet.day)}, ${fleet.day.slice(0, 4)}`), fold()),
      h("h1", {}, `${all.length} ${all.length === 1 ? "bus" : "buses"} reporting`),
      h("div", {class: "atlas-summary atlas-more"}, ...stats.map((n, i) => h("div", {}, h("b", {}, String(n)), stateMark(STATES[[0, 2, 1, 3][i]]), ["On time", "Late", "Early", "Not timed"][i]))),
      b ? h("div", {class: "atlas-row"}, h("b", {}, `Bus ${b.id} · ${b.r === "–" ? "no trip" : `Route ${b.r}`}`), statePill(b.state)) : h("p", {class: "atlas-story"}, "Choose a reporting bus to follow it."),
      b ? h("p", {class: "atlas-story atlas-mini atlas-more"}, delta == null ? "Not timed yet on this trip" : `${signedMinutes(delta)} min at its last timed stop`, b.held ? " · GPS point held" : "") : null,
      h("div", {class: "atlas-more"}, select,
        b ? wideBtn(`Follow bus ${b.id}`, "follow", follow) : null,
        route ? h("a", {class: "atlas-wide atlas-inline", href: `routes.html#${routeSlug(route, route.route_id)}`, "data-key": "route"}, `Open ${routeTitle(route)}`, ic("next")) : null,
        b?.trip ? h("p", {class: "atlas-fine"}, `Trip ${b.trip}. Stop-by-stop records of a trip are on the Stops page.`) : null),
    ];
  }

  function selectBus(id) {
    if (S.mode !== "fleet") return;
    S.focus = id;
    follow();
    lastPanel = "";
    dirty = true;
    saveAddress();
  }

  // --- the rail: a trip story on the flat map ------------------------------------------

  // How far a timed stop is from the limit of the on-time window, in words.
  // The story file holds whole seconds, so a stop that is late by less than
  // a second is "just past" the limit: the published result is never
  // worked out again from rounded times.
  function limitNote(p) {
    const d = p.deviation, near = s => s < 1;
    if (p.result === "late") return near(d - 300) ? "just past the 5-minute limit" : `${duration(d - 300)} past the 5-minute limit`;
    if (p.result === "early") return near(-d - 60) ? "just before the 1-minute early limit" : `${duration(-d - 60)} before the 1-minute early limit`;
    if (p.result !== "on_time") return null;
    if (p.measure === "arrival" && d < -60) return "an early arrival counts as on time";
    if (d >= 0) return near(300 - d) ? "just inside the 5-minute limit" : `${duration(300 - d)} inside the 5-minute limit`;
    return near(60 + d) ? "just inside the 1-minute early limit" : `${duration(60 + d)} inside the 1-minute early limit`;
  }
  // "Left about 4.8 min behind schedule", "Arrived about 8.8 min behind schedule".
  // On a phone the middle is enough: "4.8 min behind" (the reference design's own words there).
  const sentence = p => [h("span", {class: "atlas-desk-only"}, `${p.measure === "arrival" ? "Arrived" : "Left"} about `),
    `${(Math.abs(p.deviation) / 60).toFixed(1)} min ${p.deviation >= 0 ? "behind" : "ahead"}`, h("span", {class: "atlas-desk-only"}, p.deviation >= 0 ? " schedule" : " of schedule")];

  // Each part of the rail is drawn again only when what it says changes, and
  // the control that had the focus keeps it (by its key).
  let railSig = {};
  function fillSlot(el, name, sig, build) {
    if (railSig[name] === sig) return;
    railSig[name] = sig;
    const active = document.activeElement, keep = el.contains(active) ? active.dataset.key : null;
    el.replaceChildren(...[].concat(build()).flat().filter(Boolean));
    if (keep) ([...el.querySelectorAll("[data-key]")].find(n => n.dataset.key === keep) ?? el.querySelector("[data-key]"))?.focus({preventScroll: true});
  }
  const sep = () => h("span", {class: "atlas-sep", "aria-hidden": "true"}, " / ");
  function drawRail() {
    const story = S.story, i = current(), p = journey[i], st = STATES[STATE_OF[p.result] ?? 3];
    const chapters = story.chapters, c = chapterNow(), ch = chapters[c], lastCh = c === chapters.length - 1;
    const places = story.places ?? [story.short_names?.[journey[0].stop_id] ?? journey[0].name, story.short_names?.[journey.at(-1).stop_id] ?? journey.at(-1).name];
    const phone = placed === "rail-phone", year = story.service_date.slice(0, 4), route = story.route.short_name ?? "";
    fillSlot(slots.head, "head", story.id, () => [
      h("div", {class: "atlas-eyebrow atlas-micro"}, h("i", {class: "atlas-live", "aria-hidden": "true"}), `Route ${route} story`, sep(), `${shortDate(story.service_date)}, ${year}`,
        h("span", {class: "atlas-desk-only"}, sep(), "Pacific time")),
      h("h1", {}, `The ${time(journey[0].scheduled)} from ${places[0]}`),
      story.title ? h("p", {class: "atlas-deck"}, story.title) : null,
      h("p", {class: "atlas-meta"}, `Route ${route}`, sep(), `Bus ${story.bus}`, sep(), `to ${places[1]}`),
    ]);
    const next = journey[i + 1] ?? null;
    fillSlot(slots.now, "now", `${i}`, () => {
      const go = h("button", {type: "button", class: "atlas-text-btn atlas-next-stop", "data-key": "next-stop", "aria-disabled": next ? null : "true"},
        next ? `Next timed stop: ${next.name}, scheduled ${fmt(next.scheduled)} →` : "This is the last timed stop of the trip");
      go.addEventListener("click", () => next && stopStep(1));
      return [
        h("div", {class: "atlas-micro atlas-now-label"}, p.measure === "arrival" ? "Final arrival" : "Last timed departure"),
        h("div", {class: "atlas-place-line"}, h("h2", {class: "atlas-place"}, p.name), h("p", {class: `atlas-sentence atlas-${st.key}`}, ...sentence(p))),
        h("div", {class: "atlas-verdict"}, statePill(st), h("span", {class: "atlas-margin"}, limitNote(p))),
        h("p", {class: "atlas-last-time"}, h("span", {class: "atlas-visually-hidden"}, p.measure === "arrival" ? "Arrived at " : "Left at "), h("span", {class: "atlas-exact"}, fmt(p.t, true)), h("span", {class: "atlas-dot"}, " · "), estimate(true)),
        go,
      ];
    });
    const stopList = () => h("div", {class: "atlas-list"}, ...journey.map((q, k) => {
      const qs = STATES[STATE_OF[q.result] ?? 3];
      const b = h("button", {type: "button", class: `atlas-line${k === i ? " on" : ""}`, "data-key": `stop-${q.stop_sequence}`, "aria-current": k === i ? "true" : null},
        h("span", {class: "atlas-line-name"}, stateMark(qs), q.name), h("span", {}, time(q.t)), h("strong", {class: q.result === "late" ? "atlas-red" : ""}, `${signedMinutes(q.deviation)}${q.result === "late" ? " late" : ""}`));
      b.addEventListener("click", () => jump(q.t));
      return b;
    }));
    fillSlot(slots.body, "body", `${c}|${S.list}|${S.towers}|${S.list ? i : ""}`, () => {
      if (S.list) return [h("div", {class: "atlas-micro"}, `Timetable stops / ${period(journey[0].t)}`), stopList()];
      const dots = h("div", {class: "atlas-dots", role: "group", "aria-label": "Chapters"}, ...chapters.map((a, j) => {
        const b = h("button", {type: "button", class: j === c ? "on" : "", "data-key": `chapter-${j}`, "aria-label": `Chapter ${j + 1}: ${a.title}`, "aria-current": j === c ? "true" : null});
        b.addEventListener("click", () => showChapter(j));
        return b;
      }));
      return [
        h("div", {class: "atlas-row"}, h("span", {class: "atlas-micro"}, `Chapter ${pad(c + 1)} / ${pad(chapters.length)}`), dots),
        h("div", {class: "atlas-chapter-title"}, ch.title),
        fill(h("p", {class: "atlas-story"}), ch.text.map(part => (part.b ? {b: part.b} : part.t))),
        S.towers ? h("p", {class: "atlas-fine atlas-marks-note"}, "Delay marks are on. The length of a mark is the delay at its stop. ", h("b", {}, "Orange is the time beyond five minutes."), " A mark is not a distance on the map.") : null,
      ];
    });
    fillSlot(slots.acts, "acts", `${c}|${i}`, () => [
      wideBtn(lastCh ? "Start again" : "Next chapter", "chapter", () => showChapter((c + 1) % chapters.length), "atlas-teal"),
      h("div", {class: "atlas-shortcuts", role: "group", "aria-label": "Go to"}, ...story.shortcuts.map(s => {
        const target = journey.find(q => q.stop_id === s.stop_id), here = target && p.stop_id === s.stop_id;
        const b = h("button", {type: "button", "data-key": `go-${s.stop_id}`, "aria-current": here ? "true" : null}, s.label);
        b.addEventListener("click", () => { const j = chapters.findIndex(a => a.stop_id === s.stop_id); if (j >= 0) showChapter(j); else if (target) jump(target.t); });
        return b;
      })),
    ]);
    const listBtn = cls => {
      const b = h("button", {type: "button", class: cls, "data-key": "list", "aria-expanded": S.list ? "true" : "false"}, S.list ? "Back to chapters" : `All ${journey.length} stops`, cls.includes("atlas-wide") ? ic(S.list ? "up" : "down") : null);
      b.addEventListener("click", () => {
        S.list = !S.list;
        railSig = {};
        dirty = true;
        // On a phone the list is drawn above this button: it is brought into view.
        if (placed === "rail-phone") requestAnimationFrame(() => requestAnimationFrame(() => slots.body.scrollIntoView({block: "start", behavior: "auto"})));
      });
      return b;
    };
    const evidenceBtn = cls => {
      const b = h("button", {type: "button", class: cls, "data-key": "evidence"}, cls.includes("atlas-wide") ? "Trip evidence" : "Trip evidence →");
      b.addEventListener("click", () => openEvidence(journey[current()].stop_sequence, {push: true}));
      return b;
    };
    if (phone) {
      fillSlot(slots.peek, "peek", `${c}|${S.list}`, () => {
        // The chapter's number over its whole title: the title takes a second line before it is cut.
        const b = h("button", {type: "button", class: "atlas-peek", "data-key": "peek", "aria-label": `Chapter ${c + 1} of ${chapters.length}: ${ch.title}. Read the story.`},
          h("span", {class: "atlas-peek-text"}, h("span", {class: "atlas-micro"}, `Chapter ${pad(c + 1)} / ${pad(chapters.length)}`), h("span", {class: "atlas-peek-title"}, ch.title)), ic("down"));
        b.addEventListener("click", () => storyBox.scrollIntoView({block: "start", behavior: calm.matches ? "auto" : "smooth"}));
        return b;
      });
      fillSlot(slots.more, "more", `${S.list}|${canDraw()}|${modelLoad}`, () => {
        // The 3D model is asked for here, and here is where the reader looks
        // next. While it is on its way this row says so and has Cancel, in
        // the place and at the height of the button it stands in for, so
        // nothing on the page moves. When it did not arrive, the line under
        // the button says so and the button tries again. (The same is said
        // at the bar that stays in reach, for a reader who scrolled on.)
        let model;
        if (modelLoad === "loading") {
          const stop = h("button", {type: "button", class: "atlas-model-stop", "data-key": "to-3d", "aria-label": "Cancel loading the 3D model"}, "Cancel");
          stop.addEventListener("click", cancelModel);
          model = h("div", {class: "atlas-wide atlas-inline atlas-model-wait", role: "group", "aria-label": "3D model"},
            h("span", {class: "atlas-model-busy"}, "Loading the 3D model…", h("small", {}, ` ${MODEL_SIZE}`)), stop);
          // At least as high as the button it stands in for, to the fraction of a pixel.
          if (modelRow) model.style.minHeight = `${modelRow}px`;
        } else {
          const failed = modelLoad === "failed";
          model = h("button", {type: "button", class: "atlas-wide atlas-inline", "data-key": "to-3d", "aria-disabled": canDraw() ? null : "true", "aria-describedby": failed ? "atlas-model-error" : null},
            h("span", {}, failed ? "Try the 3D model again" : "Open the 3D model", h("small", {}, canDraw() ? ` · ${MODEL_SIZE}` : " · not in this browser")), ic("next"));
          model.addEventListener("click", () => { modelRow = model.getBoundingClientRect().height; if (canDraw()) setKind("3d"); else say(NO_GL); });
        }
        const error = modelLoad === "failed" ? h("p", {class: "atlas-fine atlas-model-error", id: "atlas-model-error"}, "The 3D model could not be loaded. Check your connection.") : null;
        const top = h("button", {type: "button", class: "atlas-text-btn", "data-key": "to-map"}, "↑ Back to the map");
        top.addEventListener("click", () => root.scrollTo({top: 0, behavior: calm.matches ? "auto" : "smooth"}));
        return [h("div", {class: "atlas-pair"}, listBtn("atlas-wide atlas-inline"), evidenceBtn("atlas-wide atlas-inline")), model, error,
          h("p", {class: "atlas-fine"}, "Pale ticks on the slider are the timed stops. ", CAVEAT), top];
      });
    }
    fillSlot(foot, "foot", `${S.list}|${phone}`, () => (phone
      ? [h("p", {class: "atlas-credit atlas-micro"}, "Mapzen / U.S. Census / Island Transit")]
      : [h("p", {class: "atlas-fine"}, "Pale lines show nearby trips. The last point marks arrival. ", CAVEAT),
        h("div", {class: "atlas-foot-acts"}, h("span", {class: "atlas-credit atlas-micro"}, "Mapzen / U.S. Census / Island Transit"), listBtn("atlas-text-btn"), evidenceBtn("atlas-text-btn"))]));
  }

  // Put the clock, the transport and the chart where the layout has them,
  // in the order a reader meets them. Nodes are moved only when the layout
  // changes, never while one of them is in use.
  function place() {
    const rail = flatOn && S.flat && S.mode === "story" && S.story != null;
    const want = S.mode === "record" ? (recView ? "record" : "lost") : !rail ? "float" : S.summary ? "summary" : !mobile() ? "rail-desk" : PHONE_STORY ? "rail-phone" : "float";
    if (want === placed) return false;
    if (placed === "summary") front.unmount();
    if (placed === "record") recView.unmount();
    if (placed === "lost") lostBox.remove();
    placed = want;
    root.dataset.layout = want;
    root.dataset.tools = sideTools() ? "side" : "row";
    railSig = {};
    lastPanel = "";
    // The note and the north mark are on the map, except in a story on a phone.
    if (want !== "rail-phone") {
      if (note.parentNode !== stage) stage.insertBefore(note, caveat);
      if (north.parentNode !== tools) tools.insertBefore(north, T.compass.nextSibling);
    }
    if (want === "float") {
      timebox.replaceChildren(clockMicro, clockBox, transport);
      dock.replaceChildren(timebox, chartBox);
      panel.replaceChildren();
      stage.insertBefore(panel, note);
      root.insertBefore(dock, about);
      for (const n of [bar, storyBox, foot]) n.remove();
    } else if (want === "record") {
      // A stop record has its own column and foot (record-view.js), in either way to draw.
      for (const n of [panel, dock, bar, storyBox, foot]) n.remove();
      recView.mount();
    } else if (want === "lost") {
      for (const n of [panel, dock, bar, storyBox, foot]) n.remove();
      root.insertBefore(lostBox, stage);
    } else if (want === "summary") {
      // The opening screen has its own column, strip and foot (summary.js); the
      // expanded view's parts wait, off the page, for the reader to ask.
      for (const n of [panel, dock, bar, storyBox, foot]) n.remove();
      front.mount();
    } else if (want === "rail-desk") {
      clockRow.replaceChildren(clockBox, transport);
      panel.replaceChildren(slots.head, clockRow, slots.now, slots.body, chartBox, slots.acts);
      root.insertBefore(panel, stage);
      root.insertBefore(foot, about);
      for (const n of [dock, bar, storyBox]) n.remove();
    } else {
      panel.replaceChildren(slots.head, clockBox, slots.now);
      // What the view says is at the bar that stays in reach (placeNote).
      bar.replaceChildren(chartBox, barRow, note);
      barRow.replaceChildren(transport, slots.peek);
      // North is marked beside the scale, at the foot of the small map: the
      // row of controls along its top keeps its room for controls.
      stage.insertBefore(north, scaleBar);
      // The small map has room for the map's own controls only: the choice
      // of story, fleet and day waits under the story.
      storyBox.replaceChildren(slots.body, slots.acts, slots.more, modes);
      root.insertBefore(panel, stage);
      // What a layer means is said under the small map, not on it.
      for (const n of [legend, bar, storyBox, foot]) root.insertBefore(n, about);
      dock.remove();
    }
    if (want !== "rail-phone" && legend.parentNode !== stage) stage.insertBefore(legend, scaleBar);
    if (want !== "rail-phone" && modes.parentNode !== stage) stage.insertBefore(modes, note);
    panel.setAttribute("aria-label", want === "float" ? "This moment" : "This trip");
    stage.setAttribute("aria-label", want === "summary" ? "Map of the trip" : want === "record" ? "Map of the stop record" : "Map");
    closeChooser();
    return true;
  }

  // What the flat map's line and marks mean, and its scale.
  function drawLegend() {
    const story = S.mode === "story" && S.story != null;
    legend.hidden = !(S.flat && story) || S.summary || (placed === "rail-phone" && !S.reports && !S.towers);
    if (legend.hidden) return;
    const places = S.story.places ?? [];
    const rows = placed === "rail-phone" ? [] : [h("div", {class: "atlas-legend-row"}, h("i", {class: "atlas-key-route"}), h("b", {}, `Route ${S.story.route.short_name ?? ""}`), ` ${places[0] ?? ""} to ${places[1] ?? ""}`),
      h("div", {class: "atlas-legend-row atlas-legend-stops"}, "Stops passed: ", stateMark(STATES[0]), "on time ", stateMark(STATES[2]), "late")];
    if (S.reports) rows.push(
      h("div", {class: "atlas-legend-row"}, h("i", {class: "atlas-key-report"}), "GPS report: where the bus said it was"),
      h("div", {class: "atlas-legend-row"}, h("i", {class: "atlas-key-bus"}), "Bus mark: placed on the route between reports"),
      h("div", {class: "atlas-legend-row"}, h("i", {class: "atlas-key-held"}), "Dashed ring: held at the last GPS report"));
    if (S.towers) rows.push(h("div", {class: "atlas-legend-row"}, h("i", {class: "atlas-key-mark"}), "Delay mark: minutes behind, orange past 5"));
    legend.replaceChildren(...rows);
  }
  let scaleKey = "";
  function drawScale() {
    scaleBar.hidden = !S.flat || S.summary;
    if (scaleBar.hidden || !projection) return;
    const s = world.scaleLength(projection.metersPerUnit / world.k(), mobile() ? 80 : 120), miles = s.meters / 1609.344;
    const text = `${s.label} (${miles >= 10 ? miles.toFixed(0) : miles.toFixed(1)} mi)`;
    if (scaleKey === `${text}${s.px.toFixed(0)}`) return;
    scaleKey = `${text}${s.px.toFixed(0)}`;
    scaleBar.firstChild.style.width = `${s.px.toFixed(1)}px`;
    scaleBar.lastChild.textContent = text;
    scaleBar.setAttribute("aria-label", `Scale: this bar is ${text} long`);
  }

  // The story's stops on the flat map. Each timed stop has one target at
  // least as large as a pointer needs. Where two stops are closer than
  // that, their targets move apart and a line leads back to each stop; the
  // stop's own mark is never moved.
  let handles = [], groups = [], groupKey = "", chosen = null;
  function makeHandles() {
    const wanted = S.flat && !S.summary && S.mode === "story" && S.story ? journey.filter(q => stopXZ[q.stop_id]) : [];
    handles = wanted.map(q => {
      const lead = h("i", {"aria-hidden": "true"});
      const b = h("button", {type: "button", class: "atlas-handle", "data-stop": q.stop_sequence}, lead);
      b.addEventListener("click", () => jump(q.t));
      return {q, b, lead};
    });
    groups = [];
    groupKey = "";
    closeChooser();
    handleLayer.replaceChildren(...handles.map(x => x.b));
  }
  const stopWords = (q, now) => `${q.name}, ${q.measure === "arrival" ? "arrival" : "departure"} ${fmt(q.t)}${q.t <= now ? `, ${RESULT_WORDS[q.result] ?? q.result}` : ""}`;
  function closeChooser({focus = false} = {}) {
    if (chooser.hidden) return;
    chooser.hidden = true;
    chosen?.b.setAttribute("aria-expanded", "false");
    if (focus) chosen?.b.focus({preventScroll: true});
    chosen = null;
  }
  // The stops of one shared target, as a list to choose from.
  function openChooser(g) {
    closeChooser();
    chosen = g;
    g.b.setAttribute("aria-expanded", "true");
    const now = sec();
    chooser.replaceChildren(h("div", {class: "atlas-micro"}, `${g.items.length} stops here`), ...g.items.map(({q}) => {
      const st = STATES[STATE_OF[q.result] ?? 3];
      const b = h("button", {type: "button", class: "atlas-line"}, h("span", {class: "atlas-line-name"}, q.t <= now ? stateMark(st) : null, q.name), h("span", {}, time(q.t)));
      b.setAttribute("aria-label", `${stopWords(q, now)}. Go to this stop.`);
      b.addEventListener("click", () => { closeChooser(); jump(q.t); canvas.focus({preventScroll: true}); });
      return b;
    }));
    chooser.hidden = false;
    // Beside its target where there is room, and always whole inside the map.
    const W = stage.clientWidth, H = stage.clientHeight, w = chooser.offsetWidth, hh = Math.min(chooser.scrollHeight, H - 16);
    const left = g.at[0] < W / 2 ? g.at[0] + 30 : g.at[0] - 30 - w;
    chooser.style.left = `${clamp(left, 8, Math.max(8, W - w - 8))}px`;
    chooser.style.top = `${clamp(g.at[1] - hh / 2, 8, Math.max(8, H - hh - 8))}px`;
    chooser.querySelector("button").focus({preventScroll: true});
  }
  function placeHandles() {
    if (!handles.length) return;
    const phone = mobile(), size = phone ? 46 : 28, now = sec(), i = current();
    const anchors = handles.map(({q}) => world.screen(...stopXZ[q.stop_id]));
    if (!phone) {
      if (groups.length) { for (const g of groups) g.b.remove(); groups = []; groupKey = ""; closeChooser(); }
      const at = world.spread(anchors, size);
      handles.forEach(({q, b, lead}, k) => {
        const [ax, ay, on] = anchors[k], [x, y] = at[k], moved = Math.hypot(x - ax, y - ay) > 2.5;
        b.hidden = !on;
        if (!on) return;
        b.style.left = `${x}px`;
        b.style.top = `${y}px`;
        b.classList.toggle("moved", moved);
        b.classList.toggle("on", k === i);
        lead.style.width = moved ? `${Math.hypot(ax - x, ay - y).toFixed(1)}px` : "0";
        lead.style.transform = `rotate(${Math.atan2(ay - y, ax - x)}rad)`;
        const text = `${stopWords(q, now)}. Go to this stop.`;
        if (b.getAttribute("aria-label") !== text) { b.setAttribute("aria-label", text); b.title = q.name; }
      });
      return;
    }
    // A phone: stops that a finger cannot tell apart share one target, which
    // says how many they are and lists them when it is pressed.
    const sets = [];
    handles.forEach((x, k) => {
      const [ax, ay, on] = anchors[k];
      if (!on) { x.b.hidden = true; return; }
      const near = sets.find(s => s.items.some(o => Math.hypot(o.at[0] - ax, o.at[1] - ay) < size));
      const item = {...x, at: [ax, ay]};
      if (near) near.items.push(item); else sets.push({items: [item]});
    });
    const mean = items => [items.reduce((n, o) => n + o.at[0], 0) / items.length, items.reduce((n, o) => n + o.at[1], 0) / items.length];
    // A shared target is a badge with a count. It never lies over the stop
    // the clock is at: that stop's mark and ring stay in view, and the badge
    // stands over the other stops of its group, clear of the ring.
    const here = journey[i], CLEAR = 36;
    const clear = (s, p) => {
      const cur = s.items.find(o => o.q === here);
      if (!cur || s.items.length < 2) return p;
      let dx = p[0] - cur.at[0], dy = p[1] - cur.at[1];
      const d = Math.hypot(dx, dy);
      if (d >= CLEAR) return p;
      if (d < .5) { dx = 1; dy = -.35; }
      const n = Math.hypot(dx, dy);
      return [cur.at[0] + dx / n * CLEAR, cur.at[1] + dy / n * CLEAR];
    };
    for (const s of sets) {
      const cur = s.items.find(o => o.q === here);
      s.at = clear(s, mean(cur && s.items.length > 1 ? s.items.filter(o => o !== cur) : s.items));
    }
    const at = world.spread(sets.map(s => s.at), size).map((p, k) => clear(sets[k], p));
    const key = sets.map(s => s.items.map(o => o.q.stop_sequence).join("+")).join("|");
    if (key !== groupKey) {
      groupKey = key;
      closeChooser();
      for (const g of groups) g.b.remove();
      groups = sets.filter(s => s.items.length > 1).map(s => {
        const b = h("button", {type: "button", class: "atlas-handle atlas-group", "aria-expanded": "false"}, h("span", {"aria-hidden": "true"}, String(s.items.length)));
        const g = {b, items: s.items, at: s.at};
        b.addEventListener("click", () => (chosen === g ? closeChooser() : openChooser(g)));
        handleLayer.append(b);
        return g;
      });
    }
    let n = 0;
    sets.forEach((s, k) => {
      const [x, y] = at[k];
      if (s.items.length === 1) {
        const {q, b, lead} = s.items[0];
        b.hidden = false;
        b.style.left = `${x}px`;
        b.style.top = `${y}px`;
        b.classList.remove("moved");
        lead.style.width = "0";
        const text = `${stopWords(q, now)}. Go to this stop.`;
        if (b.getAttribute("aria-label") !== text) b.setAttribute("aria-label", text);
        return;
      }
      const g = groups[n++];
      g.items = s.items;
      g.at = [x, y];
      for (const o of s.items) o.b.hidden = true;
      g.b.style.left = `${x}px`;
      g.b.style.top = `${y}px`;
      const text = `${s.items.length} stops here: ${s.items.map(o => o.q.name).join(", ")}. Show them.`;
      if (g.b.getAttribute("aria-label") !== text) g.b.setAttribute("aria-label", text);
    });
  }

  // --- the dock ----------------------------------------------------------------------

  function drawChart() {
    const width = graph.clientWidth || plot.clientWidth;
    if (!width) return;
    const narrow = mobile();
    if (S.mode === "story" && model && placed === "rail-phone") {
      // On a phone the story's time is one slider, with a tick for each timed stop.
      chartTitle.textContent = "Time / a tick for each timed stop";
      key.replaceChildren();
      map = drawStoryStrip(graph, model, {width, date: today()});
    } else if (S.mode === "story" && model) {
      const rail = placed === "rail-desk";
      chartTitle.textContent = rail ? "Stop / time" : narrow ? "Stop times / orange is estimated" : "Time along the route";
      key.replaceChildren(h("span", {}, h("i", {class: "atlas-key-planned"}), "Scheduled"), h("span", {}, h("i", {}), "Estimated"), h("span", {}, h("i", {class: "atlas-key-nearby"}), "Nearby trips"));
      map = drawStoryChart(graph, model, {width, narrow, date: today(), prefer: S.story.shortcuts.map(s => s.stop_id), ...(rail ? {rail: true, height: Math.max(96, graph.clientHeight || 0)} : {})});
    } else if (S.mode === "fleet" && fleet.buses.length) {
      chartTitle.textContent = "Reporting buses / full day";
      const [lo, hi] = fleet.bounds;
      fleetSeries ??= Array.from({length: Math.floor((hi - lo) / 120) + 1}, (_, i) => [lo + i * 120, fleet.buses.reduce((n, b) => n + (sampleBus(b, lo + i * 120) ? 1 : 0), 0)]);
      map = drawFleetChart(graph, fleetSeries, {width, narrow, min: lo, max: hi, date: today()});
      key.textContent = `Two-minute samples · peak ${map.peak}`;
    } else {
      chartTitle.textContent = "No day to replay";
      key.textContent = "";
      graph.replaceChildren();
      map = null;
    }
    const usable = map != null && map.max > map.min;
    // With no clock to run there is no slider: none is drawn, and none can be reached.
    range.disabled = range.hidden = !usable;
    for (const b of [B.back, B.play, B.forward]) b.disabled = !usable;
    scrub.hidden = !usable;
    if (usable) {
      range.min = map.min;
      range.max = map.max;
      range.style.left = `${map.left - 9}px`;
      range.style.width = `${map.width + 18}px`;
    }
  }
  function updateTime() {
    const [lo, hi] = bounds();
    const shown = hi > lo;
    const hm = shown ? time(S.t) : "–", ss = shown ? `:${pad(S.t % 60)}` : "";
    if (clockMain.data !== hm) clockMain.data = hm;
    if (clockSec.textContent !== ss) clockSec.textContent = ss;
    // In the hour that happens twice, the zone tells the two apart ("AM PDT", "AM PST").
    const half = shown ? `${period(S.t)}${zoneMark(today(), S.t)}` : "";
    if (ampm.textContent !== half) ampm.textContent = half;
    if (!map || !shown) return;
    range.value = sec();
    const where = S.mode === "story" ? `, after ${journey[current()].name}` : "";
    range.setAttribute("aria-valuetext", `${fmt(S.t, true)}${where}`);
    scrub.style.left = `${map.left + map.width * (S.t - map.min) / (map.max - map.min)}px`;
    spot.hidden = S.mode !== "story";
    spot.style.top = `${map.y(S.t) - 9}px`;
  }

  // --- tags over the map ---------------------------------------------------------------

  function drawTags(place) {
    const story = S.mode === "story";
    const b = all.find(x => x.id === S.focus);
    if (S.towers && story) {
      for (const q of [...journey].sort((a, z) => z.deviation - a.deviation)) {
        const xz = stopXZ[q.stop_id];
        if (!xz) continue;
        const m = Math.max(0, q.deviation / 60);
        // On the flat map a value sits clear of its stop's target, however short its mark.
        place(`pole-${q.stop_sequence}`, [{mono: signedMinutes(q.deviation)}], world.screen(xz[0], xz[1], S.flat ? Math.max(15, m * world.unitPerMinute + 2) : m * world.unitPerMinute + 2), `atlas-tag atlas-delay${q.result === "late" ? " hot" : ""}`,
          {click: () => jump(q.t), width: 58, dy: -4, label: `${signedMinutes(q.deviation)} minutes${q.result === "late" ? ", late" : ""} at ${q.name}. Go to this stop.`});
      }
      return;
    }
    // On the flat map the stop the clock is at is named first: the place comes before the bus.
    const here = S.flat && story ? journey[current()] : null;
    // A name that must show: above its stop where there is room, else under it, beside it, or one step farther out.
    // On a phone a name is never put a long way under its stop, where it would stand at another stop; and on a
    // short screen's small map it stays at its stop's side or is not shown.
    const around = (id, text, xz, cls, click, label) => {
      const [x, y, on] = world.screen(xz[0], xz[1]), w = text.length * 7 + 20;
      return [[0, -17], [0, 47], [-(w / 2 + 20), 15], [w / 2 + 20, 15], ...(placed !== "rail-phone" ? [[0, -52], [0, 82]] : sideTools() ? [] : [[0, -52]]), [-(w / 2 + 44), 15], [w / 2 + 44, 15]]
        .some(([dx, dy]) => place(id, [text], [x + dx, y + dy, on], cls, {click, width: w, label}));
    };
    // A stop record: its stop named first, then its bus. No other bus is named: the record is the subject.
    if (S.mode === "record") {
      const r = S.record?.result, xz = recordXZ();
      if (!r) return;
      const sel = r.selected, ref = recordRef();
      // The stop's name never covers the record's bus: a place whose tag would lie over the bus mark is passed over
      // (the bus stays seen at its stop, handoff section 21).
      if (xz) {
        const [x, y, on] = world.screen(xz[0], xz[1]), w = sel.stop_name.length * 7 + 20, at = b?.screen;
        const clear = (dx, dy) => !at || !(Math.abs(at[0] - (x + dx)) < w / 2 + 16 && at[1] > y + dy - 30 - 16 && at[1] < y + dy + 16);
        [[0, -17], [0, 47], [-(w / 2 + 20), 15], [w / 2 + 20, 15], ...(mobile() ? [] : [[0, -52], [0, 82]]), [-(w / 2 + 44), 15], [w / 2 + 44, 15]]
          .some(([dx, dy]) => clear(dx, dy) && place("rec-stop", [sel.stop_name], [x + dx, y + dy, on], "atlas-tag atlas-here", {click: () => jump(ref), width: w,
            label: `${sel.stop_name}, stop ${sel.seq} of trip ${sel.trip}. Go to the time of this record.`}));
      }
      // The bus by its number only: a route beside it would be the route of whatever trip it was reporting.
      if (b?.top) place("selected", [recCode.view.busName(b.id)], b.top, "atlas-tag atlas-pin", {click: () => jump(ref), width: 106 + String(b.id).length * 2, dy: S.flat ? -8 : -18,
        label: `Bus ${b.id}, the bus of this record${r.reporting ? `, here reporting ${r.reporting.trip_id ? `trip ${r.reporting.trip_id}` : "no trip"}` : ""}. Go to the time of this record.`});
      return;
    }
    const grouped = q => groups.some(g => g.items.some(o => o.q === q));
    const shortOf = q => S.story.shortcuts.find(s => s.stop_id === q.stop_id)?.label;
    // The stop the clock is at is named first, so that it has the room: by its own name, or, where
    // it shares a target on a phone, by the story's short name for it when it has one.
    if (here && stopXZ[here.stop_id]) {
      const name = grouped(here) ? shortOf(here) ?? here.name : here.name, target = S.story.chapters.findIndex(a => a.stop_id === here.stop_id);
      around(grouped(here) && shortOf(here) ? `place-${here.stop_sequence}` : `stop-${here.stop_sequence}`, name, stopXZ[here.stop_id], "atlas-tag atlas-here",
        () => (grouped(here) && target >= 0 ? showChapter(target) : jump(here.t)), `${name === here.name ? here.name : `${name}: ${here.name}`}, ${fmt(here.t)}. Go to this stop.`);
    }
    // On the flat map the story's bus mark is a place on the route line, worked out from its reports.
    const where = S.flat && story ? " Its mark is placed on the route line between its GPS reports." : "";
    if (b?.top) place("selected", [{i: b.r}, ` Bus ${b.id}`], b.top, "atlas-tag atlas-pin", {click: () => { follow(); saveAddress(); }, width: 106 + String(b.id).length * 2, dy: S.flat ? -8 : -18, label: `${b.r} Bus ${b.id}: route ${b.r}.${where} Follow this bus.`});
    if (!story) for (const q of all) if (q.id !== S.focus && q.top) {
      place(`b-${q.id}`, [{b: q.r}, ` · ${q.id}`], q.top, "atlas-tag atlas-bus", {click: () => selectBus(q.id), width: 74, dy: -13, label: `${q.r} · ${q.id}: bus ${q.id} on route ${q.r}. Select this bus.`});
    }
    if (story && S.flat) {
      // The flat map names the story's places as the reference design does: the two
      // ends of the trip always, then the others where there is room. A name sits
      // clear of every stop's target. On a phone, where close stops share a target,
      // the story's three named places stand beside theirs ("Clinton", "Oak Harbor").
      const ends = new Set([journey[0], journey.at(-1)]);
      const go = q => () => { const j = S.story.chapters.findIndex(a => a.stop_id === q.stop_id); if (j >= 0 && grouped(q)) showChapter(j); else jump(q.t); };
      for (const q of tagOrder) {
        const xz = stopXZ[q.stop_id], short = shortOf(q);
        if (!xz || q === here) continue;
        if (grouped(q)) { if (short) around(`place-${q.stop_sequence}`, short, xz, "atlas-tag", go(q), `${short}: ${q.name}, ${fmt(q.t)}. Go to this stop.`); continue; }
        const label = `${q.name}, ${fmt(q.t)}. Go to this stop.`;
        if (ends.has(q)) around(`stop-${q.stop_sequence}`, q.name, xz, "atlas-tag", () => jump(q.t), label);
        else place(`stop-${q.stop_sequence}`, [q.name], world.screen(xz[0], xz[1]), "atlas-tag", {click: () => jump(q.t), width: q.name.length * 7 + 20, dy: -17, label});
      }
    } else if (story) for (const q of tagOrder) {
      const xz = stopXZ[q.stop_id];
      if (xz) place(`stop-${q.stop_sequence}`, [q.name], world.screen(xz[0], xz[1], 1.1), "atlas-tag", {click: () => jump(q.t), width: q.name.length * 7 + 20, dy: -7, label: `${q.name}, ${fmt(q.t)}. Go to this stop.`});
    }
    if (S.flat) {
      // The flat map names the two islands first, then towns and waters as it gets closer.
      const k = world.k();
      for (const [name, x, z, plate] of ISLANDS) if (k < 1.7) place(`island-${name}`, [name], world.screen(x, z), `atlas-ocean atlas-island${plate ? " atlas-plate" : ""}`, {width: name.length * 15 + 24, height: 34});
      for (const [name, x, z] of TOWNS) if (!story || k > 1.5) place(`city-${name}`, [name], world.screen(x, z), "atlas-tag atlas-town", {width: name.length * 7 + 22, dy: -6});
      if (k > 1.25) for (const [name, x, z] of WATERS) place(`water-${name}`, [name], world.screen(x, z), "atlas-ocean", {width: name.length * 14, height: 24});
      return;
    }
    for (const [name, x, z] of TOWNS) if (!story || cam.dist < 260) place(`city-${name}`, [name], world.screen(x, z, 1), "atlas-tag atlas-town", {width: name.length * 7 + 22, dy: -6});
    if (cam.dist < 730) for (const [name, x, z] of WATERS) place(`water-${name}`, [name], world.screen(x, z, 0), "atlas-ocean", {width: name.length * 14, height: 24});
  }

  // --- the address -----------------------------------------------------------------------

  // The view's address. `as`: the same moment in another way to draw (what
  // "Full replay", "3D model" and "Open full replay" link to).
  function address(as = null) {
    // A stop record keeps its link as it came (its record and its binding, in
    // its own order); only its second and its way to draw are written. With
    // no record on screen (a card, or a read on its way) the address stays as it is.
    if (S.mode === "record") {
      const url = new URL(location.href);
      if (!S.record) return url;
      url.searchParams.set("t", sec());
      // With no map on screen the address keeps the way to draw that it names.
      const kind = as ?? (world?.kind === "none" ? url.searchParams.get("view") : S.flat ? "flat" : "3d");
      if (kind === "3d") url.searchParams.set("view", "3d");
      else if (url.searchParams.get("view") !== "flat") url.searchParams.delete("view");
      // Written again, the query keeps "~" as the Stops page writes it (record-reader.js, recordAddress).
      return new URL(url.href.replace(/%7E/gi, "~"));
    }
    const url = new URL(location.href);
    for (const k of ["view", "story", "t", "bus", "cam", "evidence", "etrip", "gps"]) url.searchParams.delete(k);
    // A plain story address is the story's opening screen. The expanded view
    // is named by its way to draw. The opening screen is named too
    // ("summary") on a device that starts stories in 3D, where a plain
    // address would not give it. The fleet always names its way to draw.
    // (With the summary switched off a plain story address is the flat map,
    // as before it.)
    const kind = as ?? (S.summary ? "summary" : S.flat ? "flat" : "3d");
    if (S.mode === "story" && S.storyId) {
      url.searchParams.set("story", S.storyId);
      if (flatOn && (kind === "3d" || pref() === "3d" || (kind === "flat" && summaryOn))) url.searchParams.set("view", kind);
    } else url.searchParams.set("view", flatOn ? (S.flat ? "flat" : "3d") : "3d");
    const [lo, hi] = bounds();
    if (hi > lo) url.searchParams.set("t", sec());
    // A day with no clock keeps the time it was asked for, so the address
    // still says what its reader meant.
    else if (S.mode === "fleet" && S.askedT != null) url.searchParams.set("t", wholeSecond(S.askedT));
    if (S.mode === "fleet" && (S.focus || (!fleet.buses.length && S.askedBus))) url.searchParams.set("bus", S.focus || S.askedBus);
    // The opening screen has one framing and no layers. From it, the flat map opens on the whole route and the 3D model on the bus.
    if (kind !== "summary") url.searchParams.set("cam", S.summary ? (kind === "3d" ? "follow" : "overview") : camName());
    if (S.reports && S.flat && !S.summary && S.mode === "story") url.searchParams.set("gps", "1");
    if (S.evidence && !as) {
      url.searchParams.set("evidence", S.evidence.seq);
      if (S.evidence.trip !== S.story?.trip.trip_id) url.searchParams.set("etrip", S.evidence.trip);
    }
    // The part after # names the replay day of the 2D page and of the fleet:
    // the day asked for, also when the replay does not have it. A story
    // keeps what its entry has there; a new step to a story, made from the
    // fleet, names the day the page then shows (S.under).
    if (S.mode === "fleet" && (S.wantedDay ?? fleet.day)) url.hash = `#${S.wantedDay ?? fleet.day}`;
    else if (S.mode === "story" && S.under != null) url.hash = S.under;
    return url;
  }
  // Write the view to the address: in place, or (push) as a new step.
  // `state` marks the step: {sheet: true} is the evidence opened over the
  // story, which Close leaves by one step back.
  function saveAddress(push = false, state = {atlas: true}) {
    // Not while the view is starting: its first address is written once, when it is ready.
    if (closed || !world || !opened) return;
    // Not while an address is being shown (Back, Forward): the entry the
    // browser went to stays as it is, whatever the view does to show it.
    if (reading) return;
    // Not while a step back of the view's own is on its way: it is written when that lands.
    if (step) { step.owed = {push: push || step.owed?.push === true, state: push ? state : step.owed?.state ?? state}; return; }
    const url = address();
    if (push) return history.pushState(state, "", url);
    if (url.href === location.href) return;
    // In place: the entry keeps its mark only while it still shows the evidence.
    const kept = {...(history.state ?? {}), atlas: true};
    if (!S.evidence) delete kept.sheet;
    history.replaceState(kept, "", url);
  }
  // One step back that the view takes itself. The browser makes the step a
  // moment later. Until then the view may change, but nothing is written to
  // the address: a write would land on the entry that is being left. When
  // the step has landed (navigated(), or 1.5 seconds at most), the view as
  // it then is, is written to the entry it landed on.
  let step = null;
  function stepBack() {
    let finish;
    const done = new Promise(r => { finish = r; });
    step = {done, finish, owed: null, timer: setTimeout(landed, 1500)};
    history.back();
  }
  function landed() {
    const s = step;
    if (!s) return false;
    step = null;
    clearTimeout(s.timer);
    saveAddress(s.owed?.push ?? false, s.owed?.state);
    s.finish();
    return true;
  }
  // Back or Forward (the page calls this). A step of the view's own has
  // landed; any other shows what the address now asks for.
  function navigated() {
    if (landed() || closed) return;
    restore(readAddress(), {fromHistory: true});
  }

  // --- trip evidence ---------------------------------------------------------------------

  // What the evidence opens with: the picked stop in exact words, and how the
  // delay changed since the timetable stop before it (Figma 55:1334 to
  // 55:1426). Both ends are published times. Where one is missing, the change
  // is unknown, and nothing is said of a cause or of where a limit was passed.
  function evidenceLead(seq) {
    const story = S.story, stops = story.trip.stops.filter(s => s.timepoint), i = stops.findIndex(s => s.stop_sequence === seq);
    if (i < 0) return [];
    const name = s => story.short_names?.[s.stop_id] ?? s.name, state = s => STATES[STATE_OF[s.result] ?? 3];
    const note = s => limitNote({result: s.result, measure: s.measure, deviation: s.deviation_s});
    const s = stops[i], timed = s.observed_s != null, words = timed ? note(s) : null;
    const now = h("p", {class: "atlas-evidence-now"}, h("b", {}, timed ? `${name(s)} · ${fmt(s.observed_s, true)}` : name(s)), `. Scheduled ${fmt(s.scheduled_s)}. ${state(s).word}`, words ? `, ${words}` : "", timed ? `. ${EST}.` : ".");
    if (i === 0) return [now];
    const ends = [stops[i - 1], s], label = h("div", {class: "atlas-row"},
      h("span", {class: "atlas-micro"}, `Route ${story.route.short_name ?? ""} / ${shortDate(story.service_date)}, ${story.service_date.slice(0, 4)}`), h("span", {class: "atlas-change-bus"}, `Bus ${story.bus}`));
    const card = (...inside) => h("section", {class: "atlas-change", "aria-label": "Change in delay"}, label, ...inside);
    if (ends.some(e => e.observed_s == null || e.deviation_s == null)) return [now, card(h("p", {class: "atlas-change-none"}, "Delay change unknown"),
      h("p", {class: "atlas-fine"}, `${s.observed_s == null && stops[i - 1].observed_s == null ? "Both times are" : "One time is"} missing. We need both times to compare the delays.`))];
    const by = ends[1].deviation_s - ends[0].deviation_s, clock = d => `${d < 0 ? "−" : "+"}${Math.floor(Math.abs(d) / 60)}:${pad(Math.abs(d) % 60)}`;
    // The scale ends at 8 minutes, or at the longer delay's next whole minute; the mark is at 5.
    const most = Math.max(480, ...ends.map(e => Math.ceil(e.deviation_s / 60) * 60)), part = d => `${(100 * Math.max(0, d) / most).toFixed(2)}%`;
    const bar = e => h("li", {class: `atlas-${state(e).key}`}, h("div", {class: "atlas-row"}, h("b", {}, name(e)), h("b", {class: "atlas-change-by"}, clock(e.deviation_s))),
      h("span", {class: "atlas-change-bar", "aria-hidden": "true"}, h("i", {style: `width:${part(e.deviation_s)}`}), h("u", {style: `left:${part(300)}`})),
      h("div", {class: "atlas-row"}, h("span", {}, `${fmt(e.observed_s, true)}${e.measure === "arrival" ? " (arrival)" : ""}`), h("span", {class: "atlas-change-by"}, state(e).word)));
    return [now, card(
      h("p", {class: `atlas-change-big${by > 0 ? " more" : ""}`}, by ? duration(by) : "No change"), h("p", {class: "atlas-change-what"}, `${by > 0 ? "more delay " : by < 0 ? "less delay " : "in delay "}between timed stops`),
      h("ul", {}, ...ends.map(bar)),
      h("p", {class: "atlas-fine"}, "The mark shows the 5-minute limit.", ends[0].result === "on_time" && ends[1].result === "late" && ends[0].deviation_s < 300 ? ` At ${name(ends[0])}, ${duration(300 - ends[0].deviation_s)} remained.` : ""),
      h("p", {class: "atlas-micro"}, "GPS estimates / Pacific time"))];
  }

  // The records behind the story: every timetable stop of the trip, and of
  // the trips near it, as the published stop events have them.
  //   push    opened from the panel: a new step, which Close steps back from
  //   pushed  shown again from such a step (Back, Forward or a reload)
  function openEvidence(seq, {push = false, pushed = false, trip = null} = {}) {
    const story = S.story;
    if (!story) return;
    toggle(false);
    // The step being left keeps the moment the evidence was opened at.
    if (push) saveAddress();
    // An address may name a stop the trip does not have: the stop the clock is at, then.
    if (!story.trip.stops.some(x => x.stop_sequence === seq)) seq = journey[current()].stop_sequence;
    S.evidence = {seq, trip: trip ?? story.trip.trip_id, pushed: push || pushed};
    const trips = [{trip_id: story.trip.trip_id, bus: story.bus, stops: story.trip.stops.filter(s => s.timepoint)}, ...story.nearby.map(n => ({trip_id: n.trip_id, bus: n.bus, stops: n.stops}))];
    const pick = h("select", {id: "atlas-evidence-trip"}, ...trips.map(t => {
      const first = t.stops[0];
      return h("option", {value: t.trip_id, selected: t.trip_id === S.evidence.trip ? "" : null}, `${fmt(first.scheduled_s)} · trip ${t.trip_id}${t.bus ? ` · bus ${t.bus}` : ""}${t.trip_id === story.trip.trip_id ? " (this story)" : ""}`);
    }));
    const table = h("div", {class: "atlas-table-wrap"});
    const lead = h("div", {class: "atlas-lead"});
    const live = h("p", {class: "atlas-fine", role: "status"});
    const draw = () => {
      const t = trips.find(x => x.trip_id === pick.value) ?? trips[0], mine = t.trip_id === story.trip.trip_id;
      S.evidence.trip = t.trip_id;
      // The picked stop is a stop of the story's own trip.
      lead.replaceChildren(...(mine ? evidenceLead(S.evidence.seq) : []));
      const rows = t.stops.map(s => {
        const timed = s.observed_s != null, branch = story.axis[s.stop_id]?.branch === true;
        const go = mine && timed ? h("button", {type: "button", class: "atlas-text-btn"}, "Show on the map") : null;
        go?.addEventListener("click", () => showOnMap(s.observed_s));
        const state = STATES[STATE_OF[s.result] ?? 3];
        return h("tr", {class: mine && s.stop_sequence === S.evidence.seq ? "on" : "", "data-seq": s.stop_sequence},
          h("th", {scope: "row"}, `${s.stop_sequence}. ${s.name}`, h("small", {}, `Stop ${s.stop_id}${branch ? " · another branch of the route" : ""}`)),
          h("td", {}, fmt(s.scheduled_s)),
          h("td", {}, timed ? `${fmt(s.observed_s, true)}${s.measure === "arrival" ? " (arrival)" : ""}` : "–"),
          h("td", {}, timed ? `${signedMinutes(s.deviation_s)} min` : "–"),
          h("td", {}, h("span", {class: `atlas-result atlas-${state.key}`}, stateMark(state), RESULT_WORDS[s.result] ?? s.result ?? "–")),
          h("td", {}, sourceName(s.source)),
          h("td", {}, go ?? ""));
      });
      table.replaceChildren(h("table", {class: "atlas-table"},
        h("caption", {}, `Trip ${t.trip_id} on ${longDate(story.service_date)}: timetable stops`),
        h("thead", {}, h("tr", {}, ...["Stop", "Scheduled", "Estimated", "Difference", "Result", "Timed from", ""].map(c => h("th", {scope: "col"}, c || h("span", {class: "atlas-visually-hidden"}, "On the map"))))),
        h("tbody", {}, ...rows)));
      table.querySelector("tr.on")?.scrollIntoView?.({block: "nearest"});
    };
    pick.addEventListener("change", () => { draw(); saveAddress(); });
    const closeBtn = h("button", {type: "button", class: "atlas-round", "aria-label": "Close"}, ic("close"));
    closeBtn.addEventListener("click", () => closeEvidence());
    const src = story.sources;
    // From the opening screen: the two ways to the expanded view.
    let opening = [];
    if (S.summary) {
      const able = canDraw();
      const way = (kind, text, small) => {
        const a = h("a", {href: hrefFor(kind), "data-key": `expand-${kind}`, "aria-disabled": kind === "3d" && !able ? "true" : null}, `${text} →`, small ? h("small", {}, small) : null);
        a.addEventListener("click", e => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          expand(kind);
        });
        return a;
      };
      opening = [
        h("div", {class: "atlas-expand"}, way("flat", "Full replay"), way("3d", "3D model", able ? MODEL_SIZE : "not in this browser")),
      ];
    }
    evidence.replaceChildren(
      h("div", {class: "atlas-row atlas-evidence-head"}, h("h2", {id: "atlas-evidence-title"}, "Trip evidence"), closeBtn),
      lead,
      ...opening,
      h("p", {}, `Route ${story.route.short_name ?? ""}, ${longDate(story.service_date)}. Each row is one published stop record. A stop is on time from 1 minute early to 5 minutes late. The last stop is timed by arrival, and an early arrival counts as on time.`),
      h("div", {class: "atlas-field"}, h("label", {for: "atlas-evidence-trip"}, "Trip"), pick),
      table,
      h("p", {class: "atlas-fine"}, `Saved copy of the published records (${src.events_version}, timetable ${src.timepoints}). `,
        h("a", {href: "methods.html#arrival-and-departure-times"}, "How a stop is timed"), " · ", h("a", {href: "limits.html"}, "Limits")),
      live);
    draw();
    if (!evidence.open) evidence.showModal();
    if (push) saveAddress(true, {atlas: true, sheet: true}); else saveAddress();
    // Whether the live stop tables still hold this day; only then is a link
    // to them offered.
    json("data/views/stops/index.json").then(index => {
      if (S.evidence == null) return;
      const days = index?.days ?? null, stop = story.trip.stops.find(s => s.stop_sequence === S.evidence.seq) ?? story.trip.stops[0];
      if (days == null) live.textContent = "The live stop tables could not be read, so no link to them is shown.";
      else if (days.includes(story.service_date)) live.replaceChildren("This day is still in the live stop tables: ", h("a", {href: `stops.html#${encodeURIComponent(stop.stop_id)}`}, `${stop.name} on the Stops page`), ".");
      else live.textContent = `${longDate(story.service_date)} is no longer in the live stop tables, which keep the last 28 service days. The table above is the saved copy.`;
    });
  }
  // "Show on the map" is one navigation: the evidence closes, the story goes
  // to that stop, and the address gets one new step. Nothing waits on the
  // browser, so nothing can come back later and undo it. Back from there
  // returns to the evidence.
  function showOnMap(t) {
    S.evidence = null;
    if (evidence.open) evidence.close();
    jump(t, {save: false});
    saveAddress(true);
    toMap();
  }
  // On a phone the story is under the map. Coming back from the evidence,
  // the reader sees the map and the stop the clock is at.
  function toMap() {
    if (placed === "rail-phone") root.scrollTo({top: 0, behavior: "auto"});
  }
  // Close and Escape go back one step when opening made one, so they end
  // where Back ends: the story at the same moment. An evidence view opened by
  // its address alone has no such step, and its address is rewritten in place.
  function closeEvidence({fromHistory = false} = {}) {
    // The record evidence (F2) is not a step of the history: it only closes.
    if (!S.evidence) { if (S.mode === "record" && evidence.open) evidence.close(); return; }
    const pushed = S.evidence.pushed;
    S.evidence = null;
    if (evidence.open) evidence.close();
    toMap();
    if (fromHistory) return;
    if (pushed) stepBack(); else saveAddress();
  }
  // The browser tells of a closed dialog a moment after it closed. By then
  // Back may have opened the evidence again: only a dialog that is in fact
  // closed counts.
  on(evidence, "close", () => { if (!evidence.open) closeEvidence(); });
  // Escape: the view closes the evidence itself, in the same turn, so that
  // what it holds and what is on screen never differ.
  on(evidence, "cancel", e => { e.preventDefault(); closeEvidence(); });

  // A reader may ask that trip stories start in the 3D model on this device.
  // The choice is kept on the device only, and an address that names a way
  // to draw still comes first.
  function startIn3d() {
    const box = h("input", {type: "checkbox", id: "atlas-start-3d", checked: pref() === "3d" ? "" : null});
    box.addEventListener("change", () => { setPref(box.checked ? "3d" : null); saveAddress(); });
    return h("p", {class: "atlas-check"}, box, h("label", {for: "atlas-start-3d"}, `Start trip stories in the 3D model on this device (it loads ${MODEL_SIZE} each time). A link that names the flat map still opens the flat map.`));
  }
  function openAbout() {
    playPause(false);
    const closeBtn = h("button", {type: "button", class: "atlas-round", "aria-label": "Close"}, ic("close"));
    closeBtn.addEventListener("click", () => about.close());
    // The rule in one paragraph; about.js then draws it in this one's place.
    const where = h("p", {}, h("b", {}, "Where's the bus? "), `Between two reports up to ${INTERPOLATE_S / 60} minutes apart on the same trip, a bus moves between them. Otherwise it stays at its last report, and it disappears once that report is more than ${HOLD_S / 60} minutes old.`);
    about.replaceChildren(
      h("div", {class: "atlas-row"}, h("h2", {id: "atlas-about-title"}, "About this map"), closeBtn),
      h("p", {}, flatOn ? "Whidbey and Camano Islands with Island Transit's buses, replayed from their saved GPS reports, on a flat relief map or on a 3D model. These are independent estimates, not Island Transit's records."
        : "A model of Whidbey and Camano Islands with Island Transit's buses, replayed from their saved GPS reports. These are independent estimates, not Island Transit's records."),
      where,
      flatOn ? h("p", {}, h("b", {}, "Flat map or 3D model. "), `A trip story opens on the flat map. It is to scale, north is up, and it loads little. The 3D model shows the same buses at the same places and loads ${MODEL_SIZE}. Ride along is in the 3D model only.`) : null,
      flatOn ? startIn3d() : null,
      h("p", {}, h("b", {}, "Moving around. "), flatOn ? "On the flat map, drag to move it. In the 3D model, drag to turn it, and drag with Shift, or with the right button, to slide it. Scroll or pinch to zoom. The buttons at the right do the same."
        : "Drag to turn the model. Drag with Shift, or with the right button, to slide it. Scroll or pinch to zoom. The buttons at the right do the same."),
      h("p", {}, h("b", {}, "Keys. "), "With the model or the panel in focus: Space plays or pauses, the left and right arrows go to the previous or next stop (5 minutes in Fleet), and F follows the bus. On the time slider, arrows move 20 seconds and Page Up and Page Down 5 minutes."),
      h("p", {}, h("b", {}, "On time "), "means 1 minute early to 5 minutes late at a timetable stop. The last stop of a trip is timed by arrival, and an early arrival counts as on time. A late departure shows when a delay was visible. It does not show the cause."),
      h("p", {}, h("b", {}, "The model is a picture. "), flatOn ? "Heights are exaggerated about 5 times. Buses and road widths change with the zoom. Trees and buildings show scale only. The flat map is to scale, and its shading shows the shape of the land only. For streets, use the street map."
        : "Heights are exaggerated about 5 times. Buses and road widths change with the zoom. Trees and buildings show scale only. For a street map, use the 2D view."),
      h("p", {class: "atlas-fine"}, "Elevation: Mapzen terrain tiles. Shoreline and roads: U.S. Census Bureau, 2024. Routes and stops: Island Transit, through Open Island Transit Data. ",
        h("a", {href: "docs.html"}, "Data & docs"), " · ", h("a", {href: "methods.html"}, "Methods"), " · ", h("a", {href: "limits.html"}, "Limits"), " · three.js"));
    about.showModal();
    Promise.all([import("./about.js"), loadSheet(ABOUT_CSS)]).then(([m]) => where.replaceWith(m.whereIsTheBus(flatOn)), () => {});
  }

  // --- the way to draw: flat map or 3D model ----------------------------------------------

  // What an address gets: "summary" (a story's opening screen), or a way to
  // draw the expanded view. One it names comes first. A plain story address
  // gets the opening screen, unless the reader chose 3D for this device.
  const kindFor = a => {
    if (!flatOn) return "3d";
    const opening = summaryOn ? "summary" : "flat";
    if (a.kind === "summary") return opening;
    // A stop record: the flat map, unless the address names a way to draw. A
    // reader's wish to start stories in 3D is a story's, not a record's.
    if (a.rec) return a.kind ?? "flat";
    return a.kind ?? (a.story && pref() !== "3d" ? opening : "3d");
  };
  let reliefMeta = null;
  // Make the scene of one kind on a canvas of its own: {made, c}. The 3D
  // model's library, code and terrain are asked for here and nowhere else.
  // `given` is a signal of the caller's own: aborted when this way to draw
  // is not wanted any more. Then, as when the whole opening is given up, the
  // hidden canvas goes at once and the scene that was being made is freed.
  async function makeWorld(kind, given = null) {
    const c = newCanvas(kind);
    // Laid out, but not seen, while its scene is made.
    c.style.visibility = "hidden";
    c.style.position = "absolute";
    stage.prepend(c);
    const ctl = new AbortController(), signal = ctl.signal, stop = () => ctl.abort();
    for (const from of [ctx.signal, given]) { if (from?.aborted) stop(); else from?.addEventListener("abort", stop, {once: true}); }
    signal.addEventListener("abort", () => c.remove(), {once: true});
    const givenUp = () => { if (signal.aborted) throw new Error("the way to draw was given up"); };
    try {
      let made;
      if (kind !== "3d") {
        reliefMeta ??= json(`${RELIEF}relief.json`);
        // The opening screen's own code and styles come with its map, and with nothing else.
        const [meta, code, opening] = await Promise.all([reliefMeta, loadRelief(), kind === "summary" ? loadSummary() : null]);
        if (!meta?.projection) { reliefMeta = null; throw new Error("the map could not be loaded"); }
        givenUp();
        if (!projection || projection === NOWHERE) projection = makeProjection(meta.projection);
        if (opening) front ??= opening.createSummary(summaryApi);
        made = await code.createRelief(c, {meta, base: RELIEF}, {dark: isDark(), phone: mobile(), signal, front: kind === "summary", onDetail: () => { dirty = true; }});
      } else {
        const [three, geoScene, sceneCode] = await Promise.all([loadThree(), json(`${GEO}scene.json`), loadScene()]);
        if (!geoScene?.projection) throw new Error("the terrain could not be loaded");
        // The terrain (about 3 MB) is not asked for when nobody waits for it any more.
        givenUp();
        if (!projection || projection === NOWHERE) projection = makeProjection(geoScene.projection);
        made = await sceneCode.createScene(three, c, {scene: geoScene, texture: `${GEO}earth.jpg`, heights: `${GEO}earth.png`},
          {dark: isDark(), onLost: () => lost(made), signal});
        made.kind = "3d";
      }
      if (signal.aborted) { made.dispose(); givenUp(); }
      return {made, c};
    } catch (e) {
      c.remove();
      throw e;
    } finally {
      ctx.signal?.removeEventListener("abort", stop);
      given?.removeEventListener("abort", stop);
    }
  }
  const showCanvas = c => { c.style.visibility = ""; c.style.position = ""; };
  // The browser took the 3D model's graphics away. With the flat map on, the
  // view goes on there at the same moment; without it, it closes as before.
  function lost(which) {
    if (closed || which !== world) return;
    if (!flatOn) return close({failure: "lost"});
    setKind("flat", {why: "lost"});
  }
  // The way to draw that is on its way to take the place of the one on
  // screen: {kind, ctl}, or null. One at a time.
  let swap = null;
  // What the reader is told about the 3D model: "loading" while it is on its
  // way, "failed" when it did not arrive, else null. It is said in the note
  // (always in view: on the map, or on a phone at the bar that stays in
  // reach) and, on a phone, at the button that asked for it.
  let modelLoad = null, modelRow = 0;
  function modelStatus(v) {
    modelLoad = v;
    if (v === "loading") kinds.setAttribute("aria-busy", "true"); else kinds.removeAttribute("aria-busy");
    railSig.more = null;
    dirty = true;
    if (v === "loading") {
      const stop = h("button", {type: "button", class: "atlas-text-btn", "data-key": "model-cancel"}, "Cancel");
      stop.addEventListener("click", cancelModel);
      say(`Loading the 3D model (${MODEL_SIZE})…`, {action: stop});
    } else if (v === "failed") {
      const again = h("button", {type: "button", class: "atlas-text-btn", "data-key": "model-retry"}, "Try again");
      again.addEventListener("click", () => setKind("3d"));
      say("The 3D model could not be loaded. Check your connection.", {action: again});
    } else say("");
  }
  // Give up the way to draw that is on its way, if any: by a later request,
  // by a navigation, or by Cancel. Its hidden canvas goes at once (makeWorld),
  // and whatever arrives for it later is thrown away.
  function dropSwap() {
    if (!swap) return false;
    const s = swap;
    swap = null;
    s.ctl.abort();
    if (modelLoad === "loading") modelStatus(null);
    return true;
  }
  // The reader's own Cancel. The focus goes back to where the model was asked
  // for, without a scroll: the reader keeps their place.
  function cancelModel() {
    if (!dropSwap()) return;
    // A choice the reader made while an address was being shown is written when that has ended.
    if (reading) byHand = true;
    spoken.textContent = "The 3D model was not opened. The flat map stays.";
    if (placed === "summary") front.focus();
    else (placed === "rail-phone" ? root.querySelector('[data-key="to-3d"]') : K.flat)?.focus({preventScroll: true});
  }
  // Change the way to draw: "flat", "3d", or "summary" (a story's opening
  // screen, on the flat map's canvas with its own picture). Everything else
  // stays: the mode, the second, the chapter, the evidence, the bus, the
  // layers. Returns whether the view then draws that way. Every call takes
  // the place of a change still on its way, also a call for the way to draw
  // that is already on screen.
  //   why   "lost": the 3D model's graphics went away
  //   read  the call shows an address (restore); any other is the reader's own
  //   push  the change is a new step of the browser's history (expanding the
  //         summary, and going back to it): Back undoes it
  async function setKind(kind, {why = null, read = false, push = false} = {}) {
    if (!world || closed || !flatOn) return false;
    if (kind === "summary" && !summaryOn) return false;
    // The opening screen has no clock controls, so the clock stops here, at
    // the second it shows when the reader asks: before the step being left
    // keeps its moment and before the other way to draw is asked for.
    if (kind === "summary" && S.playing) toggle(false);
    dropSwap();
    // A choice the reader made while an address was being shown is written when that has ended.
    if (!read && reading) byHand = true;
    if (kind === world.kind) {
      if (modelLoad === "failed") modelStatus(null);
      return true;
    }
    if (kind === "3d" && !canDraw()) { say(NO_GL); kindUI(); return false; }
    // The step being left keeps its latest moment, so Back returns to it.
    if (push) saveAddress();
    const mine = swap = {kind, ctl: new AbortController()}, was = S.summary ? (kind === "3d" ? "follow" : "overview") : camName();
    if (kind === "3d") modelStatus("loading");
    else if (modelLoad) modelStatus(null);
    // The wait ends when the scene is made, or at once when this change is
    // given up: whoever asked (a reading of an address, the reader) goes on
    // without waiting for a download that nobody wants any more. What that
    // download brings later is freed where it arrives.
    // (From the 3D model to the flat map: the camera rises first, scene.js. Given up like the load itself.)
    const fly = () => !read && !why && S.mode === "story" && !calm.matches && all.find(b => b.id === S.focus)?.p;
    const loading = makeWorld(kind, mine.ctl.signal).then(async made => (kind === "flat" && fly() && await world.leave?.(() => cam, goal, mine.ctl.signal), made));
    const givenUp = new Promise(done => mine.ctl.signal.addEventListener("abort", () => done(null), {once: true}));
    track(Promise.race([loading, givenUp]).catch(() => null));
    loading.then(late => { if (swap !== mine && world !== late.made) { late.made.dispose(); late.c.remove(); } }, () => {});
    let next;
    try {
      next = await Promise.race([loading, givenUp]);
      if (next == null) return false;
    } catch (e) {
      if (closed || swap !== mine) return false;
      swap = null;
      if (why === "lost") { modelStatus(null); close({failure: "lost"}); return false; }
      console.warn(`the ${kind === "3d" ? "3D model" : kind === "summary" ? "trip summary" : "flat map"} could not be loaded:`, e);
      if (kind === "3d") modelStatus("failed");
      else if (kind === "summary") {
        // The expanded view stays, stopped at the second it showed. Try again asks for the short screen once more, as the same kind of step.
        modelStatus(null);
        const again = h("button", {type: "button", class: "atlas-text-btn", "data-key": "summary-retry"}, "Try again");
        again.addEventListener("click", () => setKind("summary", {push}));
        say("The trip summary couldn't load.", {action: again});
      } else {
        modelStatus(null);
        // With no map on screen the words stand in the map's place (retryMap).
        const again = h("button", {type: "button", class: "atlas-text-btn", "data-key": "flat-retry"}, "Try again");
        again.addEventListener("click", () => setKind("flat"));
        if (world.kind !== "none") say("The flat map could not be loaded. Check your connection.", {action: again});
      }
      return false;
    }
    if (closed || swap !== mine) return false;
    swap = null;
    modelLoad = null;
    kinds.removeAttribute("aria-busy");
    const within = root.contains(document.activeElement), first = world.kind === "none";
    // (A story's reader who asked for this map: the camera starts from the last one.)
    const p = kind !== "summary" && fly();
    const {left, top} = canvas.getBoundingClientRect(), [x, y] = p ? world.screen(...p) : [];
    flight = p && {u: -1, k: world.k(), p, x: left + x, y: top + y};
    world.dispose();
    canvas.remove();
    world = next.made;
    canvas = next.c;
    showCanvas(canvas);
    wireCanvas(canvas);
    S.flat = kind !== "3d";
    S.summary = kind === "summary";
    // A Play pressed in the expanded view while the short screen was on its
    // way stops here: the short screen never shows a clock that runs, and the
    // address written below has the second it shows.
    if (S.summary && S.playing) toggle(false);
    if (first) { placeAll(); drawMapless(); }
    world.setNetwork(Object.values(routePaths).flat());
    S.ride = S.towers = false;
    place();
    // A page that was scrolled (the story on a phone) starts at its top in the other layout.
    root.scrollTop = 0;
    panel.classList.toggle("atlas-folded", mobile() && placed === "float");
    caveat.hidden = !(S.mode === "story" && S.story) || placed !== "float";
    placeNote();
    syncWorld();
    makeHandles();
    drawLegend();
    kindUI();
    labels.clear();
    drawModes();
    drawChart();
    // The same camera by name; the two do not share distances, so it is set, not eased (or flown to, takeOff).
    if (S.mode === "fleet") { if (was === "follow" && all.some(b => b.id === S.focus)) follow(); else overview(); } else if (first && S.mode === "record") frameRecord(); else if (!S.summary) applyCam(was);
    cam = {...goal};
    if (flight) {
      if (S.tracking) [goal.x, goal.z] = p;
      takeOff();
    }
    lastPanel = "";
    railSig = {};
    dirty = true;
    say(why === "lost" ? "The 3D model stopped working. The view goes on with the flat map, at the same moment." : why === "no-webgl" ? `${NO_GL} The view is on the flat map.` : "");
    // The focus was on something this change took away (the map itself, the
    // loading line, a button of the other layout): it goes to the new map.
    const now = document.activeElement;
    if (within && (!root.contains(now) || now === document.body || now.getClientRects().length === 0)) { if (S.summary) front.focus(); else canvas.focus({preventScroll: true}); }
    saveAddress(push);
    return true;
  }
  // Everything placed by the map's own projection: the routes, and (once a map
  // takes the place of none) the buses of the record's day.
  function placeAll() {
    routePaths = Object.fromEntries((ctx.mapData?.routes ?? []).map(r => [r.route_id, (r.paths ?? []).map(p => simplify(p.map(q => projection.project(q[0], q[1]))))]));
    dayFiles.clear();
    if (S.record) {
      const day = S.record.result.selected.date;
      fleet = placeDay(day, S.record.result.day);
      dayFiles.set(day, Promise.resolve(fleet));
      fleetSeries = null;
      all = busesNow();
    }
    pickedRoute = null;
  }
  // The map's place while there is none: what is missing, what still holds, and the map alone once more.
  function drawMapless(tried = false) {
    const none = world.kind === "none", busy_ = mapAgain.getAttribute("aria-disabled") === "true";
    mapless.hidden = !none;
    if (none) root.dataset.map = "none"; else delete root.dataset.map;
    const sel = S.record?.result.selected, what = sel?.measure === "arrival" ? "arrival" : "departure";
    const still = sel ? `You can still check this ${what}.` : "";
    maplessText.textContent = busy_ ? "Loading the map…" : tried ? `The map still couldn't load. ${still}` : still;
    mapAgain.textContent = "Try the map again";
    recView?.placeTools();
  }
  async function retryMap() {
    if (mapAgain.getAttribute("aria-disabled") === "true") return;
    mapAgain.setAttribute("aria-disabled", "true");
    drawMapless();
    await setKind("flat");
    mapAgain.removeAttribute("aria-disabled");
    if (!closed) drawMapless(true);
  }
  // From the opening screen to the expanded view, at the same second and
  // stop: one new step, which Back undoes. Evidence that is open closes
  // first, by its own step back, so that Back from the expanded view ends on
  // the opening screen. And the way back, from the expanded story.
  function expand(kind) {
    if (S.evidence) closeEvidence();
    if (kind === "3d" && !canDraw()) { say(NO_GL); return Promise.resolve(false); }
    return setKind(kind, {push: true});
  }
  const collapse = () => (S.mode === "story" && S.story ? setKind("summary", {push: true}) : Promise.resolve(false));
  const hrefFor = kind => address(kind).href;
  // What the opening screen may read and ask of the view (summary.js).
  const summaryApi = {
    root, stage, header, time, fmt, half: t => period(t).toLowerCase(),
    story: () => S.story, journey: () => journey, model: () => model, second: () => sec(), current: () => current(),
    jump: (t, opts) => jump(t, opts), save: () => saveAddress(),
    evidence: () => openEvidence(journey[current()].stop_sequence, {push: true}),
    expand, href: hrefFor,
    screen: q => world.screen(...stopXZ[q.stop_id]), box: () => [canvas.clientWidth, canvas.clientHeight],
    words: q => stopWords(q, Infinity),
    routeHref: () => { const r = routeById[S.story?.route.route_id]; return r ? `routes.html#${routeSlug(r, r.route_id)}` : null; },
  };

  // --- modes -----------------------------------------------------------------------------

  function drawModes() {
    const storyBtn = h("button", {type: "button", "aria-pressed": S.mode === "story" ? "true" : "false", class: S.mode === "story" ? "active" : ""},
      S.story ? `Route ${S.story.route.short_name ?? ""} story` : "Trip story");
    storyBtn.addEventListener("click", () => S.mode !== "story" && toStory({push: true}));
    const fleetBtn = h("button", {type: "button", "aria-pressed": S.mode === "fleet" ? "true" : "false", class: S.mode === "fleet" ? "active" : ""}, "Fleet");
    fleetBtn.addEventListener("click", () => S.mode !== "fleet" && toFleet({push: true}));
    const days = [...ctx.days].reverse();
    // The picker always says which day the view is about: the story's day, or
    // a day that was asked for and is not in the replay.
    const wanted = S.wantedDay ?? fleet.day;
    const other = S.mode === "story" ? shortDate(S.story.service_date)
      : wanted && !days.includes(wanted) ? `${shortDate(wanted)} (not in the replay)` : !days.includes(fleet.day) ? "Pick a day" : null;
    const day = h("select", {"aria-label": "Replay day", class: "atlas-day"},
      ...(other ? [h("option", {value: "", selected: ""}, other)] : []),
      ...days.map(d => h("option", {value: d, selected: S.mode === "fleet" && d === fleet.day ? "" : null}, `${shortDate(d)}${ctx.noService?.has(d) ? " (no service)" : ""}`)));
    day.addEventListener("change", () => day.value && showFleet(day.value, {push: S.mode !== "fleet"}));
    // From the expanded story, the way back to its opening screen.
    const back = summaryOn && S.mode === "story" && S.story && !S.summary
      ? h("button", {type: "button", class: "atlas-to-summary", "data-key": "to-summary", "aria-label": "Summary: back to the short view of this trip"}, h("span", {"aria-hidden": "true"}, "←"), h("span", {class: "atlas-full-word"}, " Summary")) : null;
    back?.addEventListener("click", collapse);
    modes.replaceChildren(...[back, storyBtn, fleetBtn, day].filter(Boolean));
  }

  // Show the fleet of a day. A day the replay does not have is shown as
  // that: no buses, and the day's own name. Returns false when a later
  // request took its place while its file was on the way.
  //   read  the call shows an address (restore); any other is a choice the
  //         reader made, which takes the place of an address still being shown
  async function showFleet(day, {push = false, t = null, focus = "", read = false} = {}) {
    const my = ++ticket;
    if (!read) asked += 1;
    loads.started += 1;
    toggle(false);
    // A new step: the one being left keeps its latest moment.
    if (push) saveAddress();
    const available = day != null && ctx.days.includes(day);
    let next = EMPTY;
    if (available) {
      if (fleet.day === day && !fleet.failed) next = fleet;
      else {
        busy(`Loading the buses of ${longDate(day)}…`);
        next = await fetchFleet(day);
        if (closed || my !== ticket) { loads.dropped += 1; return false; }
      }
    }
    loads.shown += 1;
    S.mode = "fleet";
    leaveRecord();
    S.wantedDay = day;
    S.focus = focus ?? "";
    S.tracking = S.ride = S.towers = false;
    lastPanel = "";
    if (fleet !== next) fleetSeries = null;
    fleet = next;
    if (next.buses.length) {
      S.day = day;
      S.askedT = S.askedBus = null;
      // The 2D page under the view follows the fleet's day. The view owns the
      // address while it is open: the page changes its day without a write.
      if (ctx.day() !== day) ctx.setDay(day, {quiet: true});
      // With no time asked for: 8 AM Pacific, when most buses are out (on the day the clocks
      // change, not 28,800 elapsed seconds), else the day's first second.
      const [lo, hi] = next.bounds, eight = elapsedAt(day, 8 * 3600);
      S.t = clamp(t ?? (eight != null && lo <= eight && eight <= hi ? eight : lo), lo, hi);
    } else {
      // No clock to run and no bus to follow: keep what was asked, for the address.
      S.day = available ? day : null;
      S.askedT = t == null ? null : wholeSecond(t);
      S.askedBus = focus || null;
    }
    applyMode();
    saveAddress(push);
    return true;
  }

  // Show a trip story. Returns false when it could not be shown, or when a
  // later request took its place.
  //   read  as for showFleet
  async function showStory(id, {push = false, t = null, cam: view = null, read = false} = {}) {
    const my = ++ticket;
    if (!read) asked += 1;
    const turn = asked;
    loads.started += 1;
    toggle(false);
    if (push) saveAddress();
    // A new step to the story from the fleet: its address names the day the
    // 2D page then shows, not the fleet's day (address()).
    const fromFleet = S.mode === "fleet";
    if (S.story?.id !== id) {
      busy("Loading the trip story…");
      const found = await fetchStory(id);
      if (closed || my !== ticket) { loads.dropped += 1; return false; }
      if (!found) {
        // No story to show: the fleet of the page's own day, under its own
        // date, with a line that says what happened.
        S.storyId = null;
        // The opening screen is a story's: the fleet needs the whole flat map.
        if (S.summary && (!await setKind("flat", {read}) || closed || my !== ticket)) return false;
        const shown = await showFleet(ctx.day() ?? ctx.days.at(-1) ?? null, {read: read && turn === asked});
        if (shown && !closed) say("This trip story could not be loaded.");
        return false;
      }
      useStory(found);
    }
    loads.shown += 1;
    if (!read && fromFleet) S.under = ctx.day() ? `#${ctx.day()}` : "";
    S.mode = "story";
    leaveRecord();
    S.storyId = id;
    S.day = S.story.service_date;
    S.wantedDay = null;
    S.askedT = S.askedBus = null;
    // With no time asked for: where the story was left, else the opening screen's own first moment, else the first chapter.
    S.t = clamp(t ?? S.storyT ?? (S.summary ? front.opening(S.story, journey) : null) ?? S.story.chapters[0].at_s, model.start, model.end);
    S.focus = S.story.bus;
    S.tracking = S.ride = S.towers = false;
    applyMode();
    // The flat map opens on the whole route, as the reference design does. (The opening screen has one framing, set as it is drawn.)
    if (!S.summary) applyCam(view ?? S.storyCam ?? (S.flat ? "overview" : "follow"));
    saveAddress(push);
    return true;
  }
  // The two buttons: to the story (at the moment it was left), and to the
  // fleet of the story's own day at the same moment. When the replay no
  // longer holds that day, the panel says so: no other day is put under the
  // story's date.
  function toStory(opts = {}) {
    saveAddress();
    return showStory(S.storyId ?? S.story?.id ?? DEFAULT_STORY, opts);
  }
  function toFleet({push = false} = {}) {
    saveAddress();
    const fromStory = S.mode === "story" && S.story != null;
    if (fromStory) { S.storyT = S.t; S.storyCam = camName(); }
    return showFleet(fromStory ? S.story.service_date : ctx.day() ?? ctx.days.at(-1) ?? null,
      {push, t: fromStory ? S.t : null, focus: fromStory ? S.story.bus : ""});
  }

  // Hand the scene what the mode shows: the story's route, stops, delay
  // columns and (on the flat map) its bus's GPS reports, or nothing of them.
  function syncWorld() {
    if (S.mode === "story" && S.story) {
      const placed = journey.filter(q => stopXZ[q.stop_id]);
      world.setFeatured(hero.path);
      world.setPick(null);
      world.setStops(S.flat ? placed.map(q => ({x: stopXZ[q.stop_id][0], z: stopXZ[q.stop_id][1], t: q.t, result: q.result})) : placed.map(q => stopXZ[q.stop_id]));
      world.setPillars(placed.map(q => ({x: stopXZ[q.stop_id][0], z: stopXZ[q.stop_id][1], minutes: q.deviation / 60})));
      world.setReports?.(storyReports);
    } else if (S.mode === "record") {
      // A stop record: its route is picked by the loop; the 3D model marks its stop with one disk (the flat map draws its own mark).
      const xz = recordXZ();
      world.setFeatured(null);
      world.setStops(!S.flat && xz ? [xz] : []);
      world.setPillars([]);
      world.setReports?.([]);
    } else {
      world.setFeatured(null);
      world.setStops([]);
      world.setPillars([]);
      world.setReports?.([]);
    }
    pickedRoute = null;
  }

  // Put the scene, the panel and the dock in step with the mode.
  function applyMode() {
    root.dataset.mode = S.mode;
    place();
    panel.classList.toggle("atlas-folded", mobile() && placed === "float");
    // A 3D model still on its way stays said, with its Cancel.
    if (modelLoad === "loading") modelStatus("loading"); else { modelLoad = null; say(""); }
    stage.removeAttribute("aria-busy");
    caveat.hidden = !(S.mode === "story" && S.story) || placed !== "float";
    placeNote();
    syncWorld();
    makeHandles();
    drawLegend();
    kindUI();
    all = busesNow();
    drawModes();
    drawChart();
    cameraUI();
    if (S.mode === "fleet") { if (all.some(b => b.id === S.focus)) follow(); else { S.focus = ""; overview(); } }
    else if (S.mode === "record") frameRecord();
    lastPanel = "";
    labels.clear();
    dirty = true;
  }

  // --- a stop record (F2) ------------------------------------------------------------------

  // The record's stop on the map: its place on that day, or null (a place from another day's map is never used).
  const recordXZ = () => {
    const at = S.record?.result.selected.stop_place;
    return at && projection ? projection.project(at.lon, at.lat) : null;
  };
  const recordMark = () => {
    if (S.mode !== "record" || !S.record) return null;
    const xz = recordXZ(), sel = S.record.result.selected;
    return xz ? {x: xz[0], z: xz[1], result: sel.result, timed: sel.timed_s != null} : null;
  };
  // The record and its bus in one frame, with room around them; the stop alone when the bus is not drawn.
  function frameRecord() {
    S.ride = S.towers = false;
    S.tracking = false;
    S.zoomed = true;
    const xz = recordXZ(), bus = all.find(b => b.id === S.focus) ?? busesNow().find(b => b.id === S.focus);
    const pts = [xz, bus?.p].filter(Boolean);
    if (!pts.length) { if (S.flat) Object.assign(goal, world.fit()); cameraUI(); dirty = true; return; }
    const xs = pts.map(q => q[0]), zs = pts.map(q => q[1]), span = 26;
    if (S.flat) {
      // Framed in the room that the map's plates and controls leave (the way to draw and the zoom at the top right,
      // the record's chip at the top left, its legend at the bottom left), so neither the stop nor the bus starts under one.
      const box = stage.getBoundingClientRect(), edge = el => (el && !el.hidden && el.offsetParent !== null ? el.getBoundingClientRect() : null);
      const top = Math.max(0, ...[tools.querySelector(".atlas-kinds"), ...(recView?.plates().slice(0, 1) ?? [])].map(edge).filter(Boolean).map(r => r.bottom - box.top + 8));
      const right = Math.max(0, ...[...tools.children].map(edge).filter(r => r && r.top - box.top > top - 8).map(r => box.right - r.left + 8));
      const bottom = Math.max(0, ...(recView?.plates().slice(1) ?? []).map(edge).filter(Boolean).map(r => box.bottom - r.top + 8));
      Object.assign(goal, world.frame([Math.min(...xs) - span, Math.min(...zs) - span, Math.max(...xs) + span, Math.max(...zs) + span],
        {pad: mobile() ? 28 : 72, inset: [top, right, bottom, 0]}));
    } else {
      Object.assign(goal, {x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2, az: .18, el: .72, dist: mobile() ? 150 : 125});
    }
    cameraUI();
    dirty = true;
  }
  // Leave records: the read on its way is given up (V3), and the record is not on screen any more.
  function leaveRecord() {
    closeRecordEvidence();
    recNav?.leave();
    recBusy = false;
    S.record = null;
  }
  async function recordCode() {
    if (recCode) return recCode;
    recCode = await loadRecordCode();
    recNav ??= recCode.nav.recordNav({io: recCode.io.browserIO(fetch.bind(window), document.baseURI), clock: {decodeDay, sampleBus, lastTimed},
      base: location.href, noService: ctx.noService instanceof Set ? ctx.noService : null});
    recView ??= recCode.view.createRecordView(recordApi);
    return recCode;
  }
  // Show what the navigation owner holds: the record on screen, the time and
  // the way to draw that the latest address asked for. `fresh`: the record is
  // another one than before (its map and its frame are made again).
  function useRecord(st) {
    const shown = st.shown, sel = shown.result.selected, changed = S.record?.version !== shown.version || S.mode !== "record";
    S.mode = "record";
    S.record = shown;
    S.day = sel.date;
    S.wantedDay = null;
    S.askedT = S.askedBus = null;
    if (changed) {
      // Evidence of another record never stays open over this one.
      closeRecordEvidence();
      // The day's buses come from the record's own pair: the files that the reader checked, read once.
      const placed_ = placeDay(sel.date, shown.result.day);
      dayFiles.set(sel.date, Promise.resolve(placed_));
      if (fleet !== placed_) fleetSeries = null;
      fleet = placed_;
      S.focus = sel.bus ?? "";
    }
    const [lo, hi] = bounds(), ref = recordRef();
    S.t = clamp(st.view.t ?? ref, lo, hi);
    if (changed) { applyMode(); cam = {...goal}; if (world.kind === "none") drawMapless(); }
    else dirty = true;
  }
  // The record's code did not load: what the link asks for, in words, and the
  // same request again. `state` is "failed" or "opening" (the retry on its way).
  function drawLost(state, href) {
    const k = requestedRecord(href), held = k != null && ctx.days.includes(k.date), date = k ? `${shortDate(k.date)}, ${k.date.slice(0, 4)}` : "";
    lostAsked.replaceChildren(...[h("p", {class: "atlas-micro"}, h("span", {}, "Requested record"), date ? [h("span", {"aria-hidden": "true"}, "/"), h("span", {}, date)] : null), h("h1", {}, k ? `Trip ${k.trip}` : "Stop record"),
      k ? h("p", {}, h("span", {}, `Stop ${k.seq} of the trip`), k.stop ? [h("span", {"aria-hidden": "true"}, "/"), h("span", {}, `Stop ID ${k.stop}`)] : null) : null].filter(Boolean));
    lostTitle.textContent = state === "opening" ? "Opening the record…" : "The record couldn't load";
    lostText.textContent = state === "opening" ? "Your link stays the same." : "Try again to open the same record. Your link is unchanged.";
    if (state === "opening") lostAgain.setAttribute("aria-disabled", "true"); else lostAgain.removeAttribute("aria-disabled");
    // Only the day that the link names, and only while the replay holds it: no other day stands in.
    lostDay.hidden = !held;
    if (held) { lostDay.href = `replay.html#${k.date}`; lostDay.textContent = `Open the replay for ${shortDate(k.date)}`; }
  }
  async function retryRecord() {
    if (lostAgain.getAttribute("aria-disabled") === "true") return;
    // Several tries in place failed: the same address once more, as a new load of the page.
    if (recordTries > 2) return location.reload();
    const within = lostBox.contains(document.activeElement);
    drawLost("opening", location.href);
    if (await showRecord(location.href) && !closed && placed === "record") { if (within) recView.focus(); saveAddress(); }
  }
  // A stop record by its address (`href`): read by the navigation owner, at
  // most once for the same record, and shown when it is still the latest
  // request. Returns false when a later request took its place.
  //   read    the call shows an address (restore); any other is the reader's own
  //   fresh   past memory and every cache (Try again, "as it is now")
  async function showRecord(href, {read = false, fresh = false} = {}) {
    const my = ++ticket;
    closeRecordEvidence();
    if (!read) asked += 1;
    toggle(false);
    // The styles of "the record couldn't load" come with the request, while the connection may still be there (lost.css).
    const styles = recCode ? null : loadSheet(LOST_CSS).catch(() => {});
    try { await recordCode(); } catch (e) {
      await styles;
      if (closed || my !== ticket) return false;
      console.warn("the stop record's code could not be loaded:", e);
      // The request stays on screen as it was asked, with the same request once
      // more: no other day and no empty fleet stand in for it.
      const k = requestedRecord(href);
      if (S.mode !== "record" || placed !== "lost") {
        S.mode = "record";
        S.record = null;
        S.focus = "";
        fleet = EMPTY;
        fleetSeries = null;
        S.day = null;
        S.wantedDay = k?.date ?? null;
        S.askedT = readAddress(new URL(href, location.href).href).t;
        S.askedBus = null;
        applyMode();
      }
      drawLost("failed", href);
      return false;
    }
    if (closed || my !== ticket) return false;
    // Into record mode at once: the column says that the record is being checked, and nothing else stands in for it.
    if (S.mode !== "record" || placed === "lost") { S.mode = "record"; S.record = null; S.focus = ""; fleet = EMPTY; fleetSeries = null; applyMode(); }
    const going = recNav.open(href, {fresh});
    recBusy = recNav.busy();
    dirty = true;
    const out = await going;
    if (closed) return false;
    if (my !== ticket) { recBusy = recNav.busy(); return false; }
    recBusy = recNav.busy();
    const st = recNav.state();
    if (out.state === "superseded") return false;
    if (st.shown && (out.state === "shown" || out.state === "same")) useRecord(st);
    else if (st.shown && S.record !== st.shown) useRecord(st);
    // A way to draw named by the address of the same record (N3); a choice the reader made on the way stays theirs.
    if (st.view.kind && !byHand && flatOn && opened && world.kind !== "none" && st.view.kind !== (S.flat ? "flat" : "3d") && (st.view.kind !== "3d" || canDraw())) await setKind(st.view.kind, {read: true});
    if (out.state === "card" && st.card?.reason === "day_not_in_replay" && !S.record) say("");
    railSig = {};
    dirty = true;
    return true;
  }
  // The fleet of the record's day at the same second, with the record's bus followed: a new step, which Back undoes.
  function wholeDay() {
    const r = S.record;
    if (!r) return;
    // showFleet keeps this entry's moment first (its address is still the record's), then makes the new step.
    return showFleet(r.result.selected.date, {push: true, t: sec(), focus: r.result.selected.bus ?? ""});
  }
  // A card's action: Try again and "as it is now" read past every cache, from this view; any other is a link.
  async function recordAct(a) {
    if (a?.act === "retry") { const href = recNav.state().card?.requested; if (href) await showRecord(href, {fresh: true}); return; }
    if (a?.fresh && a.href) { saveAddress(); history.pushState({atlas: true}, "", a.href); await showRecord(a.href, {fresh: true}); }
  }
  // The record evidence: what the record is made of, as published, and how this page checked it. Not a step of
  // the history: Close and Escape close it, and the focus goes back where it was.
  // It is the evidence of one record: `evidence.dataset.record` names it, and
  // any navigation closes it (closeRecordEvidence). The dialog gives the focus
  // back to what had it; when that is gone (the view closed), the view or the
  // page under it takes the focus as it does after any close.
  function closeRecordEvidence() {
    if (S.evidence || !evidence.open) return;
    evidence.close();
    delete evidence.dataset.record;
  }
  function openRecordEvidence() {
    const r = S.record?.result;
    if (!r) return;
    toggle(false);
    const sel = r.selected, closeBtn = h("button", {type: "button", class: "atlas-round", "aria-label": "Close"}, ic("close"));
    closeBtn.addEventListener("click", () => evidence.close());
    const rows = recCode.view.evidenceRows(r, (t, sec_) => fmtOn(sel.date, t, sec_));
    const dl = h("dl", {class: "atlas-rec-dl"}, ...rows.flatMap(([k, v, code]) => [h("dt", {}, k), h("dd", {}, v, code ? h("code", {}, code) : null)]));
    const at = ms => new Date(ms).toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit"});
    const files = r.records?.pair ? `replay day ${r.records.pair.replay_sha256.slice(0, 12)}…, ${sel.date}.records.json` : "";
    evidence.replaceChildren(...[
      h("div", {class: "atlas-row"}, h("h2", {id: "atlas-evidence-title"}, "Record evidence"), closeBtn),
      h("p", {}, `One published stop record: stop ${sel.seq} of trip ${sel.trip}, route ${sel.route_name ?? sel.route_id ?? "–"}, ${longDate(sel.date)}. A stop is on time from 1 minute early to 5 minutes late. The last stop of a trip is timed by arrival, and an early arrival counts as on time.`),
      dl,
      r.reporting ? [h("h3", {}, `What ${recCode.view.busName(sel.bus)} was reporting`), h("p", {class: "atlas-rec-other"}, r.reporting.words, " The record above is the stop's own result; the bus's other trip has its own.")] : null,
      h("h3", {}, "How this page checked it"),
      h("p", {class: "atlas-rec-check"},
        r.bound ? "This link was made from a row of the Stops page. Its stop and its record mark were compared with the record as it is published now, and they agree. " : "This address asks for the record as it is published now. ",
        r.unconfirmed ? `The replay could not be reached just now, so this is this tab's copy, checked earlier and kept until ${at(r.valid_until)}. ` : "The replay's index was confirmed with the server when the record was opened. ",
        files ? ["Files: ", h("code", {}, files), ". "] : null,
        r.tripInReplay === false ? `No bus reported trip ${sel.trip} under its own ID that day. ` : ""),
      h("p", {class: "atlas-fine"}, h("a", {href: "methods.html#arrival-and-departure-times"}, "How a stop is timed"), " · ", h("a", {href: "codebook.html"}, "Codebook"), " · ", h("a", {href: "limits.html"}, "Limits"))].flat().filter(Boolean));
    evidence.dataset.record = `${sel.date}~${sel.trip}~${sel.seq}`;
    if (!evidence.open) evidence.showModal();
  }
  // What the record's column may read and ask of the view (record-view.js).
  const recordApi = {
    root, stage, header,
    state: () => ({result: S.record?.result ?? null, card: recNav?.state().card ?? null, busy: recBusy}),
    second: () => sec(), bounds: () => bounds(), playing: () => S.playing,
    jump: (t, opts) => jump(t, {frame: false, ...opts}), save: () => saveAddress(), play: on => playPause(on),
    time: t => time(t), fmt: (t, s_) => fmt(t, s_), half: t => period(t).toLowerCase(),
    wholeDay: () => wholeDay(), act: a => recordAct(a), openEvidence: () => openRecordEvidence(),
    wallClock: ms => new Date(ms).toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit"}),
    // The record's bus at the map's second, as the map draws it (replay-clock.js, sampleBus): null when the record
    // names no bus that can be drawn (none, or two alike), else whether it is drawn, held at a report, and how old that report is.
    busAt: t => {
      const r = S.record?.result, id = r?.selected.bus;
      if (!id || r.reason === "bus_missing" || r.reason === "bus_ambiguous") return null;
      const mine = fleet.buses?.filter(b => b.bus === id) ?? [];
      if (mine.length !== 1) return null;
      const s_ = wholeSecond(t), at = sampleBus(mine[0], s_);
      return at ? {drawn: true, held: at.held, age: s_ - mine[0].t[at.i]} : {drawn: false};
    },
  };

  // --- the loop --------------------------------------------------------------------------

  let pickedRoute = null;
  function render(ms) {
    if (closed) return;
    // The camera eases in small steps. The clock follows real time: at "60×"
    // each frame adds 60 times the real time since the frame before it. The
    // stall policy: one frame never adds more than 1 second of real time, so
    // a pause longer than that (a tab out of sight, a blocked main thread) is
    // not played back as a jump. The clock therefore keeps its labeled rate
    // down to one frame a second, and runs slow below that.
    const elapsed = last ? (ms - last) * .001 : 0;
    const dt = Math.min(.09, elapsed);
    last = ms;
    if (S.playing && !document.hidden) {
      const [, hi] = bounds();
      S.t += Math.min(1, elapsed) * (+speed.value);
      if (S.t >= hi) { S.t = hi; playPause(false); }
      dirty = true;
    }
    // The move is over, or something else asked for another view: the camera
    // eases on from where it is, and the frame is looked at once more.
    if (flight && (flight.u === 1 || calm.matches || flight.to !== aim())) { flight = 0; dirty = true; }
    if (dirty) {
      all = busesNow();
      const b = all.find(x => x.id === S.focus);
      if (S.summary) nudge = false;
      else if (S.flat && b) {
        // The flat map keeps the place a panel leaves free around the bus (the
        // 3D model shifts its picture instead), and brings a bus that left
        // the frame back in: while Play runs, and after a jump.
        if (S.tracking) {
          goal.x = b.p[0] - (placed === "float" && !mobile() ? panel.offsetWidth * .49 / world.k() : 0);
          goal.z = b.p[1];
        } else if ((S.playing || nudge) && !flight) {
          // Only a bus that is leaving what shows of the map: one that is inside it, however near the edge, moves nothing.
          const side = sideTools();
          const [sx, sy] = world.screen(b.p[0], b.p[1]), m = 12, left = placed === "float" && !mobile() ? panel.offsetWidth + 40 : side ? 58 : m, top = placed === "rail-phone" && !side ? 54 : m;
          if (sx < left || sx > canvas.clientWidth - (side ? 58 : m) || sy < top || sy > canvas.clientHeight - m - barCover()) { goal.x = b.p[0] - (left - m) / 2 / world.k(); goal.z = b.p[1]; S.zoomed = false; cameraUI(); }
        }
        nudge = flight && nudge;
      } else if (S.tracking && b) {
        goal.x = b.p[0];
        goal.z = b.p[1];
        if (S.ride && hero) {
          const me = hero.at(S.t);
          if (me) { const a = me.wide - Math.PI / 2 + .64; goal.az = cam.az + Math.atan2(Math.sin(a - cam.az), Math.cos(a - cam.az)); }
        }
      }
      // The fleet: the picked bus's route. A stop record: the record's own route, whatever its bus was reporting.
      const r = (S.mode === "fleet" ? b?.routeId : S.mode === "record" ? S.record?.result.selected.route_id : null) ?? null;
      if (r !== pickedRoute) { pickedRoute = r; world.setPick(routePaths[r] ?? null); }
      const sig = S.mode === "story"
        ? `s${current()}${chapterNow()}${S.list}${S.towers}${panel.classList.contains("atlas-folded")}${caveatOpen()}`
        : `f${fleet.day}${S.focus}${all.map(v => `${v.id}${v.r}${v.trip}${v.held}${v.last?.[1] ?? ""}`).join("")}${panel.classList.contains("atlas-folded")}`;
      // The opening screen draws its own parts, and so does the rail of a story on the flat map.
      if (placed === "summary") front.draw();
      else if (placed === "record") recView.draw();
      else if (placed === "lost") { /* drawn when it changes (drawLost) */ }
      else if (placed !== "float" && S.story) drawRail();
      // A choice in progress in the bus list is not drawn over.
      else if (sig !== lastPanel && !(document.activeElement?.dataset?.key === "bus-pick" && S.playing)) {
        lastPanel = sig;
        redraw(S.mode === "story" && S.story ? storyPanel : fleetPanel);
        cameraUI();
      }
      updateTime();
      if (speak && !S.playing && S.mode === "story" && S.story) {
        const p = journey[current()], st = STATES[STATE_OF[p.result] ?? 3];
        spoken.textContent = `${fmt(S.t, true)}. Last timed stop: ${p.name}, ${p.measure === "arrival" ? "arrived" : "left"} ${fmt(p.t, true)}, ${st.word.toLowerCase()}, ${limitNote(p) ?? ""}.`;
      }
      speak = false;
    }
    let moving = !!flight;
    if (flight) {
      // The first frame shows the start, however long the new map took to
      // load. The distance changes by equal parts, and the bus goes smoothly over the window.
      const {from} = flight, u = flight.u = flight.u < 0 ? 0 : Math.min(1, flight.u + Math.min(.25, elapsed) / (S.flat ? .8 : 1.6)), left = 1 - u * u * (3 - 2 * u);
      const dist = goal.dist * (from.dist / goal.dist) ** left;
      cam = {};
      for (const k in goal) cam[k] = goal[k] + (from[k] - goal[k]) * left * (k === "x" || k === "z" ? dist / from.dist : 1);
      cam.dist = dist;
    } else for (const k in cam) {
      const delta = goal[k] - cam[k];
      if (Math.abs(delta) > .0002 && !calm.matches) {
        moving = true;
        cam[k] += delta * (1 - Math.exp(-dt * (k === "x" || k === "z" ? (S.ride ? 19 : 9) : k === "az" && S.ride ? 3.5 : 6)));
      } else cam[k] = goal[k];
    }
    // The 3D model draws its water all the time. The flat map has nothing
    // that moves by itself: it is drawn again only when something changed.
    if (moving || dirty || (!S.flat && ms - lastDraw > 90)) {
      lastDraw = ms;
      if (S.summary) {
        // One framing: the design's window, where the map's box now is. Nothing eases.
        Object.assign(goal, front.camera(canvas.clientWidth, canvas.clientHeight, world.distOf));
        cam = {...goal};
        world.render({...cam, quiet: front.quiet()}, all);
        front.frame();
      } else if (S.flat) {
        const story = S.mode === "story" && S.story != null;
        world.render({...cam, network: S.mode === "fleet", bus: S.focus, towers: S.towers && story, now: sec(), current: story ? current() : -1, reports: S.reports && story, mark: recordMark(),
          detail: S.mode === "record"}, all);
        placeHandles();
        drawScale();
      } else {
        const [offsetX, offsetY] = shift();
        world.render({...cam, offsetX, offsetY, network: S.mode === "fleet", bus: S.focus, towers: S.towers, ride: S.ride, mark: S.mode === "record"}, all, calm.matches ? 0 : ms);
        needle.style.transform = `rotate(${cam.az}rad)`;
      }
      // (The opening screen names its own places: summary.js.)
      labels.frame(S.summary ? () => {} : drawTags);
      dirty = false;
    }
    raf = requestAnimationFrame(render);
  }

  // --- controls --------------------------------------------------------------------------

  // What a canvas answers to: the wheel, one or two pointers, and a few keys.
  // The 3D model turns under a drag; the flat map moves under it.
  //
  // Two contacts are one gesture with two parts, read from where the gesture
  // began and never from the step before, so that nothing adds up to a drift:
  //   the midpoint of the two contacts moves the map: the place that was
  //     under it at the start stays under it
  //   the distance between them zooms, about that same place, once it has
  //     changed by more than PINCH_SLOP pixels; two fingers that move
  //     together, at a distance that only trembles, do not zoom at all
  // On a phone, where a trip story is a page that scrolls, one finger on the
  // flat map scrolls the page (atlas.css: touch-action pan-y) and two move
  // the map. A gesture with two fingers is never the only way: a tap on the
  // map brings that place to the middle once the reader has zoomed in, and
  // the zoom buttons, Follow and "whole route" do the rest. The first time a
  // finger tries to drag the map sideways, a line says so (twoFingerHint).
  const PINCH_SLOP = 12, TAP_SLOP = 8;
  function wireCanvas(canvas) {
    // The opening screen's map is a picture: it does not move, zoom or take keys, and the page scrolls over it.
    const still = c => c.tabIndex < 0;
    if (still(canvas)) return;
    on(canvas, "wheel", e => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -180, 180) * .0016)); }, {passive: false});
    const pointers = new Map();
    let two = null, one = null;
    const pair = () => {
      const [a, b] = pointers.values(), r = canvas.getBoundingClientRect();
      return {mid: [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top], gap: Math.hypot(a[0] - b[0], a[1] - b[1])};
    };
    // The gesture starts from the view as it is asked to be, not from a camera still easing there.
    const startTwo = () => {
      const {mid, gap} = pair();
      if (S.flat) {
        cam = {...goal};
        const k = world.kOf(goal.dist);
        two = {gap, k, zooming: false, base: gap, at: [goal.x + (mid[0] - canvas.clientWidth / 2) / k, goal.z + (mid[1] - canvas.clientHeight / 2) / k]};
      } else two = {gap, mid};
      one = null;
    };
    on(canvas, "contextmenu", e => e.preventDefault());
    on(canvas, "pointerdown", e => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      two = null;
      one = pointers.size === 1 ? {id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), far: 0, touch: e.pointerType === "touch"} : null;
      if (pointers.size === 2) startTwo();
    });
    const up = e => {
      const tap = e.type === "pointerup" && one?.id === e.pointerId && one.far <= TAP_SLOP && performance.now() - one.at < 600;
      pointers.delete(e.pointerId);
      two = null;
      if (tap && one.touch) tapped(e);
      one = null;
    };
    // A tap on the flat map of a phone's story, once the reader has zoomed in
    // or moved the map: that place comes to the middle. (On the whole route
    // there is nowhere to go, and a stray tap changes nothing.)
    const tapped = e => {
      if (!S.flat || placed !== "rail-phone" || S.zoomed) return;
      const r = canvas.getBoundingClientRect(), k = world.kOf(goal.dist);
      goal.x = clamp(goal.x + (e.clientX - r.left - canvas.clientWidth / 2) / k, -120, 960);
      goal.z = clamp(goal.z + (e.clientY - r.top - canvas.clientHeight / 2) / k, -80, 840);
      S.tracking = false;
      cameraUI();
      dirty = true;
      saveAddress();
    };
    on(canvas, "pointerup", up);
    on(canvas, "pointercancel", up);
    on(canvas, "pointermove", e => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p[0], dy = e.clientY - p[1];
      p[0] += dx;
      p[1] += dy;
      if (one?.id === e.pointerId) one.far = Math.max(one.far, Math.hypot(e.clientX - one.x, e.clientY - one.y));
      if (pointers.size === 2) {
        if (!two) startTwo();
        const {mid, gap} = pair();
        if (S.flat) {
          if (!two.zooming && Math.abs(gap - two.gap) > PINCH_SLOP) { two.zooming = true; two.base = gap; }
          const k = two.zooming ? clamp(two.k * gap / two.base, world.kOf(world.fit().dist * 1.35), world.maxK) : two.k;
          goal.x = clamp(two.at[0] - (mid[0] - canvas.clientWidth / 2) / k, -120, 960);
          goal.z = clamp(two.at[1] - (mid[1] - canvas.clientHeight / 2) / k, -80, 840);
          goal.dist = world.distOf(k);
          cam = {...goal};
          S.tracking = S.zoomed = false;
          cameraUI();
        } else {
          // The 3D model: the distance zooms, as before; the midpoint slides the model (as a drag with Shift does).
          if (gap > 5 && two.gap > 5) zoom(two.gap / gap);
          const mx = mid[0] - two.mid[0], my = mid[1] - two.mid[1];
          if (Math.hypot(mx, my) > .5) {
            const k = goal.dist * .63 / canvas.clientHeight;
            S.ride = false;
            goal.x = clamp(goal.x - k * (mx * Math.cos(goal.az) + my * Math.sin(goal.az)), 90, 810);
            goal.z = clamp(goal.z - k * (my * Math.cos(goal.az) - mx * Math.sin(goal.az)), 50, 760);
            S.tracking = S.zoomed = false;
            cameraUI();
          }
          two = {gap, mid};
        }
        dirty = true;
        return;
      }
      if (S.flat) {
        // On a phone, where the story is a page that scrolls, one finger scrolls the page.
        if (placed === "rail-phone" && e.pointerType === "touch") {
          if (one && Math.abs(e.clientX - one.x) > 24 && Math.abs(e.clientX - one.x) > Math.abs(e.clientY - one.y) * 1.5) twoFingerHint();
          return;
        }
        slide(-dx / world.k(), -dy / world.k());
      } else if (e.shiftKey || e.buttons === 2) {
        const k = goal.dist * .63 / canvas.clientHeight;
        S.ride = false;
        goal.x = clamp(goal.x - k * (dx * Math.cos(goal.az) + dy * Math.sin(goal.az)), 90, 810);
        goal.z = clamp(goal.z - k * (dy * Math.cos(goal.az) - dx * Math.sin(goal.az)), 50, 760);
        S.tracking = S.zoomed = false;
        cameraUI();
      } else {
        if (S.ride) { S.ride = false; cameraUI(); }
        goal.az -= dx * .006;
        goal.el = clamp(goal.el + dy * .006, .24, 1.56);
      }
      dirty = true;
    });
    // Two fingers on the flat map of a phone's story move the map, in every
    // direction: the page does not scroll under them. (One finger still
    // scrolls it: the browser does that, and these are not asked.)
    const twoTouches = e => { if (e.touches.length >= 2 && e.cancelable) e.preventDefault(); };
    on(canvas, "touchstart", twoTouches, {passive: false});
    on(canvas, "touchmove", twoTouches, {passive: false});
    // The model can be turned, and the flat map moved, from the keyboard too.
    on(canvas, "keydown", e => {
      const turn = {ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .08], ArrowDown: [0, -.08]}[e.key];
      if (e.shiftKey && turn && S.flat) { e.preventDefault(); e.stopPropagation(); slide(Math.sign(turn[0]) * 40 / world.k(), -Math.sign(turn[1]) * 40 / world.k()); }
      else if (e.shiftKey && turn) { e.preventDefault(); e.stopPropagation(); goal.az += turn[0]; goal.el = clamp(goal.el + turn[1], .24, 1.56); dirty = true; }
      else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoom(.65); }
      else if (e.key === "-") { e.preventDefault(); zoom(1.55); }
    });
  }
  // Said once in a view, when one finger tries to drag the phone's flat map sideways.
  let hinted = false;
  function twoFingerHint() {
    if (hinted || !note.hidden) return;
    hinted = true;
    const ok = h("button", {type: "button", class: "atlas-text-btn", "data-key": "hint-ok"}, "OK");
    const done = () => { say(""); canvas.focus({preventScroll: true}); };
    // By keyboard and by mouse: the button's click.
    ok.addEventListener("click", done);
    // By touch: the finger's lift on the button itself. This line appears
    // because of a sideways drag, and a drag that lifts while it still moves
    // leaves the browser counting the page as coasting for a moment (it
    // moves nothing: the map takes no sideways scroll). A tap in that moment
    // stops the coasting and is, by the browser's own rule, not made into a
    // click, so a quick tap on OK did nothing. The lift is a touch that did
    // not become a scroll (it can still be cancelled) and ends on the
    // button. The click that may follow is not made (preventDefault), so
    // nothing under the line is pressed in its place.
    ok.addEventListener("touchend", e => {
      const t = e.changedTouches[0];
      if (!e.cancelable || !t || !ok.contains(document.elementFromPoint(t.clientX, t.clientY))) return;
      e.preventDefault();
      done();
    });
    say(S.zoomed ? "Use two fingers to move the map. One finger scrolls the page." : "Use two fingers to move the map, or tap a place to bring it to the middle. One finger scrolls the page.", {action: ok});
  }
  // Move the flat map by a number of scene units, inside the picture.
  function slide(dx, dz) {
    goal.x = clamp(goal.x + dx, -120, 960);
    goal.z = clamp(goal.z + dz, -80, 840);
    cam.x = goal.x;
    cam.z = goal.z;
    S.tracking = S.zoomed = false;
    cameraUI();
    dirty = true;
  }

  function wire() {
    on(B.play, "click", () => playPause(!S.playing));
    on(B.back, "click", () => stopStep(-1));
    on(B.forward, "click", () => stopStep(1));
    on(aboutBtn, "click", openAbout);
    on(mapAgain, "click", retryMap);
    on(lostAgain, "click", retryRecord);
    on(exitBtn, "click", () => close());
    on(C.ride, "click", () => { rideAlong(); saveAddress(); });
    on(T.follow, "click", () => { if (S.tracking) overview(); else follow(); saveAddress(); });
    on(K.flat, "click", () => setKind("flat"));
    on(K.model, "click", () => setKind("3d"));
    on(T.reports, "click", () => { S.reports = !S.reports; cameraUI(); drawLegend(); dirty = true; saveAddress(); });
    on(C.follow, "click", () => { follow(); saveAddress(); });
    on(C.overview, "click", () => { overview(); saveAddress(); });
    on(T.fit, "click", () => { overview(); saveAddress(); });
    on(T.zin, "click", () => zoom(.65));
    on(T.zout, "click", () => zoom(1.55));
    on(T.compass, "click", () => { goal.az = 0; dirty = true; });
    on(T.tilt, "click", () => { goal.el = goal.el > 1.2 ? .59 : 1.52; dirty = true; });
    on(T.towers, "click", () => { elevation(!S.towers); saveAddress(); });
    on(T.detail, "click", () => {
      const v = T.detail.getAttribute("aria-pressed") !== "true";
      T.detail.setAttribute("aria-pressed", v ? "true" : "false");
      T.detail.classList.toggle("active", v);
      world.details(v);
      dirty = true;
    });
    on(T.full, "click", () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.().catch(() => {})));
    // The time slider: a drag sets the time; the keys move in steps that
    // suit a day (20 seconds, 5 minutes, the ends).
    on(range, "input", () => jump(+range.value, {frame: false, save: false}));
    on(range, "change", () => saveAddress());
    on(range, "keydown", e => {
      const move = {ArrowRight: 20, ArrowUp: 20, ArrowLeft: -20, ArrowDown: -20, PageUp: 300, PageDown: -300}[e.key];
      const [lo, hi] = bounds();
      if (move != null) { e.preventDefault(); e.stopPropagation(); jump(S.t + move, {frame: false}); }
      else if (e.key === "Home") { e.preventDefault(); e.stopPropagation(); jump(lo, {frame: false}); }
      else if (e.key === "End") { e.preventDefault(); e.stopPropagation(); jump(hi, {frame: false}); }
    });
    // Pointing at the story chart names the nearest stop.
    on(plot, "pointermove", e => {
      if (S.mode !== "story" || e.pointerType === "touch" || !map) { tip.hidden = true; return; }
      const x = e.clientX - plot.getBoundingClientRect().left;
      const moment = map.min + (x - map.left) / map.width * (map.max - map.min);
      const q = journey.reduce((a, v) => (Math.abs(v.t - moment) < Math.abs(a.t - moment) ? v : a), journey[0]);
      tip.hidden = false;
      tip.style.left = `${clamp(x - 105, 0, plot.clientWidth - 225)}px`;
      tip.replaceChildren(h("b", {}, q.name), h("div", {}, "Scheduled ", h("span", {}, time(q.scheduled))), h("div", {}, q.measure === "arrival" ? "Arrival " : "Departure ", h("span", {}, time(q.t, true))));
    });
    on(plot, "pointerleave", () => { tip.hidden = true; });
    let wasMobile = mobile();
    on(window, "resize", () => {
      if (wasMobile !== mobile()) {
        wasMobile = mobile();
        place();
        panel.classList.toggle("atlas-folded", wasMobile && placed === "float");
        lastPanel = "";
        if (S.towers) elevation(true);
      }
      // The whole flat map stays whole when its box changes size.
      reframe();
      drawChart();
      dirty = true;
    });
    on(root, "scroll", placeNote, {passive: true});
    on(shortScreen, "change", () => { root.dataset.tools = sideTools() ? "side" : "row"; reframe(); dirty = true; });
    on(chooser, "keydown", e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeChooser({focus: true}); } });
    on(chooser, "focusout", e => { if (!chooser.contains(e.relatedTarget) && e.relatedTarget !== chosen?.b) closeChooser(); });
    // Keys work inside the Atlas only, and never take a key from a field.
    on(root, "keydown", e => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || about.open || evidence.open) return;
      const tag = e.target.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "SUMMARY" || tag === "A") return;
      // The opening screen has no Play and no camera: the arrows still step from stop to stop.
      if (e.code === "Space" && tag !== "BUTTON" && !S.summary) { e.preventDefault(); playPause(!S.playing); }
      else if (e.key === "ArrowRight") { e.preventDefault(); stopStep(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); stopStep(-1); }
      else if ((e.key === "f" || e.key === "F") && !S.summary) { follow(); saveAddress(); }
    });
    wireCanvas(canvas);
    // The collector's state, as the page's own navbar says it.
    const pill = document.getElementById("status-pill");
    const mirror = () => { status.textContent = pill ? `${pill.querySelector(".status-state")?.textContent ?? ""}${pill.querySelector(".status-date")?.textContent ?? ""}` : ""; };
    mirror();
    if (pill) {
      const watch = new MutationObserver(mirror);
      watch.observe(pill, {subtree: true, childList: true, characterData: true});
      cleanups.push(() => watch.disconnect());
    }
    // On a phone the map of a story takes what the first screen has left
    // between the title above it and the bar under it (atlas.css).
    const sizes = new ResizeObserver(() => {
      root.style.setProperty("--a-head", `${panel.offsetHeight}px`);
      root.style.setProperty("--a-bar-h", `${bar.offsetHeight}px`);
      // What the bar covers of the foot of the map: the scale and the north mark stand clear of it.
      root.style.setProperty("--a-cover", `${barCover()}px`);
      root.dataset.tools = sideTools() ? "side" : "row";
      placeNote();
      if (placed === "rail-phone") reframe();
      dirty = true;
    });
    sizes.observe(panel);
    sizes.observe(bar);
    sizes.observe(caveat);
    // The whole flat map stays whole when its box changes (a rail that
    // gets another width, a typeface that arrives).
    let stageBox = "";
    const boxed = new ResizeObserver(() => {
      const now = `${stage.clientWidth}x${stage.clientHeight}`;
      if (now === stageBox) return;
      stageBox = now;
      reframe();
      dirty = true;
    });
    boxed.observe(stage);
    cleanups.push(() => boxed.disconnect());
    // The chart is drawn to its box: when the box changes (a typeface
    // arrives, the rail gets another height), it is drawn again.
    let box = "";
    const charted = new ResizeObserver(() => {
      const now = `${graph.clientWidth}x${graph.clientHeight}`;
      if (now === box) return;
      box = now;
      drawChart();
      dirty = true;
    });
    charted.observe(graph);
    cleanups.push(() => charted.disconnect());
    cleanups.push(() => sizes.disconnect());
    const theme = new MutationObserver(() => { world?.setLook(isDark()); dirty = true; });
    theme.observe(document.body, {attributes: true, attributeFilter: ["class"]});
    cleanups.push(() => theme.disconnect());
  }

  // Show what an address asks for, changing only what differs. A day named
  // after "#" is taken as asked, also when the replay does not have it; only
  // an address with no day gets the page's own.
  //
  // This reads, and never writes. From its start to its end (it may wait
  // for the 3D model, a story or a day's file) no part of the view writes
  // to the address (`reading`, saveAddress), and the 2D page changes its day
  // without a write (ctx.setDay quiet). So the entry the browser went to
  // keeps its moment, its evidence, its way to draw, its day after "#" and
  // its mark. Each reading has a number (`asked`): a later one, or a choice
  // the reader makes that shows something else, takes its place, and the
  // earlier one stops where it is. One thing only is written afterwards: a
  // way to draw that the reader chose while the address was being shown
  // (Cancel on the 3D model's loading line, or the other button).
  async function restore(a, {fromHistory = false} = {}) {
    // The record evidence is about the record that was on screen. Every
    // address shown here (Back, Forward, another link) closes it first, so it
    // never lies over another record, a card, or the ordinary page (handoff
    // section 21, finding 1). The trip story's evidence is a step of its own
    // history and is handled below.
    closeRecordEvidence();
    if (!(a.kind === "3d" || (flatOn && a.kind === "flat")) && !a.story && !a.rec) return close({fromHistory: true});
    const my = ++asked, stale = () => closed || my !== asked;
    reading += 1;
    try {
      if (about.open) about.close();
      // Evidence that the address does not name closes first: it would lie
      // over the line that says the 3D model is loading, and over its Cancel.
      if (a.evidence == null && S.evidence) closeEvidence({fromHistory: true});
      // The way to draw that the address asks for, where this browser can.
      // Asked for also when it is the one on screen: that ends a change to
      // the other one that is still on its way.
      const kind = kindFor(a);
      // A story's opening screen is made for a story that is there: its file comes first, so that no frame shows anything else on that screen's map.
      if (kind === "summary" && S.story?.id !== a.story) { await fetchStory(a.story); if (stale()) return; }
      // A record with no map stays readable, and asks for its map when the reader does; anything else needs one.
      if (world.kind === "none" && a.rec) dropSwap();
      else if (kind !== "3d" || canDraw()) { await setKind(kind, {read: true}); if (stale()) return; }
      // A stop record that names the 3D model, in a browser that cannot draw it: the flat map, and a line that says why.
      else if (a.rec && flatOn) { await setKind("flat", {read: true}); if (stale()) return; say(`${NO_GL} The record is on the flat map.`); }
      else dropSwap();
      if (world.kind === "none" && !a.rec) return close({failure: "failed"});
      // A stop record: the navigation owner reads it (record-nav.js), at most once for the same record.
      if (a.rec) { await showRecord(location.href, {read: true}); return; }
      // Any other address leaves the record, and gives up a read on its way (V3).
      leaveRecord();
      if (a.gps !== S.reports && a.story) { S.reports = a.gps; railSig = {}; }
      if (a.story) {
        // The day under the story: what its entry names after "#".
        S.under = location.hash;
        if (S.mode !== "story" || S.story?.id !== a.story) {
          if (!await showStory(a.story, {t: a.t, cam: a.cam, read: true}) || stale()) return;
        } else {
          // A file still on its way for another view is not wanted any more.
          ticket += 1;
          if (a.t != null && a.t !== sec()) jump(a.t, {save: false});
          if (a.cam && !S.summary && a.cam !== camName()) applyCam(a.cam);
        }
        if (closed || S.mode !== "story") return;
        // The 2D page under the story is on the day that the entry names, as
        // a fresh opening of this address has it: that day when the replay
        // holds it, else the page's newest.
        const under = hashDay() != null && ctx.days.includes(hashDay()) ? hashDay() : ctx.days.at(-1) ?? null;
        if (under != null && ctx.day() !== under) ctx.setDay(under, {quiet: true});
        if (a.evidence != null && (!S.evidence || S.evidence.seq !== a.evidence || (a.etrip ?? S.story.trip.trip_id) !== S.evidence.trip)) {
          openEvidence(a.evidence, {trip: a.etrip, pushed: history.state?.sheet === true});
        }
      } else {
        const wanted = hashDay() ?? ctx.day() ?? ctx.days.at(-1) ?? null;
        if (S.mode !== "fleet" || S.wantedDay !== wanted || fleet.failed) {
          if (S.mode === "story" && S.story) { S.storyT = S.t; S.storyCam = camName(); }
          if (!await showFleet(wanted, {t: a.t, focus: a.bus, read: true}) || stale()) return;
        } else {
          ticket += 1;
          if (a.t != null && fleet.buses.length && a.t !== sec()) jump(a.t, {frame: false, save: false});
          S.focus = a.bus;
          all = busesNow();
        }
        if (a.cam === "overview" || !all.some(b => b.id === S.focus)) overview(); else follow();
        lastPanel = "";
      }
    } finally {
      reading -= 1;
      // The reader chose a way to draw while this address was being shown: the entry now says so.
      if (!reading && byHand) { byHand = false; if (!closed && my === asked) saveAddress(); }
    }
  }

  // What the address asks for, as a day and a time, for the 2D page to take
  // over when the view cannot start.
  async function askedMoment() {
    if (want.rec) return {day: requestedRecord(location.href)?.date ?? null, t: want.t};
    if (!want.story) return {day: hashDay() ?? ctx.day() ?? null, t: want.t};
    const index = await json(`${STORIES}index.json`);
    return {day: index?.stories?.find(x => x.id === want.story)?.service_date ?? null, t: want.t};
  }

  // --- start -----------------------------------------------------------------------------

  try {
    // The way to draw. A browser without WebGL 2 gets a trip story on the
    // flat map, and is told why; for the fleet it gets the street map, as before.
    let kind = kindFor(want), noGl = false;
    if (kind === "3d" && !canDraw()) {
      if (!(flatOn && (want.story || want.rec))) throw new Error("no-webgl");
      kind = "flat";
      noGl = true;
    }
    await loadCss();
    if (closed) return null;
    mount();
    sayLoading(kind !== "3d" ? "Loading the map…" : "Loading the islands…");
    // A stop record is read also when its map does not come: the 3D model gives
    // way to the flat map, and the flat map to the record without a map.
    let first = null, noModel = false;
    try { first = await makeWorld(kind); } catch (e) {
      if (closed) return null;
      if (!(want.rec && flatOn)) throw e;
      console.warn("the record's map could not be loaded:", e);
      if (kind === "3d") { noModel = true; kind = "flat"; first = await makeWorld(kind).catch(() => null); if (closed) { first?.made.dispose(); return null; } }
      if (!first) {
        projection ??= NOWHERE;
        first = {made: noWorld(), c: newCanvas("flat")};
        stage.prepend(first.c);
      }
    }
    if (closed) { first.made.dispose(); return null; }
    world = first.made;
    canvas = first.c;
    showCanvas(canvas);
    S.flat = kind !== "3d";
    S.summary = kind === "summary";
    const routes = ctx.mapData?.routes ?? [];
    routeById = Object.fromEntries(routes.map(r => [r.route_id, r]));
    placeAll();
    if (world.kind === "none") drawMapless();
    world.setNetwork(Object.values(routePaths).flat());
    // A name is never put over a control, and never over a stop's target: a
    // target that shows can always be pressed. (A target counts at its own
    // size; the room that labels.js keeps around a control is taken off.)
    const target = b => ({hidden: b.hidden, offsetParent: b.offsetParent, getBoundingClientRect: () => { const r = b.getBoundingClientRect(); return {left: r.left + 6, top: r.top + 6, right: r.right - 6, bottom: r.bottom - 6}; }});
    labels = makeLabels(labelLayer, stage, () => [placed === "float" ? panel : null, ...(sideTools() ? tools.children : [tools]), cams, modes, note, caveat, legend, scaleBar, north, chooser, ...handles.map(x => target(x.b)), ...groups.map(g => target(g.b)),
      ...(placed === "record" && recView ? recView.plates() : [])]);
    wire();
    // An address of this story that cannot have the 3D model it names shows the flat map.
    await restore(noGl || noModel ? {...want, kind: "flat"} : want);
    if (closed) return null;
    opened = true;
    if (noGl && want.rec) say(`${NO_GL} The record is on the flat map.`);
    if (noModel && world.kind !== "none") modelStatus("failed");
    cam = {...goal};
    loading.remove();
    root.classList.remove("atlas-starting");
    if (noGl && !want.rec) say(`${NO_GL} The story is on the flat map.`);
    raf = requestAnimationFrame(render);
    // The view's own address, in place; a mark on the entry (the evidence opened over the story) stays.
    if (address().href !== location.href || !history.state?.atlas) history.replaceState({...(history.state ?? {}), atlas: true}, "", address());
    if (S.summary) front.focus(); else if (placed === "record") recView.focus(); else if (placed === "lost") lostTitle.focus({preventScroll: true}); else exitBtn.focus({preventScroll: true});
  } catch (e) {
    // An opening that was given up has nothing to report.
    if (closed) return null;
    const failure = e?.message === "no-webgl" ? "no-webgl" : "failed";
    if (failure === "failed") console.warn("the 3D view could not start:", e);
    pre = await askedMoment().catch(() => null);
    if (closed) return null;
    await close({failure});
    return null;
  }

  // What tests and measurements read (also at root.atlas).
  return root.atlas = {
    close, navigated,
    // `t` is the playback time (it has a fraction while Play runs); `second`
    // is the whole second that results, labels and the address are read at.
    // `kind` is the way of drawing in use ("flat" or "3d"); `layout` where the
    // clock and the chart sit ("float", "rail-desk", "rail-phone").
    state: () => ({mode: S.mode, story: S.story?.id ?? null, day: S.day, wanted: S.wantedDay ?? null, t: S.t, second: sec(), focus: S.focus, cam: camName(), playing: S.playing,
      chapter: S.story ? chapterNow() : null, buses: all.map(b => b.id), evidence: S.evidence, stepping: step != null,
      kind: world?.kind ?? null, layout: placed, reports: S.reports, towers: S.towers,
      // A stop record (F2): what is on screen, the card, and whether a read is on its way.
      record: S.mode === "record" ? {shown: S.record ? {date: S.record.result.selected.date, trip: S.record.result.selected.trip, seq: S.record.result.selected.seq, stop: S.record.result.selected.stop_id,
        bus: S.record.result.selected.bus, reason: S.record.result.reason ?? null, version: S.record.version,
        timed: S.record.result.selected.timed_s ?? null, own: S.record.result.selected.timed_s ?? S.record.result.selected.scheduled_s ?? null,
        source: S.record.result.selected.source ?? null} : null, card: recNav?.state().card?.reason ?? null, busy: recBusy} : null}),
    // The record's navigation owner (F2), for tests: what memory holds.
    recordMemory: () => recNav?.memory() ?? null,
    // The opening screen's map: where the design's window lies in its box ({k, x, y}), for tests.
    window: () => (S.summary ? {k: world.k(), at: world.screen(0, 0).slice(0, 2)} : null),
    // Where a place of the scene falls on the canvas, and the story's stop targets with the stops they stand for.
    screen: (x, z) => world?.screen(x, z) ?? null,
    stops: () => handles.map(({q, b}) => ({seq: q.stop_sequence, at: world.screen(...stopXZ[q.stop_id]).slice(0, 2), target: [parseFloat(b.style.left), parseFloat(b.style.top)], hidden: b.hidden,
      group: groups.find(g => g.items.some(o => o.q === q))?.items.map(o => o.q.stop_sequence) ?? null})),
    info: () => world?.info() ?? null,
    // Files asked for by view changes: how many changes started, were shown,
    // or were dropped because a later one took their place. idle() resolves
    // when no file is on its way.
    loads: () => ({...loads, pending: pending.size}),
    idle: async () => { while (pending.size) await Promise.allSettled([...pending]); await new Promise(r => setTimeout(r)); },
    loseContext: () => world?.loseContext(),
    camera: () => ({...cam}),
    // The followed bus: its place in the scene and, in a story, how far along the route shape it is.
    bus: () => { const b = all.find(x => x.id === S.focus); return b ? {p: [...b.p], along: S.mode === "story" ? hero?.at(S.t)?.d ?? null : null} : null; },
  };
}
