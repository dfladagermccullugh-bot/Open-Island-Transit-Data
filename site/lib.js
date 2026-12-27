// Shared by every page: loading the published files, formatting numbers and
// dates, naming routes, the on-time bands, and a few small page parts.
//
// Files come from the repository's `data` branch, copied into data/ when the
// site is built. A missing file (no data yet) gives an empty result instead
// of an error, and every formatter prints a dash for a missing value, so a
// page with a hole in its data still reads as a page.

// --- addresses ---------------------------------------------------------------

// One place for the addresses the pages link to and read from. The key is a
// publishable one: it can only read the collector's public tables.
export const REPO_URL = "https://github.com/dfladagermccullugh-bot/Open-Island-Transit-Data";
// A file on the data branch, shown on GitHub with its history.
export const DATA_URL = `${REPO_URL}/blob/data`;
// The same file as plain bytes, for downloading or reading from code.
export const DATA_RAW_URL = "https://raw.githubusercontent.com/dfladagermccullugh-bot/Open-Island-Transit-Data/data";
export const RELEASES_URL = `${REPO_URL}/releases`;
export const STATUS_URL = "https://ekczqlmunyumtgtthppb.supabase.co/rest/v1/status_now";
export const PUBLIC_KEY = "sb_publishable_AWlvBYVrlTz7dEaf7RwwzA_5zRN3af-";

// Below this width a chart or the page is laid out for a phone. The same
// number is $bp-narrow in _tokens.scss.
export const NARROW = 640;

// --- loading -----------------------------------------------------------------

// A file that is missing (404) is a real state: before the first day, or
// before a stage first writes it. A file that could not be read (no network,
// a server error) is not: it is retried twice, and if it still fails the page
// says so and offers to try again, rather than showing it as "no data"
// (DUE-60). Both loaders keep their old answers (null, or no rows), so every
// page still draws; ``loadFailed()`` tells the two apart.
export const loadFailures = new Set();
const RETRY_MS = [400, 1200];

async function fetchText(path) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(path);
      // Read the body of a missing file too, so the request ends (a page
      // waiting for the network to go quiet would otherwise wait forever).
      const text = await r.text();
      if (r.ok) {
        loadFailures.delete(path);
        return text;
      }
      if (r.status === 404 || r.status === 410) return null;
    } catch (e) { /* network error: retried below */ }
    if (attempt >= RETRY_MS.length) {
      loadFailures.add(path);
      return null;
    }
    await new Promise(done => setTimeout(done, RETRY_MS[attempt]));
  }
}

export async function csv(d3, path) {
  const text = await fetchText(path);
  if (text == null) return [];
  // The vendored d3 has csv() but not csvParse(): it parses the text already
  // read from a local Blob address, so the file is fetched only once.
  const url = URL.createObjectURL(new Blob([text], {type: "text/csv"}));
  try {
    return await d3.csv(url, d3.autoType);
  } catch (e) {
    loadFailures.add(path);
    return [];
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function json(path) {
  const text = await fetchText(path);
  try {
    return text == null ? null : JSON.parse(text);
  } catch (e) {
    loadFailures.add(path);
    return null;
  }
}

// Whether a file (any of ``paths``, or any file at all) could not be read.
export function loadFailed(...paths) {
  return paths.length ? paths.some(p => loadFailures.has(p)) : loadFailures.size > 0;
}

// The collector's live status, or null if it cannot be read within 8 seconds.
export async function liveStatus() {
  try {
    const r = await fetch(STATUS_URL, {headers: {apikey: PUBLIC_KEY}, signal: AbortSignal.timeout(8000)});
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  }
}

// The route map file for a schedule version (maps/<timepoints key>.json).
export async function routeMap(timepointsKey) {
  return timepointsKey ? json(`data/maps/${timepointsKey}.json`) : null;
}

// --- days --------------------------------------------------------------------

// True for the ways a table can say "no": the daily tables were first written
// with Python's "False", and are now written with "false".
export function isFalse(value) {
  return value === false || String(value).toLowerCase() === "false";
}

// Rows of a daily table for days on which buses were scheduled to run.
// A holiday with no service is archived like any other day but left out of
// trend lines, where it would look like a day of lost buses.
export function serviceDays(rows) {
  return rows.filter(d => !isFalse(d.service_expected));
}

// "2026-11-20" from a date string or a Date read from a CSV.
export function isoDate(d) {
  if (d == null || d === "") return null;
  if (d instanceof Date) return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

// A service day as a moment in time: noon UTC of that date, which is the
// same calendar day in every time zone a reader is likely to be in.
export function noonUTC(value) {
  const iso = isoDate(value);
  if (!iso) return null;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Rows with `day` ("2026-11-20") and `date` (for a chart axis) added; rows
// whose date cannot be read are dropped.
export function withDates(rows, key = "service_date") {
  return rows
    .map(d => ({...d, day: isoDate(d[key]), date: noonUTC(d[key])}))
    .filter(d => d.date != null);
}

// Trend charts show the most recent service days unless the reader asks for
// all of them; with more than a month on screen the dots are left out and the
// line carries the chart.
export const RECENT_DAYS = 90;
export const DOTS_UP_TO = 31;

export function recentDays(rows, all = false) {
  return all || rows.length <= RECENT_DAYS ? rows : rows.slice(-RECENT_DAYS);
}

// Options for the date axis of a daily chart: {x, marginBottom}. Ticks sit on
// days that have data, at most `maxTicks` of them and fewer on a narrow chart
// (`chartWidth` in pixels), so labels do not run together. When the days span two
// calendar years, the first tick and the first tick of each new year carry
// the year on a second line, so "Jan 4" cannot be read as the wrong year.
export function dateAxis(dates, maxTicks = 8, chartWidth = 960) {
  const sorted = [...dates].sort((a, b) => a - b);
  const fit = Math.max(2, Math.min(maxTicks, Math.floor(chartWidth / 75)));
  const step = Math.max(1, Math.ceil(sorted.length / fit));
  const ticks = sorted.filter((_, i) => i % step === 0);
  const spansYears = new Set(sorted.map(d => d.getUTCFullYear())).size > 1;
  const monthDay = d => d.toLocaleDateString("en-US", {month: "short", day: "numeric", timeZone: "UTC"});
  const tickFormat = d => {
    const i = ticks.findIndex(t => +t === +d);
    const firstOfYear = i <= 0 || ticks[i - 1].getUTCFullYear() !== d.getUTCFullYear();
    return spansYears && firstOfYear ? `${monthDay(d)}\n${d.getUTCFullYear()}` : monthDay(d);
  };
  return {x: {type: "utc", label: null, ticks, tickFormat}, marginBottom: spansYears ? 44 : 30};
}

// --- numbers and words -------------------------------------------------------

const DASH = "–";
const missing = x => x == null || x === "" || Number.isNaN(+x);

// 2,887
export function count(n) {
  return missing(n) ? DASH : Number(n).toLocaleString("en-US");
}

// The shares where an on-time band starts (BANDS below): 60% and 80%.
const BAND_EDGES = [0.6, 0.8];

// 67% from 0.67. A value that rounds to zero never carries a minus sign. A
// share just under a band edge that would round up to it is shown with one
// more digit, rounded down, so the number never contradicts its band's
// shape: 0.796 is "79.6%" and 0.7999 "79.9%", never "80%" beside the 60 to
// 79% triangle (Neon's review, December 2, option A).
export function pct(x, digits = 0) {
  if (missing(x)) return DASH;
  let text = (100 * x).toFixed(digits);
  const edge = BAND_EDGES.find(e => x < e && +text >= 100 * e);
  if (edge != null) {
    const d = digits + 1;
    text = (Math.floor(100 * x * 10 ** d + 1e-9) / 10 ** d).toFixed(d);
  }
  return `${+text === 0 ? text.replace("-", "") : text}%`;
}

// 3.8, with thousands separators once the number is large enough to need them.
export function num(x, digits = 0) {
  if (missing(x)) return DASH;
  return Number(x).toLocaleString("en-US", {minimumFractionDigits: digits, maximumFractionDigits: digits});
}

// "1 second", "4.1 seconds", "83 minutes": a number with its unit in words.
export function unit(x, word, digits = 0, many = `${word}s`) {
  if (missing(x)) return DASH;
  const text = num(x, digits);
  return `${text} ${+Number(x).toFixed(digits) === 1 ? word : many}`;
}

// "2.6 MB" from a count of bytes.
export function megabytes(bytes, digits = 1) {
  return missing(bytes) ? DASH : `${num(bytes / 1e6, digits)} MB`;
}

// "3.6 KB", "0.75 MB", "2.6 MB": the size of one file, in the unit that fits.
export function fileSize(bytes) {
  if (missing(bytes)) return DASH;
  if (bytes < 1e3) return `${num(bytes)} bytes`;
  if (bytes < 1e6) return `${num(bytes / 1e3, bytes < 1e4 ? 1 : 0)} KB`;
  return `${num(bytes / 1e6, bytes < 1e7 ? 2 : 1)} MB`;
}

// "3.5 min late", "1.2 min early", "on schedule".
export function lateness(seconds) {
  if (missing(seconds)) return DASH;
  const m = Math.abs(seconds) / 60;
  if (m < 0.25) return "on schedule";
  return `${m.toFixed(1)} min ${seconds > 0 ? "late" : "early"}`;
}

// "1 departure", "24 departures".
export function plural(n, word, many = `${word}s`) {
  if (missing(n)) return `no ${many}`;
  return `${Number(n).toLocaleString("en-US")} ${+n === 1 ? word : many}`;
}

// "November 20, 2026" from "2026-11-20" or from a Date read from a CSV.
export function longDate(value) {
  const d = noonUTC(value);
  return d ? d.toLocaleDateString("en-US", {month: "long", day: "numeric", year: "numeric", timeZone: "UTC"}) : "";
}

// "6 AM", "12 PM", "3 PM" from an hour of the day.
export function hourLabel(hour) {
  return `${(+hour % 12) || 12} ${+hour < 12 ? "AM" : "PM"}`;
}

// "7:35 PM" from a 24-hour clock time such as "19:35" (the stop and trip
// views keep 24-hour times; riders read 12-hour ones). Anything else is
// returned as it is.
export function clock12(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? ""));
  if (!m) return hhmm ?? DASH;
  const hour = +m[1] % 24;
  return `${hour % 12 || 12}:${m[2]} ${hour < 12 ? "AM" : "PM"}`;
}

// "3:35 AM" Pacific from a timestamp.
export function pacificClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles"});
}

// --- routes ------------------------------------------------------------------

// Passio names the three NAS Whidbey shuttles "Naswi Am", "Naswi Pm" and
// "Naswi Wkend"; readers know them as the NAS Whidbey shuttle.
const LONG_NAMES = {"naswi am": "NAS Whidbey, morning", "naswi pm": "NAS Whidbey, afternoon", "naswi wkend": "NAS Whidbey, weekend"};
export function longName(name) {
  return LONG_NAMES[String(name ?? "").trim().toLowerCase()] ?? cleanRouteName(name);
}

// Passio's long names, written evenly: a spaced slash and an en dash
// between places ("Clinton Ferry / Scatchet Head", "Freeland – Langley –
// Clinton"), where Passio writes "Ferry/ Scatchet" and "Freeland - Langley".
export function cleanRouteName(name) {
  if (name == null) return name;
  return String(name).replace(/\s*\/\s*/g, " / ").replace(/\s+-\s+/g, " – ").replace(/\s{2,}/g, " ").trim();
}

// The shortest label for a route on a crowded chart: its number, or a short
// name for the NAS Whidbey shuttles.
const SHORT_NAMES = {"naswi am": "NAS AM", "naswi pm": "NAS PM", "naswi wkend": "NAS Wknd"};
export function plotLabel(r) {
  if (!r) return "";
  return r.short_name || SHORT_NAMES[String(r.long_name ?? "").trim().toLowerCase()] || routeTitle(r);
}

// "60 Freeland – Langley – Clinton" from a map of route ids to names.
export function routeLabel(routes, id) {
  const r = routes && routes[id];
  if (!r) return String(id);
  return r.short_name ? `${r.short_name} ${cleanRouteName(r.long_name ?? "")}`.trim() : longName(r.long_name) || String(id);
}

// "Route 60", or the long name for routes without a number.
export function routeTitle(r) {
  if (!r) return "";
  return r.short_name ? `Route ${r.short_name}` : longName(r.long_name) || r.route_id || longName(r.name) || "";
}

// "Freeland – Langley – Clinton" for a numbered route, else nothing.
export function routeSub(r) {
  return r && r.short_name ? cleanRouteName(r.long_name ?? "") : "";
}

// Order routes as the timetables do: 1, 1C, 2, 2C, ..., 10, 58, 411C; unnamed last.
export function routeOrder(a, b) {
  const key = r => {
    const n = (r.short_name || "").match(/\d+/);
    return [n ? 0 : 1, n ? +n[0] : 0, r.short_name || r.long_name || ""];
  };
  const [x, y] = [key(a), key(b)];
  return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2]));
}

// URL-friendly key for a route: its number, else its id.
export function routeSlug(r, id) {
  return String(r && r.short_name ? r.short_name : id).toLowerCase();
}

// The route the page address names (routes.html#60), or null.
export function routeFromHash(routes, hash = location.hash) {
  let wanted;
  try {
    wanted = decodeURIComponent(hash.replace(/^#/, "")).toLowerCase();
  } catch (e) {
    return null;
  }
  if (!wanted) return null;
  const r = routes.find(r => routeSlug(r, r.route_id) === wanted);
  return r ? r.route_id : null;
}

// True when the address names an element of this page (#route-detail), not a
// route: following it must not change what the page shows.
export function isPageAnchor(hash = location.hash) {
  let id;
  try {
    id = decodeURIComponent(hash.replace(/^#/, ""));
  } catch (e) {
    return false;
  }
  return id !== "" && document.getElementById(id) != null;
}

// A link to a part of this page. A plain click scrolls there and moves the
// focus there, and leaves the address alone: it names the route that is picked.
export function jumpLink(id, text) {
  const a = h("a", {href: `#${id}`}, text);
  a.addEventListener("click", e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = document.getElementById(id);
    if (target == null) return;
    e.preventDefault();
    target.scrollIntoView({block: "start"});
    target.focus({preventScroll: true});
  });
  return a;
}

// --- on-time bands -----------------------------------------------------------

// Bands used on the map, the route pages and the hour chart. A band is never
// shown by color alone: it always carries its shape, and its label or its
// number is always in reach.
export const MIN_OBSERVED = 10;
export const BANDS = [
  {key: "good", rank: 3, min: 0.8, label: "80% or more on time", shape: "circle", color: "var(--status-good)"},
  {key: "warning", rank: 2, min: 0.6, label: "60 to 79% on time", shape: "triangle", color: "var(--status-warning)"},
  {key: "critical", rank: 1, min: 0, label: "Under 60% on time", shape: "square", color: "var(--status-critical)"},
];
export const NO_BAND = {key: "none", rank: 0, label: `Fewer than ${MIN_OBSERVED} timed`, shape: "ring", color: "var(--status-none)"};

export function band(share, observed) {
  if (missing(share) || missing(observed) || observed < MIN_OBSERVED) return NO_BAND;
  return BANDS.find(b => share >= b.min) ?? NO_BAND;
}

const SHAPES = {
  circle: '<circle cx="8" cy="8" r="6"/>',
  triangle: '<path d="M8 1.6 14.9 13.6H1.1z"/>',
  square: '<rect x="2.4" y="2.4" width="11.2" height="11.2" rx="1.6"/>',
  ring: '<circle cx="8" cy="8" r="4.75" fill="none" stroke-width="2.5"/>',
};

// The band's shape as SVG text, colored by the band-<key> class.
export function bandIconHTML(b, size = 14) {
  return `<svg class="band-icon band-${b.key}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${SHAPES[b.shape]}</svg>`;
}

export function bandIcon(b, size = 14) {
  return fragment(bandIconHTML(b, size)).firstChild;
}

// Shape and label together: "● 80% or more on time".
export function bandTag(b) {
  return h("span", {class: "band-tag"}, bandIcon(b), b.label);
}

// The key to the bands, as a list a screen reader can read.
export function bandLegend({title = null} = {}) {
  return h("div", {class: "band-legend"},
    title ? h("p", {class: "band-legend-title"}, title) : null,
    h("ul", {}, ...[...BANDS, NO_BAND].map(b => h("li", {}, bandIcon(b), b.label))));
}

// --- small page parts --------------------------------------------------------

function fragment(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup.trim();
  return t.content;
}

// esc(text): text made safe to put inside an HTML string (a Leaflet tooltip or
// popup given as markup). Prefer h(), which never reads text as markup.
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
}

// h("p", {class: "note"}, "text", node): an element with attributes and
// children. Text is always inserted as text, never as markup.
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.flat(Infinity).filter(c => c != null && c !== false));
  return node;
}

// One wording for each reason a part of a page has nothing to show.
const EMPTY = {
  "no-days": () => "No day has been processed yet.",
  // A choice that nothing matches: the sentence is given whole (DUE-20).
  none: what => what ?? "Nothing matches this choice.",
  unavailable: what => `${what ?? "These figures"} can't be shown right now.`,
  "one-day": what => `${what ?? "A day-by-day line"} will appear once there are two days of data.`,
};

export function emptyNote(kind, what) {
  // An empty state after a failed load is the failure, not "no data".
  if ((kind === "no-days" || kind === "unavailable") && loadFailed()) return errorNote(what);
  return h("p", {class: "empty"}, (EMPTY[kind] ?? EMPTY.unavailable)(what));
}

// Said in place of a part of a page whose data could not be loaded, with a
// button that loads the page again.
export function errorNote(what) {
  const again = h("button", {type: "button", class: "btn btn-sm btn-outline-secondary try-again"}, "Try again");
  again.addEventListener("click", () => location.reload());
  return h("p", {class: "empty load-failed", role: "status"},
    `${what ?? "These figures"} could not be loaded. Check your connection, then `, again, ".");
}

// Run a part of a page; if it cannot be drawn, say so in plain words in its
// place and keep the rest of the page.
export function guard(render, what) {
  try {
    const out = render();
    return out ?? emptyNote("unavailable", what);
  } catch (e) {
    console.warn("part of the page could not be drawn:", e);
    return emptyNote("unavailable", what);
  }
}

// --- one wording across pages (DUE-20) -----------------------------------------

// A share left out because it rests on too few departures (MIN_OBSERVED).
export const TOO_FEW = "too few timed";

// The hours of each time of day, as the pipeline groups them
// (pipeline/events/ontime.py HOUR_BANDS; pipeline/periods.py BAND_HOURS).
export const TIME_OF_DAY_HOURS = {early: [0, 7], morning: [7, 9], midday: [9, 15], afternoon: [15, 18], evening: [18, 24]};

// "Before 7 AM", "7 to 9 AM", ..., "From 6 PM", for a table's row label.
export function timeOfDayLabel(key) {
  const words = timeOfDay(TIME_OF_DAY_HOURS[key]);
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

// Copy text with a button, and say whether it worked; where the browser
// refuses, the button asks the reader to copy by hand. Text that the page
// does not already show whole (`reveal`: a checksum) is then put after the
// button, selected, and stays. Used by the Download page's checksums and
// every block of example code (page.js).
export function copyText(button, text, word = "Copy", {reveal = false} = {}) {
  button.addEventListener("click", async () => {
    const words = typeof text === "function" ? text() : text;
    try {
      await navigator.clipboard.writeText(words);
      button.textContent = "Copied";
    } catch (e) {
      button.textContent = "Select and copy by hand";
      if (reveal) {
        let whole = button.nextElementSibling;
        if (!whole?.classList.contains("copy-whole")) {
          whole = h("code", {class: "copy-whole", tabindex: "0"}, words);
          button.after(whole);
        }
        whole.focus();
        getSelection().selectAllChildren(whole);
      }
    }
    setTimeout(() => { button.textContent = word; }, 2000);
  });
  return button;
}

export function copyButton(text, label, word = "Copy") {
  return copyText(h("button", {type: "button", class: "copy", "aria-label": label}, word), text, word, {reveal: true});
}

// A row of figures, each with a short label above and a note below:
// stats([{label, value, note, big}]).
export function stats(items) {
  return h("dl", {class: "stat-row"}, ...items.filter(Boolean).map(s =>
    h("div", {class: s.big ? "stat stat-big" : "stat"},
      h("dt", {class: "label"}, s.label),
      h("dd", {class: "value"}, s.value),
      s.note ? h("dd", {class: "note"}, s.note) : null)));
}

// A switch between the latest days and all of them, for `viewof`. It is only
// shown once there are more days than a chart holds by default.
export function showAllToggle(days) {
  if (days <= RECENT_DAYS) return Object.assign(h("span", {hidden: true}), {value: false});
  const box = h("input", {type: "checkbox"});
  const label = h("label", {class: "toggle"}, box, `Show all ${count(days)} days`);
  Object.defineProperty(label, "value", {get: () => box.checked});
  return label;
}

// " · data through <date>, N days ago" when the site's data (as the
// collector last read them from the site, status_now.site_data_through) are
// more than two days old; empty otherwise. Holidays and the nightly job's
// hour make one or two days ordinary.
export function staleFigures(through, now = new Date()) {
  if (!through) return "";
  const today = new Date(now.toLocaleString("en-US", {timeZone: "America/Los_Angeles"}));
  const day = new Date(`${through}T12:00:00`);
  const days = Math.floor((today - day) / 86_400_000);
  return days > 2 ? ` · data through ${longDate(through)}, ${days} days ago` : "";
}

// "Nov 30" from "2026-11-30", for small labels such as the status pill.
export function shortDate(value) {
  const d = noonUTC(value);
  return d ? d.toLocaleDateString("en-US", {month: "short", day: "numeric", timeZone: "UTC"}) : "";
}

// "Nov 24 – Dec 22, 2026"; the first year too when the days cross into another
// one: "Dec 8, 2026 – Jan 4, 2027" (as days_covered of scripts/prerender.py).
export function dateSpan(first, last) {
  const from = first.slice(0, 4) === last.slice(0, 4) ? shortDate(first) : `${shortDate(first)}, ${first.slice(0, 4)}`;
  return `${from} – ${shortDate(last)}, ${last.slice(0, 4)}`;
}

// The navbar's status pill on every page: the collector's state in two or
// three words, and the date the figures run through (build.json). The two are
// kept apart, as they mean different things. Checks the collector again each
// minute while the tab is visible. Returns a function that stops it.
// The pill asks the collector's database at most every 5 minutes, and not
// while the tab is hidden, so that readers of the site cannot wear down the
// free database the collector writes to (plan of December 10, session 2).
export const STATUS_EVERY_MS = 300_000;

export function watchStatusPill(el, through, {every = STATUS_EVERY_MS, read = liveStatus} = {}) {
  const state = el.querySelector(".status-state");
  const date = el.querySelector(".status-date");
  if (date) {
    const short = shortDate(through);
    date.textContent = short ? ` · Through ${short}` : "";
    if (short) date.dataset.date = through;
  }
  const show = (cls, text) => {
    el.classList.remove("ok", "down", "unknown");
    el.classList.add(cls);
    if (state.textContent !== text) state.textContent = text;
  };
  let stopped = false;
  let last = -Infinity;
  async function check() {
    if (stopped || document.hidden) return;
    last = Date.now();
    const status = await read();
    if (stopped) return;
    const vp = Array.isArray(status) ? status.find(d => d.feed === "vehiclePositions") : null;
    const age = vp?.last_ok_age_s;
    if (vp == null) show("unknown", "Status unknown");
    else if (age != null && age < 120) show("ok", "Collecting");
    else show("down", "Collector delayed");
    // The home page's collector badge, which said when the site's figures had
    // fallen behind, was removed after Neon's review (December 2); the pill
    // says it in its tip and to screen readers.
    const behind = staleFigures(vp?.site_data_through).replace(/^ · /, "");
    if (behind) el.setAttribute("title", `The live site has ${behind}.`);
    else el.removeAttribute("title");
    let note = el.querySelector(".status-behind");
    if (behind && !note) el.append(note = h("span", {class: "visually-hidden status-behind"}));
    if (note) note.textContent = behind ? ` (the live site has ${behind})` : "";
  }
  // Back in view: ask again only if the last answer is older than `every`.
  const onVisible = () => { if (!document.hidden && Date.now() - last >= every) check(); };
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(check, every);
  check();
  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

// --- islands -----------------------------------------------------------------

// Camano Island, as a rough outline (longitude, latitude), drawn to lie clear
// of Whidbey Island's east shore across Saratoga Passage. A route with any
// point of its map inside it serves Camano; every other route serves Whidbey.
const CAMANO = [[-122.538, 48.252], [-122.40, 48.272], [-122.355, 48.245], [-122.355, 48.10],
                [-122.45, 48.078], [-122.532, 48.135]];

function inside([x, y], poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// "Camano" or "Whidbey", from the route's own lines (maps/*.json `paths`).
export function islandOf(route) {
  for (const path of route?.paths ?? []) {
    for (const point of path) if (inside(point, CAMANO)) return "Camano";
  }
  return "Whidbey";
}

// The same for one place [longitude, latitude]; null when it is not known.
export function islandAt(lon, lat) {
  if (lon == null || lat == null) return null;
  return inside([lon, lat], CAMANO) ? "Camano" : "Whidbey";
}

// A row of buttons working as one choice, for filters above a chart: the
// pressed one says so to screen readers (aria-pressed). `options` is
// [[value, label], ...]. The element's value is the pressed option's value,
// and it fires "input" when it changes, as Observable's inputs do.
export function chipGroup(options, {label, value = options[0]?.[0], look = "chip"} = {}) {
  const group = h("div", {class: "chips", role: "group", "aria-label": label});
  let current = value;
  for (const [v, text] of options) {
    const b = h("button", {type: "button", class: look, "aria-pressed": v === current ? "true" : "false", "data-value": v}, text);
    b.addEventListener("click", () => {
      if (current === v) return;
      current = v;
      for (const o of group.querySelectorAll("button")) o.setAttribute("aria-pressed", o === b ? "true" : "false");
      group.dispatchEvent(new Event("input", {bubbles: true}));
    });
    group.append(b);
  }
  Object.defineProperty(group, "value", {get: () => current, set: v => { current = v; }});
  return group;
}

// Which days a chart or table covers, said above it in a short tag, so a
// reader can tell which views follow the page's buttons and which keep their
// own window (DUE-57): scopeTag("Last 28 service days", {follows: false}).
export function scopeTag(text, {follows = null} = {}) {
  const tag = h("p", {class: `scope-tag${follows === false ? " fixed" : ""}`},
    h("span", {class: "scope-label"}, "Covers"), " ", text);
  if (follows != null) {
    tag.append(" ", h("span", {class: "scope-follow"}, follows ? "· Follows the buttons above" : "· Not changed by the buttons above"));
  }
  return tag;
}

export const SERIES = "var(--series-1)";

// --- period switch --------------------------------------------------------------

// The periods the Trends and Data quality pages can show, in order.
export const PERIODS = [["hour", "Hour"], ["day", "Day"], ["week", "Week"], ["month", "Month"]];
const PERIOD_KEY = "oitd-period";

function storedPeriod() {
  try {
    const fromUrl = new URL(location.href).searchParams.get("period");
    if (PERIODS.some(([k]) => k === fromUrl)) return fromUrl;
    const saved = localStorage.getItem(PERIOD_KEY);
    if (PERIODS.some(([k]) => k === saved)) return saved;
  } catch (e) {
    // A private window may refuse storage; the default does.
  }
  return null;
}

function keepPeriod(value) {
  try {
    const url = new URL(location.href);
    url.searchParams.set("period", value);
    history.replaceState(history.state, "", url);
    localStorage.setItem(PERIOD_KEY, value);
  } catch (e) {
    // Nothing to keep it in: the switch still works on this page.
  }
}

// One row of buttons that works as a single choice (a radio group): Hour,
// Day, Week, Month. Arrow keys move between them, as in any radio group.
// The choice is kept in the address (?period=week), so a link opens the same
// view, and in this browser, so the other page opens on it too. Use as
// `viewof period = periodInput()`.
export function periodInput({value = null, label = "Show the figures by"} = {}) {
  const group = h("div", {class: "period-switch", role: "radiogroup", "aria-label": label});
  const buttons = PERIODS.map(([key, text]) => {
    const b = h("button", {type: "button", role: "radio", "data-period": key}, text);
    b.addEventListener("click", () => set(key, true));
    return b;
  });
  group.append(h("span", {class: "period-label", "aria-hidden": "true"}, "Show by"), ...buttons);
  function set(key, chosen) {
    group.value = key;
    for (const b of buttons) {
      const on = b.dataset.period === key;
      b.setAttribute("aria-checked", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    }
    if (chosen) {
      keepPeriod(key);
      group.dispatchEvent(new Event("input", {bubbles: true}));
    }
  }
  group.addEventListener("keydown", e => {
    const i = PERIODS.findIndex(([k]) => k === group.value);
    const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
    let next = null;
    if (step) next = (i + step + PERIODS.length) % PERIODS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = PERIODS.length - 1;
    if (next == null) return;
    e.preventDefault();
    set(PERIODS[next][0], true);
    buttons[next].focus();
  });
  set(value ?? storedPeriod() ?? "day", false);
  return group;
}

// The name of a period for a chart: "the week of November 16, 2026",
// "November 2026", an hour, or a day.
export function periodName(grain, key) {
  if (key == null) return "–";
  if (grain === "hour") return hourLabel(key);
  if (grain === "week") return `Week of ${longDate(key)}`;
  if (grain === "month") {
    const d = new Date(`${key}-01T12:00:00Z`);
    return d.toLocaleDateString("en-US", {month: "long", year: "numeric", timeZone: "UTC"});
  }
  return longDate(key);
}

// One rounding rule for shares, used by stats and chart titles alike: whole
// percents, or one decimal when the share is within 1 point of 0% or 100%
// (where whole percents would hide the difference that matters).
export function fmtShare(x) {
  if (x == null || Number.isNaN(x)) return "–";
  return pct(x, x < 0.01 || x > 0.99 ? 1 : 0);
}

// A small line of daily values, for the home page: drawn without the chart
// library, and hidden from screen readers (the figure beside it says the
// same thing in words).
export function sparkline(values, {width = 120, height = 28} = {}) {
  const v = values.filter(x => x != null);
  if (v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const step = width / (values.length - 1);
  const pts = values.map((x, i) => (x == null ? null : `${(i * step).toFixed(1)},${(height - 3 - ((x - lo) / span) * (height - 6)).toFixed(1)}`)).filter(Boolean);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, val] of Object.entries({class: "spark", width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true", focusable: "false"})) svg.setAttribute(k, val);
  const line = document.createElementNS(NS, "polyline");
  line.setAttribute("points", pts.join(" "));
  svg.append(line);
  return svg;
}

// Early, on time and late as one bar that adds up to 100%, with the three
// shares written out beside it.
export function splitBar(b) {
  const parts = [["early", "early", b?.early_share_of_observed], ["on-time", "on time", b?.on_time_share_of_observed], ["late", "late", b?.late_share_of_observed]];
  if (parts.some(([, , x]) => x == null)) return null;
  const bar = h("div", {class: "split-bar", "aria-hidden": "true"},
    ...parts.map(([cls, , x]) => { const s = h("span", {class: `part ${cls}`}); s.style.width = `${(x * 100).toFixed(2)}%`; return s; }));
  const words = h("p", {class: "split-words"}, parts.map(([, word, x]) => `${fmtShare(x)} ${word}`).join(" · "));
  return h("div", {class: "split"}, bar, words);
}

// A CSV file read without d3, for a page that needs no chart library (the
// Download page). Cells are typed as d3.autoType types them for these files:
// numbers become numbers, true and false become booleans, an empty cell is
// null. Quoted cells may hold commas, quotes ("") and line breaks.
export async function csvPlain(path) {
  const text = await fetchText(path);
  return text == null ? [] : parseCsv(text);
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const [header, ...body] = rows.filter(r => r.length > 1 || r[0] !== "");
  if (!header) return [];
  const type = v => v === "" ? null : v === "true" ? true : v === "false" ? false
    : /^-?\d+(\.\d+)?$/.test(v) ? +v : v;
  return body.map(r => Object.fromEntries(header.map((k, i) => [k, type(r[i] ?? "")])));
}

// Why departures went untimed (ontime/headline.json current.untimed), in
// plain words: the reasons as the period stage names them, for the home
// page's fold and the Data quality page.
export const UNTIMED_REASONS = ["gap", "skipped", "not_reached", "no_reports", "past_when_first_seen", "not_near"];
export const REASON_WORDS = {
  gap: "No usable reports near stop",
  skipped: "Bus skipped that part of route",
  not_reached: "Tracking ended before stop",
  no_reports: "No reports for the trip",
  past_when_first_seen: "Tracking started past stop",
  not_near: "Bus never within 100 m of stop",
  unknown: "No reason recorded",
};

// One bar per reason, longest first, drawn without the chart library: the
// count and its share of the untimed departures are written beside each bar.
export function reasonBars(untimed) {
  const rows = Object.entries(untimed?.by_reason ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, [, n]) => s + n, 0);
  if (!total) return null;
  const top = rows[0][1];
  return h("ul", {class: "reason-bars"}, ...rows.map(([key, n]) => {
    const bar = h("span", {class: "reason-bar", "aria-hidden": "true"});
    bar.style.width = `${((n / top) * 100).toFixed(1)}%`;
    return h("li", {},
      h("span", {class: "reason-name"}, REASON_WORDS[key] ?? key),
      h("span", {class: "reason-track"}, bar),
      h("span", {class: "reason-count"}, `${count(n)} (${fmtShare(n / total)})`));
  }));
}

// --- evidence in words (the Stops page and the 3D replay's trip evidence) ----

// Which reports timed a stop (stop events' report_source), in plain words.
export const SOURCE_WORDS = {own: "Trip's own reports", borrowed_before: "Same bus, previous trip ID",
  borrowed_after: "Same bus, next trip ID", borrowed_within: "Same bus, no trip ID",
  relay: "Relay bus", stale_trip_id: "Assigned bus, other trip ID"};

// "Trip's own reports", "Same bus, next trip ID, end-stop circle", or a dash.
export function sourceName(v) {
  return v == null ? "–" : v.startsWith("terminal_")
    ? `${SOURCE_WORDS[v.slice(9)] ?? v.slice(9)}, end-stop circle`
    : v.startsWith("nearest_")
    ? `${SOURCE_WORDS[v.slice(8)] ?? v.slice(8)}, nearest pass`
    : SOURCE_WORDS[v] ?? v;
}

// A departure's result, or why it has no time.
export const RESULT_WORDS = {on_time: "On time", early: "Early", late: "Late", gap: "Untimed: report gap",
  not_reached: "Untimed: tracking ended", past_when_first_seen: "Untimed: started past stop",
  no_reports: "Untimed: no trip reports", skipped: "Untimed: route part skipped",
  unplaced: "Untimed: stop off route shape",
  not_near: "Untimed: not within 100 m", on_request: "Not served: on request"};

// --- highlights: running late, ferries, tracking since (periods/0.4.0) -------

// "before 7 AM", "7 to 9 AM", "9 AM to 3 PM", "from 6 PM": the hours of a
// time of day in ontime/highlights.json ([first hour, hour after the last]).
export function timeOfDay(hours) {
  if (!Array.isArray(hours)) return "";
  const [a, b] = hours;
  const clock = x => `${x % 12 === 0 ? 12 : x % 12}`;
  const half = x => (x < 12 || x === 24 ? "AM" : "PM");
  if (a === 0) return `before ${clock(b)} ${half(b)}`;
  if (b === 24) return `from ${clock(a)} ${half(a)}`;
  return half(a) === half(b) ? `${clock(a)} to ${clock(b)} ${half(b)}` : `${clock(a)} ${half(a)} to ${clock(b)} ${half(b)}`;
}

// Route id -> the ferry terminals it stops at, from ontime/highlights.json.
export function ferryRoutes(high) {
  const out = new Map();
  for (const t of high?.ferry_terminals ?? []) {
    for (const r of t.routes ?? []) {
      if (!out.has(r.route_id)) out.set(r.route_id, []);
      out.get(r.route_id).push(t);
    }
  }
  return out;
}

const FERRY_ICON = `<svg class="ferry-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3 9h10l-1.6 3.2a1.5 1.5 0 0 1-1.3.8H5.9a1.5 1.5 0 0 1-1.3-.8z M5 8V5.5h6V8 M7 5.5V3.5h2v2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

// "at the Clinton ferry terminal" or "at the Clinton and Coupeville ferry terminals".
export function ferryWhere(terminals) {
  const names = [...new Set((terminals ?? []).map(t => t.terminal))];
  return names.length ? `at the ${names.join(" and ")} ferry ${names.length === 1 ? "terminal" : "terminals"}` : "";
}

// A small "Ferry" tag for a route that stops at a ferry terminal; with
// {iconOnly: true} the word is left to the link's own label.
export function ferryTag(terminals, {iconOnly = false} = {}) {
  if (!terminals?.length) return "";
  const where = ferryWhere(terminals);
  const tag = h("span", {class: iconOnly ? "ferry-tag icon-only" : "ferry-tag", title: `Stops ${where}`});
  tag.innerHTML = FERRY_ICON;
  if (!iconOnly) tag.append("Ferry", h("span", {class: "visually-hidden"}, `: stops ${where}`));
  return tag;
}

// The collector started at 1:24 PM Pacific on November 19, 2026, so that
// first service day has no morning departures.
export const COLLECTION_START_DAY = "2026-11-19";

// A sentence for a table that pools days by weekday and hour, when its days
// include the first, partial day.
export function firstDayNote(days) {
  if (!(days ?? []).includes(COLLECTION_START_DAY)) return "";
  return " Collection began at 1:24 PM on Thursday, November 19, 2026, so some cells stay blank until more days of that weekday come in.";
}

// "2.1 points higher than the 21 service days before": the change from the
// period before, with that period's real length (ontime/headline.json
// previous.days, 14 to 28 days; pipeline/periods.py MIN_PREVIOUS). DUE-18.
export function changeLine(head) {
  const n = head?.previous?.days;
  const before = n != null ? `the ${n} service days before` : "the period before";
  return `${Math.abs(head.change_points).toFixed(1)} points ${head.change_points >= 0 ? "higher" : "lower"} than ${before}`;
}

// The line shown while a period cannot yet be compared with the one before
// it: the window (28 service days) plus the days before it that a comparison
// needs (previous_needs_service_days, 14), from ontime/headline.json.
export function comparisonWait(head, sofar) {
  const window = head?.window_service_days ?? 28, before = head?.previous_needs_service_days ?? 14;
  return `A comparison with the previous period starts after ${window + before} service days (${window}, plus ${before} before them). So far: ${count(sofar)}.`;
}

// "Updated nightly. Tracking since November 19, 2026. 15,490 departures timed so far."
export function sinceLine(since) {
  if (!since?.first_service_date) return "";
  const timed = since.departures_timed ? ` ${count(since.departures_timed)} departures timed so far.` : "";
  return h("p", {class: "since"}, `Updated nightly. Tracking since ${longDate(since.first_service_date)}.${timed}`);
}
