// The site, shown the same pages with different data behind them.
//
// The pages are rendered once, with the real published files. A scenario
// stands between a page and its data and changes what the page receives, so
// one render can be checked against a holiday, a first day, a long history,
// missing values and missing files.
import {csvFormat, csvParse} from "d3-dsv";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, process.env.SITE_DIR ?? "../../site/_site", "data");

const isDaily = rel => rel === "ontime/daily.csv" || rel === "quality/daily.csv";
const isJson = rel => rel.endsWith(".json");
const day = (iso, plus) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plus);
  return d.toISOString().slice(0, 10);
};

function editCsv(text, edit) {
  const rows = csvParse(text);
  const out = edit(rows.map(r => ({...r})), rows.columns);
  return csvFormat(out, rows.columns);
}

// A day on which no bus was scheduled: every count zero, every share blank.
function holidayRow(last, columns, date, flag) {
  const row = {};
  for (const c of columns) {
    if (c === "service_date") row[c] = date;
    else if (c === "service_expected") row[c] = flag;
    else if (/version|reference|basis/.test(c)) row[c] = last[c];
    else if (/^(scheduled|observed|on_time|early|late|scheduled_trips|vehicles_seen|canceled_trips)$/.test(c)) row[c] = "0";
    else row[c] = "";
  }
  return row;
}

// Every number that sits two or more levels deep becomes null.
function nullLeaves(value, depth = 0) {
  if (Array.isArray(value)) return value.map(v => nullLeaves(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, nullLeaves(v, depth + 1)]));
  }
  return typeof value === "number" && depth >= 2 ? null : value;
}

// Every object below the top level loses its contents.
function hollow(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, v && typeof v === "object" ? (Array.isArray(v) ? [] : {}) : v]),
  );
}

const holiday = flag => (rel, text) => {
  if (isDaily(rel)) {
    return editCsv(text, (rows, columns) => [...rows, holidayRow(rows.at(-1), columns, "2026-11-26", flag)]);
  }
  if (rel === "ontime/recent.json") {
    return JSON.stringify({...JSON.parse(text), days_without_service: ["2026-11-26"]});
  }
  return text;
};

export const SCENARIOS = {
  // The published files as they are.
  real: (rel, text) => text,

  // Thanksgiving in the daily tables, written the way Python's csv module
  // writes it today ("False") and the way the tables will write it ("false").
  "holiday-False": holiday("False"),
  "holiday-false": holiday("false"),

  // The first morning: one service day.
  "one-day": (rel, text) => {
    if (isDaily(rel)) return editCsv(text, rows => rows.slice(0, 1));
    if (rel === "ontime/recent.json") {
      const r = JSON.parse(text);
      for (const route of Object.values(r.routes)) route.daily = (route.daily ?? []).slice(0, 1);
      return JSON.stringify({...r, days: 1, last_service_date: r.first_service_date});
    }
    return text;
  },

  // Four months of history that run across New Year.
  long: (rel, text) => {
    const n = 120, end = "2027-03-20";
    const wobble = i => 0.9 + 0.2 * (((i * 37) % 17) / 17);
    if (isDaily(rel)) {
      return editCsv(text, rows => Array.from({length: n}, (_, i) => {
        const row = {...rows.at(-1), service_date: day(end, i - n + 1)};
        for (const [k, v] of Object.entries(row)) {
          if (/share|coverage|uptime|rate/.test(k) && v !== "" && !Number.isNaN(+v)) {
            row[k] = String(Math.min(1, +v * wobble(i)).toFixed(4));
          }
        }
        return row;
      }));
    }
    if (rel === "ontime/recent.json") {
      const r = JSON.parse(text);
      for (const route of Object.values(r.routes)) {
        const last = (route.daily ?? []).at(-1);
        if (last) {
          route.daily = Array.from({length: 28}, (_, i) => ({
            ...last,
            service_date: day(end, i - 27),
            on_time_share_of_observed: Math.min(1, last.on_time_share_of_observed * wobble(i)),
          }));
        }
      }
      return JSON.stringify({...r, days: 28, first_service_date: day(end, -27), last_service_date: end});
    }
    return text;
  },

  // A new printed timetable took effect, so the route tables start over.
  "schedule-change": (rel, text) => {
    if (rel !== "ontime/recent.json") return text;
    const r = JSON.parse(text);
    return JSON.stringify({
      ...r,
      timetable_reference: "2026-12-27",
      schedule_change: {effective: "2026-12-27", previous_reference: "2026-09-27"},
    });
  },

  // Before the first weekday sample: every sample so far was skipped (the
  // day after Thanksgiving), and one more agency has no figure at all.
  "compare-before-samples": (rel, text) => {
    if (rel !== "compare/summary.json") return text;
    const c = JSON.parse(text);
    c.peers = c.peers ?? [];
    for (const p of c.peers) {
      const pool = p.our_method_on_their_feed;
      if (!pool) continue;
      // Older summaries (before compare/0.3.0) hold one sample, not a pool.
      const samples = pool.samples ?? (pool.service_date ? [pool] : []);
      const skipped = [...(pool.samples_skipped ?? []), ...samples.map(s => ({service_date: s.service_date, sample_start: s.sample_start, reason: "the day after Thanksgiving Day"}))];
      p.our_method_on_their_feed = {...pool, samples_pooled: 0, samples: [], service_dates: [], hours: {}, moments_measured: 0, on_time_share: null, on_time_interval_95: [null, null], samples_skipped: skipped};
      p.classes = (p.classes ?? []).filter(k => k !== "A");
      delete p.island_same_hours;
    }
    c.peers.push({agency: "Nothing Found Transit", region: "Washington", window: null, measured: "", published_share: null, sources: [], classes: []});
    return JSON.stringify(c);
  },

  // A new printed timetable took effect more than a week before the latest day.
  "old-schedule-change": (rel, text) => {
    if (rel !== "ontime/recent.json") return text;
    const r = JSON.parse(text);
    return JSON.stringify({...r, schedule_change: {effective: "2026-11-01", previous_reference: "2026-05-31"}});
  },

  // A timed departure stands in for ten or more missed ones, so the
  // weighted share is not shown.
  "heavy-weights": (rel, text) => {
    if (rel !== "ontime/headline.json") return text;
    const h = JSON.parse(text);
    return JSON.stringify({...h, current: {...h.current, adjusted: {...h.current.adjusted, max_weight: 12, shown: false}}});
  },

  // Files present, numbers missing.
  // A data branch from before periods/0.4.0: no highlights file, no "since".
  "before-highlights": (rel, text) => {
    if (rel === "ontime/highlights.json") return null;
    if (rel !== "ontime/headline.json") return text;
    const {since, ...rest} = JSON.parse(text);
    return JSON.stringify(rest);
  },

  // Nothing ran clearly worse than all buses (ontime/highlights.json).
  // build.json written before the printed timetable check was published.
  "before-printed": (rel, text) => {
    if (rel !== "build.json") return text;
    const build = JSON.parse(text);
    delete build.printed;
    return JSON.stringify(build);
  },
  "nothing-late": (rel, text) => {
    if (rel !== "ontime/highlights.json") return text;
    const h = JSON.parse(text);
    h.running_late.items = [];
    for (const g of h.running_late.groups) g.below_system = false;
    return JSON.stringify(h);
  },
  // A peer sample taken on a Wednesday morning, as when GitHub started the
  // run of December 1, 2026 about 20 hours late.
  "off-plan-sample": (rel, text) => {
    if (rel !== "compare/summary.json") return text;
    const c = JSON.parse(text);
    for (const p of c.peers ?? []) {
      const o = p.our_method_on_their_feed;
      if (!o?.service_dates) continue;
      o.service_dates = [...o.service_dates, "2026-12-02"].sort();
      o.hours = {...o.hours, Wednesday: [7, 8, 9]};
    }
    return JSON.stringify(c);
  },
  // Bus and trip ids that carry markup, as a hostile or broken feed could send
  // them. The page must show them as text (DUE-40).
  "hostile-names": (rel, text) => {
    if (!/^views\/replay\/\d{4}-\d{2}-\d{2}\.json$/.test(rel)) return text;
    const d = JSON.parse(text);
    const bad = '<img src=x onerror="window.__xss=1"><b class="injected">x</b>';
    d.buses = d.buses.map(b => ({...b, bus: `${b.bus}${bad}`}));
    d.trips = d.trips.map(t => ({...t, trip_id: `${t.trip_id}${bad}`}));
    return JSON.stringify(d);
  },
  // DUE-15 and DUE-18: values the pages used to state as fixed text. A
  // previous period of 21 service days, five groups clearly worse (three
  // listed), a peer sample with no departure measured, and the catalog's
  // raw tables, standby table and per-version tables as published.
  "page-claims": (rel, text) => {
    if (rel === "ontime/headline.json") {
      const h = JSON.parse(text);
      return JSON.stringify({...h, change_points: 2.3, previous: {...(h.current ?? {}), days: 21}});
    }
    if (rel === "ontime/highlights.json") {
      const h = JSON.parse(text);
      let extra = 2;
      for (const g of h.running_late.groups) if (!g.below_system && extra > 0) { g.below_system = true; extra--; }
      return JSON.stringify(h);
    }
    if (rel === "compare/summary.json") {
      const c = JSON.parse(text);
      const pool = c.peers?.find(p => p.our_method_on_their_feed)?.our_method_on_their_feed;
      if (pool) pool.samples_skipped = [...(pool.samples_skipped ?? []), {service_date: "2026-12-08", sample_start: "2026-12-08T19:30:00Z", reason: "no departure measured"}];
      return JSON.stringify(c);
    }
    if (rel === "datapackage.json") {
      const d = JSON.parse(text);
      const like = (name, base, extra) => ({...d.resources.find(r => r.name === base), name, title: name, ...extra});
      d.resources.push(
        like("standby", "raw", {}),
        like("standby-fetch-log", "fetch-log", {}),
        like("raw-agency-alerts", "raw", {}),
        like("timepoints", "quality-daily", {path: "timepoints/passio-acc411efc974__timetable-2026-09-27-d7e09c5d/timepoints.csv"}),
      );
      return JSON.stringify(d);
    }
    return text;
  },
  // The latest replay day is a day with no service.
  "replay-holiday": (rel, text) => {
    if (rel !== "ontime/headline.json") return text;
    const h = JSON.parse(text);
    return JSON.stringify({...h, days_without_service: [...(h.days_without_service ?? []), "2026-11-20"]});
  },
  // periods/0.6.0: the headline's ranges with whole bus-days and whole days
  // resampled, about twice as wide as the trip range of the fixture.
  // DUE-58: a holiday in Replay. November 20 has no bus positions and no
  // service; November 19 is listed before it (its file is not in the fixture).
  "replay-empty-day": (rel, text) => {
    if (rel === "ontime/headline.json") {
      const h = JSON.parse(text);
      return JSON.stringify({...h, days_without_service: [...(h.days_without_service ?? []), "2026-11-20"]});
    }
    if (rel === "views/replay/index.json") {
      const x = JSON.parse(text);
      return JSON.stringify({...x, days: ["2026-11-19", ...x.days.filter(d => d !== "2026-11-19")]});
    }
    if (rel === "views/replay/2026-11-20.json") return JSON.stringify({...JSON.parse(text), buses: [], trips: []});
    return text;
  },
  // DUE-63: the routes and stops behind the home page's search fail to load.
  "jump-data-fails": (rel, text) => (rel === "views/stops/index.json" || rel === "ontime/recent.json" ? FAIL : text),
  "grouped-ranges": (rel, text) => {
    if (rel !== "ontime/headline.json") return text;
    const h = JSON.parse(text);
    const level = (low, high, blocks) => ({low, high, blocks, blocks_by_stratum: {weekday: blocks}, stratified: true, design_effect: 3.9});
    const interval_by_cluster = {trip: {...level(0.652, 0.7171, 476), design_effect: 1}, bus_day: level(0.62, 0.75, 52),
      day: level(0.63, 0.74, 2), resamples: 2000, min_blocks_per_day_type: 2, method: "bootstrap over whole blocks, within day type (weekday, weekend)"};
    return JSON.stringify({...h, current: {...h.current, interval_by_cluster}});
  },
  // periods/0.7.0: the error budget on Limits, as published for the 19
  // service days through December 8, 2026.
  "error-budget": (rel, text) => {
    if (rel !== "ontime/headline.json") return text;
    const h = JSON.parse(text);
    return JSON.stringify({...h, current: {...h.current, error_budget: ERROR_BUDGET}});
  },
  // periods/0.6.0: the reasons by hour, every untimed departure of an hour
  // put down to the feed going quiet.
  "hourly-reasons": (rel, text) => {
    if (rel !== "quality/periods.json") return text;
    const q = JSON.parse(text);
    const rows = q.grains.hour.pooled.metrics.timepoint_coverage;
    for (const reason of ["gap", "skipped", "not_reached", "no_reports", "past_when_first_seen", "not_near"]) {
      q.grains.hour.pooled.metrics[`untimed_${reason}`] = rows.map(r => {
        const n = reason === "gap" ? r.denominator - r.numerator : 0;
        return {hour: r.hour, value: Math.round(10000 * n / r.denominator) / 10000, numerator: n, denominator: r.denominator};
      });
    }
    return JSON.stringify(q);
  },
  // Island Transit's rider alerts: a site built before they were gathered
  // (no file), and one built before the first day was processed.
  "before-rider-alerts": (rel, text) => (rel === "alerts/agency-recent.json" ? null : text),
  "no-rider-alerts-yet": (rel, text) => (rel === "alerts/agency-recent.json"
    ? JSON.stringify({first_day: null, last_day: null, days: [], alerts: []}) : text),
  // The prediction scores: a site built before the stage existed (no file),
  // and one built before its first day (the empty shape site_data.py writes).
  // DUE-60: the server fails on the day files; a missing file is a 404.
  "server-error": (rel, text) => (rel === "ontime/daily.csv" || rel === "quality/daily.csv" ? FAIL : text),
  "no-headline": (rel, text) => (rel === "ontime/headline.json" ? null : text),
  "before-predictions": (rel, text) => (rel === "predictions/summary.json" ? null : text),
  "no-predictions-yet": (rel, text) => (rel === "predictions/summary.json"
    ? JSON.stringify({...JSON.parse(text), window: {...JSON.parse(text).window, days: 0, first: null, last: null},
      by_band: {}, by_route: {}, by_stop: {}, by_hour: {}, by_day_type: {}, daily: [],
      phantom: {trips_with_predictions: 0, phantom_trips: 0, phantom_share: null, predicted_not_in_schedule: 0, by_day: [], recent: []}})
    : text),
  nulls: (rel, text) => (isJson(rel) && !rel.startsWith("maps/") ? JSON.stringify(nullLeaves(JSON.parse(text))) : text),

  // Files present, whole sections missing.
  hollow: (rel, text) => (isJson(rel) && !rel.startsWith("maps/") && rel !== "build.json" ? JSON.stringify(hollow(JSON.parse(text))) : text),

  // Nothing published yet: every data file is missing.
  empty: () => null,
};

// Stand between the page and its data. Call before opening the page.
// What a scenario returns for a file the server fails to send (HTTP 503).
export const FAIL = Symbol("fail");

export async function useScenario(page, name) {
  const change = SCENARIOS[name];
  if (!change) throw new Error(`no scenario named ${name}`);
  await page.route("**/data/**", async route => {
    const url = new URL(route.request().url());
    const rel = decodeURIComponent(url.pathname.split("/data/")[1] ?? "");
    const file = path.join(dataDir, rel);
    const text = fs.existsSync(file) ? change(rel, fs.readFileSync(file, "utf8")) : null;
    if (text === FAIL) return route.fulfill({status: 503, body: "unavailable", contentType: "text/plain"});
    if (text == null) return route.fulfill({status: 404, body: "not found", contentType: "text/plain"});
    return route.fulfill({body: text, contentType: rel.endsWith(".csv") ? "text/csv" : "application/json"});
  });
}

const ERROR_BUDGET = {"headline": 0.7422, "sources": {"sampling": {"low": 0.7244, "high": 0.7609, "design_effect_max": 3.48, "ranges": {"trip": {"low": 0.7327, "high": 0.7513, "design_effect": 1.0}, "bus_day": {"low": 0.7244, "high": 0.7593, "design_effect": 3.35}, "day": {"low": 0.7257, "high": 0.7609, "design_effect": 3.48}}}, "nonresponse": {"low": 0.6808, "high": 0.7635, "base": "scheduled", "untimed": 3374, "by_reason": {"gap": 1427, "skipped": 177, "not_reached": 759, "no_reports": 769, "past_when_first_seen": 180, "not_near": 62}, "adjusted": 0.7379}, "measurement": {"low": 0.7248, "high": 0.7555, "clock_15s": {"low": 0.7257, "high": 0.7556}, "clock_30s": {"low": 0.7073, "high": 0.768}, "field_check": {"n": 5, "mae_s": 3.8, "bias_s": 3.8}, "window": {"first_service_date": "2026-11-19", "last_service_date": "2026-12-08", "service_days": 19}}, "specification": {"low": 0.7374, "high": 0.7439, "rules_tested": 9, "arrival": {"low": 0.6958, "high": 0.759, "by_rule": {"arrival": 0.6958, "arrival_first_by_departure": 0.7104, "arrival_early_ok": 0.759}}, "window": {"first_service_date": "2026-11-19", "last_service_date": "2026-12-08", "service_days": 19}}, "coverage": {"trips_scheduled": 5251, "trips_not_seen": 167, "on_request_excluded": 773, "canceled_in_feed": 0, "canceled_departures_excluded": 0, "window": {"first_service_date": "2026-11-19", "last_service_date": "2026-12-08", "service_days": 19}}, "processing": {"rebuilt_on": "2026-12-06", "days_compared": 3, "all_identical": true}}, "note": "Each source is measured on its own; they are shown side by side, never added."};
