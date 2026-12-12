// The Explore page (explore.qmd): set questions, each with a query the reader
// can edit, run in the reader's own browser by DuckDB-WASM.
//
// Nothing heavy loads with the page. The first Run imports the engine's
// module, starts its worker and WebAssembly file (all served from this site,
// vendor/duckdb-wasm-<v>/), then downloads the departures table (one CSV file
// a month, data/explore/) and the two daily tables, and checks each month
// file against the SHA-256 in data/explore/index.json. The engine never asks
// another server: extensions are neither installed nor loaded.

import {SERIES, count, emptyNote, h} from "./lib.js";
import {responsive, table as dataTable} from "./charts.js";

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
export function engine(index) {
  started ??= (async () => {
    const at = path => new URL(path, document.baseURI).href;
    const duck = await import(at(`${ENGINE}duckdb.js`));
    const worker = new Worker(at(`${ENGINE}duckdb-browser-eh.worker.js`));
    const db = new duck.AsyncDuckDB(new duck.VoidLogger(), worker);
    await db.instantiate(at(`${ENGINE}duckdb-eh.wasm`));
    const conn = await db.connect();
    await conn.query("SET autoinstall_known_extensions = false");
    await conn.query("SET autoload_known_extensions = false");
    const names = [];
    for (const f of index.files) {
      const bytes = await download(`data/explore/${f.name}`);
      const sha = await sha256(bytes);
      if (sha != null && sha !== f.sha256) throw new Error(`${f.name} is not the published file`);
      await db.registerFileBuffer(f.name, bytes);
      names.push(f.name);
    }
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
  let data = rows;
  if (spec.sum) {
    const total = new Map();
    for (const r of rows) total.set(r[spec.y], (total.get(r[spec.y]) ?? 0) + (r[spec.x] ?? 0));
    data = [...total].map(([k, v]) => ({[spec.y]: k, [spec.x]: v})).sort((a, b) => b[spec.x] - a[spec.x]);
  }
  // Two rows with one label would be drawn as one bar (or one dot) and
  // misread: then the table alone answers.
  const key = r => (spec.mark === "dot" ? [r[spec.y], r[spec.symbol]] : [r[spec.mark === "barY" ? spec.x : spec.y]]).join("\u0000");
  if (spec.mark !== "line" && new Set(data.map(key)).size !== data.length) return null;
  const FRAME = {background: "transparent", fontSize: "12px", overflow: "visible"};
  const describe = `${spec.yLabel ?? spec.y} by ${spec.xLabel ?? spec.x}`;
  if (spec.mark === "barY" && numeric(spec.y)) {
    return responsive(width => Plot.plot({
      width, height: 260, style: FRAME, ariaLabel: describe, marginLeft: 48,
      x: {type: "band", label: spec.xLabel, domain: [...new Set(data.map(r => r[spec.x]))].sort((a, b) => a - b)},
      y: {grid: true, label: spec.yLabel, zero: true},
      marks: [Plot.barY(data, {x: spec.x, y: spec.y, fill: SERIES, tip: true})],
    }), {height: 260});
  }
  if (spec.mark === "barX" && numeric(spec.x)) {
    const height = Math.max(120, 26 * data.length + 50);
    const longest = Math.max(...data.map(r => String(r[spec.y]).length));
    return responsive(width => Plot.plot({
      width, height, style: FRAME, ariaLabel: describe,
      marginLeft: Math.min(width * 0.5, 14 + 6.6 * longest),
      y: {label: spec.yLabel, domain: data.map(r => r[spec.y])},
      x: {grid: true, label: spec.xLabel, zero: true},
      marks: [Plot.barX(data, {y: spec.y, x: spec.x, fill: SERIES, tip: true})],
    }), {height});
  }
  if (spec.mark === "dot" && numeric(spec.x)) {
    const names = [...new Set(data.map(r => r[spec.y]))];
    const height = Math.max(120, 24 * names.length + 70);
    return responsive(width => Plot.plot({
      width, height, style: FRAME, ariaLabel: describe, marginLeft: 70,
      y: {label: spec.yLabel, domain: names},
      x: {grid: true, label: spec.xLabel},
      symbol: spec.symbol ? {legend: true} : undefined,
      marks: [Plot.dot(data, {x: spec.x, y: spec.y, symbol: spec.symbol, stroke: SERIES, r: 4, tip: true})],
    }), {height});
  }
  if (spec.mark === "line" && ys.every(numeric)) {
    const long = ys.flatMap(y => data.map(r => ({x: new Date(`${r[spec.x]}T12:00:00Z`), y: r[y], series: y})));
    return responsive(width => Plot.plot({
      width, height: 260, style: FRAME, ariaLabel: describe, marginLeft: 48,
      x: {type: "utc", label: spec.xLabel},
      y: {grid: true, label: spec.yLabel, zero: true},
      color: {legend: true, domain: ys},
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
  const title = h("h2", {class: "explore-title"});
  const about = h("p", {class: "explore-about"});

  const choose = h("select", {id: "explore-question", class: "form-select"},
    ...presets.map(p => h("option", {value: p.id}, p.title)));
  const stopPick = h("select", {id: "explore-stop", class: "form-select"},
    ...stops.map(s => h("option", {value: s.stop_id}, s.label)));
  const routePick = h("select", {id: "explore-route", class: "form-select"},
    ...routes.map(r => h("option", {value: r.value}, r.label)));
  const stopField = h("p", {class: "explore-picker"}, h("label", {for: "explore-stop"}, "Stop"), stopPick);
  const routeField = h("p", {class: "explore-picker"}, h("label", {for: "explore-route"}, "Route"), routePick);

  const current = () => presets.find(p => p.id === choose.value) ?? presets[0];
  const values = () => ({stop: stopPick.value, route: routePick.value});

  function show(preset) {
    title.textContent = preset.title;
    about.textContent = preset.about;
    stopField.hidden = preset.picker !== "stop";
    routeField.hidden = preset.picker !== "route";
    box.value = fillQuery(preset, values());
    box.rows = Math.min(20, Math.max(6, box.value.split("\n").length + 1));
    answer.replaceChildren();
    status.textContent = "";
  }

  async function go() {
    const preset = current();
    run.disabled = true;
    const first = !started;
    status.textContent = first ? "Loading the query engine and the departures table…" : "Running…";
    try {
      const conn = await engine(index);
      const t0 = performance.now();
      const result = await conn.query(box.value);
      const rows = plainRows(result);
      const columns = result.schema.fields.map(f => f.name);
      const seconds = ((performance.now() - t0) / 1000).toFixed(1);
      const shown = rows.slice(0, MAX_ROWS);
      status.textContent = rows.length > MAX_ROWS
        ? `${count(rows.length)} rows in ${seconds} s; the first ${count(MAX_ROWS)} are shown.`
        : `${count(rows.length)} ${rows.length === 1 ? "row" : "rows"} in ${seconds} s.`;
      const chart = chartFor(Plot, preset.chart, shown, columns);
      answer.replaceChildren(
        chart ?? h("span"),
        rows.length
          ? dataTable(shown, {columns: columns.map(c => ({key: c, label: c})), caption: preset.title, pageSize: 25, wide: columns.length > 5})
          : emptyNote("unavailable", "An answer with no rows"),
      );
    } catch (e) {
      status.textContent = "";
      answer.replaceChildren(h("p", {class: "explore-error", role: "alert"},
        h("strong", {}, "The query did not run. "), String(e?.message ?? e)));
    } finally {
      run.disabled = false;
    }
  }

  choose.addEventListener("change", () => show(current()));
  stopPick.addEventListener("change", () => { box.value = fillQuery(current(), values()); });
  routePick.addEventListener("change", () => { box.value = fillQuery(current(), values()); });
  reset.addEventListener("click", () => show(current()));
  run.addEventListener("click", go);
  box.addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); }
  });

  show(current());
  return h("div", {class: "explore card"},
    h("p", {class: "explore-picker"}, h("label", {for: "explore-question"}, "Question"), choose),
    title, about, stopField, routeField,
    h("label", {for: "explore-sql", class: "visually-hidden"}, "Query (SQL)"),
    box,
    h("p", {class: "explore-buttons"}, run, " ", reset),
    status, answer);
}
