// The Explore page (explore.qmd): set questions, each with a query the reader
// can edit, run in the reader's own browser by DuckDB-WASM.
//
// Nothing heavy loads with the page. The first Run imports the engine's
// module, starts its worker and WebAssembly file (all served from this site,
// vendor/duckdb-wasm-<v>/), then downloads the departures table (one CSV file
// a month, data/explore/) and the two daily tables, and checks each month
// file against the SHA-256 in data/explore/index.json. The engine never asks
// another server: extensions are neither installed nor loaded.

import {SERIES, REASON_WORDS, count, h, hourLabel} from "./lib.js";
import {responsive, table as dataTable} from "./charts.js";
import {wholeSelect} from "./select.js";

export const ENGINE = "vendor/duckdb-wasm-1.33.1-dev57.0/";
export const MAX_ROWS = 500;

// The departures table's columns and their types, in file order
// (DEPARTURE_COLUMNS in scripts/site_views.py).
export const COLUMNS = [
  ["service_date", "DATE"], ["day_type", "VARCHAR"], ["route", "VARCHAR"],
  ["route_id", "VARCHAR"], ["trip_id", "VARCHAR"], ["stop_id", "VARCHAR"],
  ["stop_name", "VARCHAR"], ["stop_position", "VARCHAR"], ["scheduled", "VARCHAR"],
  ["hour", "INTEGER"], ["result", "VARCHAR"], ["minutes_late", "DOUBLE"],
  ["report_source", "VARCHAR"],
];

const sqlText = s => `'${String(s).replaceAll("'", "''")}'`;

// Plain words for the columns of the set questions and of the departures
// table, in result tables and chart legends (DUE-59, DUE-20). A column the
// reader names in their own query keeps its own name.
export const COLUMN_WORDS = {
  service_date: "Service day", day_type: "Day type", route: "Route", route_id: "Route ID",
  trip_id: "Trip ID", stop_id: "Stop ID", stop_name: "Stop", stop_position: "Place in trip",
  scheduled: "Scheduled", hour: "Hour", result: "Result", minutes_late: "Minutes late",
  report_source: "Timed from", timed: "Timed", on_time_pct: "On time (%)",
  median_minutes_late: "Median minutes late", trip: "Trip", days: "Days", late_pct: "Late (%)",
  minutes: "Minutes late", departures: "Departures", timed_pct: "Timed (%)",
  trips_seen_pct: "Trips seen (%)", reason: "Why untimed", stop: "Stop", early: "Early",
  early_pct: "Early (%)",
};
export const columnWords = c => COLUMN_WORDS[c] ?? c;

// Plain words for the codes in a few columns (the Codebook lists them all).
const RESULT_WORDS = {...REASON_WORDS, on_time: "On time", early: "Early", late: "Late",
  on_request: "Not served: on request", canceled: "Canceled"};
const VALUE_WORDS = {
  result: RESULT_WORDS, reason: RESULT_WORDS,
  day_type: {weekday: "Weekday", saturday: "Saturday", sunday: "Sunday"},
  stop_position: {first: "First stop", middle: "Middle stop", last: "Last stop"},
};
export function valueWords(column, value) {
  return typeof value === "string" ? VALUE_WORDS[column]?.[value] ?? value : value;
}

// A result table's columns: plain headers, codes in words (the code itself
// in the cell's tooltip), hours on a 12-hour clock.
export function resultColumns(columns) {
  return columns.map(c => ({
    key: c, label: columnWords(c),
    ...(VALUE_WORDS[c] ? {format: v => {
      if (v == null) return "–";
      const word = valueWords(c, v);
      return word === v ? String(v) : h("span", {title: `Code: ${v}`}, word);
    }} : {}),
    ...(c === "hour" ? {format: v => (Number.isInteger(v) ? hourLabel(v) : v == null ? "–" : String(v)), align: "right"} : {}),
  }));
}

// A long category label cut to the room beside its bar; the tooltip keeps it whole.
const cut = (label, chars) => {
  const s = String(label ?? "");
  return s.length <= chars ? s : `${s.slice(0, Math.max(1, chars - 1)).trimEnd()}…`;
};

// A preset's query with its picker's value filled in.
export function fillQuery(preset, values = {}) {
  return preset.sql
    .replaceAll(":stop", sqlText(values.stop ?? ""))
    .replaceAll(":route", sqlText(values.route ?? ""));
}

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function download(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

let started = null;

// The engine with the tables ready, started once and shared by every Run.
// `step` hears each stage of the first start, for the status line.
export function engine(index, step = () => {}) {
  started ??= (async () => {
    const at = path => new URL(path, document.baseURI).href;
    step("Loading the query engine…");
    const duck = await import(at(`${ENGINE}duckdb.js`));
    const worker = new Worker(at(`${ENGINE}duckdb-browser-eh.worker.js`));
    const db = new duck.AsyncDuckDB(new duck.VoidLogger(), worker);
    await db.instantiate(at(`${ENGINE}duckdb-eh.wasm`));
    const conn = await db.connect();
    await conn.query("SET autoinstall_known_extensions = false");
    await conn.query("SET autoload_known_extensions = false");
    const names = [];
    for (const [i, f] of index.files.entries()) {
      step(index.files.length === 1
        ? "Downloading the departures table…"
        : `Downloading the departures table, file ${i + 1} of ${index.files.length}…`);
      const bytes = await download(`data/explore/${f.name}`);
      const sha = await sha256(bytes);
      if (sha != null && sha !== f.sha256) throw new Error(`${f.name} is not the published file`);
      await db.registerFileBuffer(f.name, bytes);
      names.push(f.name);
    }
    step("Downloading the two daily tables…");
    for (const [name, path] of [["ontime-daily.csv", "data/ontime/daily.csv"], ["quality-daily.csv", "data/quality/daily.csv"]]) {
      await db.registerFileBuffer(name, await download(path));
    }
    const types = COLUMNS.map(([c, t]) => `${c}: '${t}'`).join(", ");
    await conn.query(`CREATE VIEW departures AS SELECT * FROM read_csv([${names.map(sqlText).join(", ")}],
      header = true, columns = {${types}})`);
    await conn.query("CREATE VIEW ontime_daily AS SELECT * FROM read_csv('ontime-daily.csv', header = true)");
    await conn.query("CREATE VIEW quality_daily AS SELECT * FROM read_csv('quality-daily.csv', header = true)");
    return conn;
  })();
  started.catch(() => { started = null; });
  return started;
}

// An Arrow result as plain rows: whole numbers as numbers, dates as
// "YYYY-MM-DD", decimals as numbers.
export function plainRows(result) {
  const fields = result.schema.fields;
  return result.toArray().map(row => {
    const out = {};
    for (const f of fields) {
      let v = row[f.name];
      if (typeof v === "bigint") v = Number(v);
      else if (v instanceof Date) v = v.toISOString().slice(0, 10);
      else if (v != null && typeof v === "object" && typeof v.valueOf === "function") v = Number(v.valueOf());
      if (f.type?.typeId === 8 && typeof v === "number") v = new Date(v).toISOString().slice(0, 10);
      out[f.name] = v;
    }
    return out;
  });
}

// The preset's chart, when the result has the columns it draws; else null.
export function chartFor(Plot, spec, rows, columns) {
  if (!spec || !rows.length) return null;
  const ys = [spec.y].flat();
  if (![spec.x, ...ys, spec.symbol].filter(Boolean).every(c => columns.includes(c))) return null;
  const numeric = c => rows.every(r => r[c] == null || typeof r[c] === "number");
  // Codes become words before drawing: the reason a departure is untimed,
  // the day type (DUE-59).
  let data = rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, valueWords(k, v)])));
  if (spec.sum) {
    const total = new Map();
    for (const r of data) total.set(r[spec.y], (total.get(r[spec.y]) ?? 0) + (r[spec.x] ?? 0));
    data = [...total].map(([k, v]) => ({[spec.y]: k, [spec.x]: v})).sort((a, b) => b[spec.x] - a[spec.x]);
  }
  // Two rows with one label would be drawn as one bar (or one dot) and
  // misread: then the table alone answers.
  const key = r => (spec.mark === "dot" ? [r[spec.y], r[spec.symbol]] : [r[spec.mark === "barY" ? spec.x : spec.y]]).join("\u0000");
  if (spec.mark !== "line" && new Set(data.map(key)).size !== data.length) return null;
  const FRAME = {background: "transparent", fontSize: "12px", overflow: "visible"};
  const describe = `${spec.yLabel ?? spec.y} by ${spec.xLabel ?? spec.x}`;
  if (spec.mark === "barY" && numeric(spec.y)) {
    // The bars keep the query's order: "Hardest hours of the day" is worst
    // first, as its ORDER BY says (DUE-59).
    return responsive(width => Plot.plot({
      width, height: 260, style: FRAME, ariaLabel: describe, marginLeft: 48,
      x: {type: "band", label: spec.xLabel, domain: [...new Set(data.map(r => r[spec.x]))],
          tickFormat: spec.x === "hour" ? v => hourLabel(v) : undefined},
      y: {grid: true, label: spec.yLabel, zero: true},
      marks: [Plot.barY(data, {x: spec.x, y: spec.y, fill: SERIES, tip: true})],
    }), {height: 260});
  }
  if (spec.mark === "barX" && numeric(spec.x)) {
    const height = Math.max(120, 26 * data.length + 50);
    const longest = Math.max(...data.map(r => String(r[spec.y]).length));
    return responsive(width => {
      // Labels longer than the room beside the bars are cut with "…"; the
      // tooltip gives each in full (DUE-59: they were clipped at the edge).
      const marginLeft = Math.min(width * 0.5, 14 + 6.6 * longest);
      const room = Math.floor((marginLeft - 14) / 6.6);
      return Plot.plot({
      width, height, style: FRAME, ariaLabel: describe, marginLeft,
      y: {label: spec.yLabel, domain: data.map(r => r[spec.y]), tickFormat: v => cut(v, room)},
      x: {grid: true, label: spec.xLabel, zero: true},
      marks: [Plot.barX(data, {y: spec.y, x: spec.x, fill: SERIES, tip: true})],
      });
    }, {height});
  }
  if (spec.mark === "dot" && numeric(spec.x)) {
    const names = [...new Set(data.map(r => r[spec.y]))];
    const height = Math.max(120, 24 * names.length + 70);
    return responsive(width => Plot.plot({
      width, height, style: FRAME, ariaLabel: describe, marginLeft: 70,
      y: {label: spec.yLabel, domain: names},
      x: {grid: true, label: spec.xLabel},
      symbol: spec.symbol ? {legend: true, domain: [...new Set(data.map(r => r[spec.symbol]))]} : undefined,
      marks: [Plot.dot(data, {x: spec.x, y: spec.y, symbol: spec.symbol, stroke: SERIES, r: 4, tip: true})],
    }), {height});
  }
  if (spec.mark === "line" && ys.every(numeric)) {
    // The legend names each line in words, not by its column (DUE-20).
    const long = ys.flatMap(y => data.map(r => ({x: new Date(`${r[spec.x]}T12:00:00Z`), y: r[y], series: columnWords(y)})));
    return responsive(width => Plot.plot({
      width, height: 260, style: FRAME, ariaLabel: describe, marginLeft: 48,
      x: {type: "utc", label: spec.xLabel},
      y: {grid: true, label: spec.yLabel, zero: true},
      color: {legend: true, domain: ys.map(columnWords)},
      marks: [Plot.lineY(long, {x: "x", y: "y", stroke: "series", strokeWidth: 2, defined: d => d.y != null, tip: true})],
    }), {height: 260});
  }
  return null;
}

// The whole panel: a question, its picker, the query box, Run and Reset,
// a line that says what is happening, and the answer.
export function explorer({Plot, presets, index, stops, routes}) {
  const status = h("p", {class: "explore-status", role: "status", "aria-live": "polite"});
  const answer = h("div", {class: "explore-answer"});
  const box = h("textarea", {id: "explore-sql", class: "explore-sql", rows: "12", spellcheck: "false",
    autocapitalize: "off", autocomplete: "off", "aria-label": "Query (SQL)"});
  const run = h("button", {type: "button", class: "btn btn-primary explore-run"}, "Run");
  const reset = h("button", {type: "button", class: "btn btn-outline-secondary explore-reset"}, "Reset");
  // The question is seen in its box; the heading is there for a screen reader.
  const title = h("h2", {class: "explore-title visually-hidden"});
  const about = h("p", {class: "explore-about"});

  const choose = h("select", {id: "explore-question"},
    ...presets.map(p => h("option", {value: p.id}, p.title)));
  const stopPick = h("select", {id: "explore-stop"},
    ...stops.map(s => h("option", {value: s.stop_id}, s.label)));
  const routePick = h("select", {id: "explore-route"},
    ...routes.map(r => h("option", {value: r.value}, r.label)));
  const stopField = h("p", {class: "explore-picker"}, h("label", {for: "explore-stop"}, "Stop"), wholeSelect(stopPick));
  const routeField = h("p", {class: "explore-picker"}, h("label", {for: "explore-route"}, "Route"), wholeSelect(routePick));

  const current = () => presets.find(p => p.id === choose.value) ?? presets[0];
  const values = () => ({stop: stopPick.value, route: routePick.value});

  // The query as the pickers last wrote it: a box that differs from it holds
  // the reader's own edits, which a picker never overwrites unasked.
  let filled = "";
  // The query the answer below was computed from, or null when there is none.
  let answered = null;
  const notice = h("p", {class: "explore-notice", hidden: true});

  function fill(preset) {
    filled = fillQuery(preset, values());
    box.value = filled;
    box.rows = Math.min(20, Math.max(6, box.value.split("\n").length + 1));
    notice.hidden = true;
    notice.replaceChildren();
    markStale();
  }

  // Dim an answer that no longer matches the query in the box, and say so.
  function markStale() {
    const stale = answered != null && box.value !== answered;
    answer.classList.toggle("explore-stale", stale);
    if (stale) status.textContent = "The answer below is for the earlier query. Press Run to update it.";
    else if (answered != null && status.dataset.done) status.textContent = status.dataset.done;
  }

  function show(preset) {
    title.textContent = preset.title;
    about.textContent = preset.about;
    stopField.hidden = preset.picker !== "stop";
    routeField.hidden = preset.picker !== "route";
    answered = null;
    answer.replaceChildren();
    answer.classList.remove("explore-stale");
    status.textContent = "";
    delete status.dataset.done;
    fill(preset);
  }

  // A picker changed: a query the reader has not edited follows it; an
  // edited one stays, with a button that replaces it.
  function picked() {
    if (box.value === filled) { fill(current()); return; }
    const use = h("button", {type: "button", class: "btn btn-sm btn-outline-secondary"}, "Use the new query");
    use.addEventListener("click", () => { fill(current()); box.focus(); });
    notice.replaceChildren("Your edits to the query were kept. ", use);
    notice.hidden = false;
  }

  // Said when a Run fails: the engine or the data could not be loaded (Try
  // again starts it afresh), or the query itself has an error.
  function failure(loading, e) {
    const message = String(e?.message ?? e);
    if (loading) {
      const again = h("button", {type: "button", class: "btn btn-sm btn-outline-secondary explore-retry"}, "Try again");
      again.addEventListener("click", go);
      return h("div", {class: "explore-error", role: "alert"},
        h("p", {}, h("strong", {}, "The query engine or its tables couldn't load. "),
          "Check the connection, then try again."),
        h("p", {}, again),
        h("details", {}, h("summary", {}, "Details"), h("code", {}, message)));
    }
    return h("div", {class: "explore-error", role: "alert"},
      h("p", {}, h("strong", {}, "The query has an error. "), "Correct it and press Run, or press Reset for the question's own query."),
      h("pre", {}, h("code", {}, message)));
  }

  async function go() {
    const preset = current();
    const sql = box.value;
    run.disabled = true;
    status.textContent = started ? "Running…" : "Loading the query engine…";
    let loading = true;
    try {
      const conn = await engine(index, text => { status.textContent = text; });
      loading = false;
      status.textContent = "Running…";
      const t0 = performance.now();
      const result = await conn.query(sql);
      const rows = plainRows(result);
      const columns = result.schema.fields.map(f => f.name);
      const seconds = ((performance.now() - t0) / 1000).toFixed(1);
      const shown = rows.slice(0, MAX_ROWS);
      const done = rows.length > MAX_ROWS
        ? `${count(rows.length)} rows in ${seconds} s; the first ${count(MAX_ROWS)} are shown.`
        : `${count(rows.length)} ${rows.length === 1 ? "row" : "rows"} in ${seconds} s.`;
      const chart = chartFor(Plot, preset.chart, shown, columns);
      answer.replaceChildren(
        chart ?? h("span"),
        rows.length
          ? dataTable(shown, {columns: resultColumns(columns), caption: preset.title, pageSize: 25, wide: columns.length > 5})
          : h("p", {class: "empty explore-none"}, "No rows match this query."),
      );
      answered = sql;
      status.dataset.done = done;
      status.textContent = done;
      markStale();
    } catch (e) {
      answered = null;
      delete status.dataset.done;
      status.textContent = "";
      answer.classList.remove("explore-stale");
      answer.replaceChildren(failure(loading, e));
    } finally {
      run.disabled = false;
    }
  }

  choose.addEventListener("change", () => show(current()));
  stopPick.addEventListener("change", picked);
  routePick.addEventListener("change", picked);
  box.addEventListener("input", () => {
    if (box.value === filled) { notice.hidden = true; notice.replaceChildren(); }
    markStale();
  });
  reset.addEventListener("click", () => show(current()));
  run.addEventListener("click", go);
  box.addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); }
  });

  show(current());
  // Run sits right under the pickers; the query, which most readers never
  // need, is folded under "The query (SQL)" with its Reset (DUE-59). An edit
  // the pickers kept is said above Run, folded or not.
  const query = h("details", {class: "explore-query"},
    h("summary", {}, "The query (SQL): see or edit it"),
    h("p", {class: "note"}, "The question is written in SQL, the language most databases use. Edit it and press Run. Reset brings back the question's own query."),
    h("label", {for: "explore-sql", class: "visually-hidden"}, "Query (SQL)"),
    box,
    h("p", {class: "explore-buttons"}, reset));
  return h("div", {class: "explore card"},
    h("p", {class: "explore-picker"}, h("label", {for: "explore-question"}, "Question"), wholeSelect(choose)),
    title, about, stopField, routeField, notice,
    h("p", {class: "explore-buttons explore-go"}, run),
    status, query, answer);
}

// The example over the workspace (Service Atlas P9, Figma 4:14): a short query
// as it is written, run where it stands when the reader asks, with its first
// row as the answer. It shares the workspace's engine and tables.
export const EXAMPLE = `SELECT route, count(*) AS scheduled
FROM departures
GROUP BY route
ORDER BY scheduled DESC`;

export function example(index) {
  const label = h("p", {class: "ex-label"}, "Result"), result = h("p", {class: "ex-result", role: "status"}, "Run the example to see it");
  const run = h("button", {type: "button", class: "ov-btn ov-green doc-btn ex-run"}, "Run this example", h("span", {class: "ov-arrow", "aria-hidden": "true"}, "→"));
  run.addEventListener("click", async () => {
    if (run.getAttribute("aria-disabled") === "true") return;
    run.setAttribute("aria-disabled", "true");
    try {
      const conn = await engine(index, text => { result.textContent = text; });
      const [top] = plainRows(await conn.query(EXAMPLE));
      label.textContent = top ? `Result / ${/^\d/.test(top.route) ? `Route ${top.route}` : top.route}, the route with the most` : "Result";
      result.textContent = top ? `${count(top.scheduled)} scheduled departures` : "No rows";
    } catch (e) {
      label.textContent = "Result";
      result.textContent = "The example could not run. Check the connection, then try again.";
    } finally {
      run.removeAttribute("aria-disabled");
    }
  });
  return h("div", {class: "ex"}, h("pre", {class: "ex-code", tabindex: "0", "aria-label": "Example query (SQL)"}, h("code", {}, EXAMPLE)), label, result,
    h("p", {class: "doc-actions"}, run, h("a", {class: "doc-more", href: "#workspace"}, "Open the SQL workspace", h("span", {"aria-hidden": "true"}, " ↓"))));
}
